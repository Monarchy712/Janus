# Hook compatibility (read before benchmarking any hook)

Janus runs a hook on a **dynamic-fee twin** of a real hookless pool. The twin key is
`(currency0, currency1, fee = 0x800000, tickSpacing, hook)`. The hook is placed with `deployCodeTo` at
`flags ^ ((0x4444 + n) << 144)` (`src/TapeReplay.sol:754-756`). Every historical event is replayed through two
routers: a background router for historical LPs and traders, and a strategy router for the benchmarked LP. A third
router carries the anchoring arbitrageur. Swaps always pass **empty hookData**. Nothing calls the hook except the
PoolManager, plus `setBand(int24,int24)` from `$curator` at the benchmark start when `setBandAtBench: true`.

Sources: README "Hook compatibility" table, ADR-010, ADR-015, ADR-020, `cli/commands/benchmark.ts`
(`encodeHookArgs`), `remappings.txt`, `foundry.toml`.

## Matrix

| Hook feature | Status | Evidence / reason |
|---|---|---|
| beforeSwap fee override on a dynamic-fee pool (`fee \| 0x400000`) | **supported, tested** | FixedFeeHook, CuratedRangeHook, StepFeeHook |
| afterSwap reading pool state (`StateLibrary.getSlot0` etc.) | **supported, tested** | CuratedRangeHook (EWMA of ticks) |
| beforeAddLiquidity router allowlist taking `$routers` | **supported, tested** | FixedFeeHook, CuratedRangeHook |
| no beforeAddLiquidity / no allowlist | **supported, tested** | StepFeeHook (flag `0x0080`) |
| optional `currentFee() external view returns (uint24)` | used if present | the arbitrageur's no-arbitrage band uses it, else the last twin swap's fee (ADR-015) |
| `setBand(int24 lower, int24 upper)` callable by `$curator` | supported via `setBandAtBench: true` | CuratedRangeHook; band = tick ± 20·tickSpacing at benchFrom |
| beforeInitialize / afterInitialize | **untested**: warn, ask, caveat results | runs once at twin initialization |
| before/afterRemoveLiquidity, before/afterDonate, afterAddLiquidity | **untested**: warn, ask, caveat results | historical removals and strategy rebalances pass through them |
| any `*ReturnDelta` permission (`0x0008`, `0x0004`, `0x0002`, `0x0001`) | **not supported** | Janus' routers and accounting assume the hook takes no delta |
| `hookData`-dependent logic | **not supported** | Janus passes empty hookData |
| signatures (`ecrecover`, ECDSA, EIP-712, permits), `tx.origin` | **not supported** | no signer exists; replayed swaps come from Janus' routers inside a Foundry test, never from the historical trader's account |
| external oracles (e.g. Chainlink), keepers, lending, other protocols | **not supported** | nothing external exists on the local EVM; no keeper calls are made |
| hooks holding tokens, `take`/`settle`/`sync`, async settlement, custom accounting | **not supported** | breaks the per-event unlock and the arbitrage accounting identity (ADR-019) |
| proxies (`delegatecall`, UUPS/transparent, `initialize()`) | **not supported** | `deployCodeTo` places one artifact, and no initializer is called |
| imports from v4-periphery (`BaseHook`) or OpenZeppelin | **does not compile as-is** | only `v4-core/`, `solmate/`, `forge-std/` are remapped; adding remappings is an engine change (ADR-023) |
| pragma excluding 0.8.26 | **does not compile** | `solc_version = "0.8.26"` |
| constructor arg types `string`, dynamic `bytes`, structs | **not supported** | `encodeHookArgs` accepts `address`, `bool`, `uintN`/`intN`, `bytesN` and `T[]` of these |

## Decision procedure

1. Grep the hook for disqualifiers. A hit is not proof, so read the surrounding code:
   `grep -nE "hookData|ecrecover|ECDSA|EIP712|SignatureChecker|permit|tx\.origin|delegatecall|initialize\(|ReturnDelta|toBeforeSwapDelta|\.take\(|\.settle\(|\.sync\(|\.mint\(|\.burn\(|Aggregator|oracle|IERC20\(.*\)\.transfer" <file>`
2. Read the permission struct (`getHookPermissions()` or `Hooks.validateHookPermissions(...)`). Any `ReturnDelta: true`
   makes the hook unsupported.
3. Check `beforeSwap` returns `fee | 0x400000` (or `| LPFeeLibrary.OVERRIDE_FEE_FLAG`). If it returns a plain fee or
   0, the twin charges **0 fee**, because the dynamic pool's stored LP fee is 0 (ADR-010). The hook still runs, but the
   result is meaningless. Tell the user.
4. Check imports resolve against `remappings.txt`.
5. Check the constructor argument types.

If the hook is unsupported, say so in the first sentence, cite the line(s), explain the reason from the table, and
stop. Don't propose editing `src/`, `test/` or `cli/`. Those are engine changes that need an ADR and change every
canonical hash.

## Examples

**Supported: StepFeeHook** (`examples/hooks/StepFeeHook.sol`). beforeSwap only (`0x0080`), reads `getSlot0`,
returns `fee | 0x400000`, no hookData, no deltas, constructor `(IPoolManager, int24, uint24, uint24)`.

**Supported: FixedFeeHook** (`src/hooks/FixedFeeHook.sol`). beforeAddLiquidity allowlist + beforeSwap + afterSwap
(`0x08C0`), constructor `(IPoolManager, uint24, address[] routers)` with `$routers`, `currentFee()` view.

**Unsupported: signed-permit hook.**
```solidity
function beforeSwap(address sender, PoolKey calldata, IPoolManager.SwapParams calldata, bytes calldata hookData) external ... {
    (uint256 deadline, bytes memory sig) = abi.decode(hookData, (uint256, bytes));
    require(ECDSA.recover(_digest(sender, deadline), sig) == signer, "bad sig");
```
Janus passes empty hookData, so `abi.decode` reverts on every swap. Even with data, no historical trader holds a
valid signature. Answer: "No, Janus can't test this hook: it needs hookData and a signature, and Janus replays
historical swaps with empty hookData and no signers."

**Unsupported: return-delta hook.** A custom-curve hook with `beforeSwapReturnDelta: true` that returns a non-zero
`BeforeSwapDelta`. It changes the swap amounts itself, so historical replay and LP accounting don't apply.

**Unsupported: oracle-fee hook.** A hook calling `AggregatorV3Interface(feed).latestRoundData()`. There is no feed on
the local EVM, and Janus has no external price source (`refPriceCsv` must be `null`).

**Fixable with consent: BaseHook-based fee hook.** It imports `v4-periphery/src/utils/BaseHook.sol`, which won't
compile here. Offer, without doing it unasked, to write a standalone copy in `examples/hooks/` that implements the same
`IHooks` functions and validates the same permissions (StepFeeHook shows the pattern). Keep the fee logic identical,
and say the benchmark then measures the port.

**Untested: afterRemoveLiquidity fee-on-withdrawal hook.** It may run. Warn that Janus has no test for remove-liquidity
callbacks and that historical withdrawals (including pool 1's ~91% withdrawal at block 64,238,616) will pass through
it. Proceed only if the user agrees, and repeat the caveat with the results.
