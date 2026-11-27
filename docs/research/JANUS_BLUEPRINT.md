# HookTape Engineering Blueprint v1.0 (UHI11 Hookathon, Nov 17 – Dec 3, 2026)

HookTape can be built by Dec 3 if it is kept narrow, and the v4-core source supports the plan. The plan is to rebuild one hookless Unichain pool on a fresh local PoolManager from five event types, prove the replay is exact, then benchmark a dynamic-fee "twin" pool. The main technical risk is still the swap-calibration gate due Nov 23. None of the code below has been compiled or run, and the pool itself is only partly verified.

**Process note:** the enrichment pass (`enrich_draft`) did not complete. The first call failed with an internal error, and the next two were rejected because the draft was over the 50,000-character limit. Some claims below therefore still lack the named-source substitutions that pass would have added.

## TL;DR
- **What to build.** A Foundry library plus a small TypeScript CLI:
  - viem pulls five event types (Initialize, ModifyLiquidity, Swap, Donate, ProtocolFeeUpdated).
  - A Solidity ReplayRouter replays them on a local v4-core `v4.0.0` PoolManager.
  - An EXACT_IN / EXACT_OUT / LIMIT / ZERO_MOVE classifier must reproduce every Swap event field exactly.
  - Hooks and strategies then run against the same tape on a dynamic-fee twin pool.
- **What the source confirms.**
  - The `0x08C0` hook-permission mask is correct.
  - A pool with no hook can never use dynamic fees, so FeeReplayHook is unnecessary.
  - A hook's fee override is honoured only when `key.fee.isDynamicFee()`. A FixedFeeHook twin therefore needs a new PoolKey and PoolId.
  - The Swap event's `fee` field is the fee actually charged after any override, so the twin can match the historical value.
  - For the pool, only "WBTC/USDC, 0.3% fee rate" is verified. Tick spacing, hook address, the Initialize block and the swap count still need `validate-pool.ts`.
- **What to do today.**
  - Pin v4-core to tag `v4.0.0`. The commit `e50237c4…` comes only from third-party trackers, so confirm it with `git rev-parse`.
  - Write the hooks directly against v4-core. OpenZeppelin uniswap-hooks and v4-periphery `main` import `PoolOperation.sol`, which does not exist at `v4.0.0`.
  - Get a paid archive RPC that supports `debug_traceTransaction`. The official Unichain public RPC lists no `debug_*` methods.
  - If calibration has not reached zero FAILs by Nov 23, switch to the Arena-based fallback.

## Key Findings (source verification ledger)

| # | Claim | Status / evidence |
|---|---|---|
| 1 | `v4.0.0` is v4-core's only release (published 2025-01-23); commit `e50237c43811bd9b526eff40f26772152a42daba` | Tag confirmed by fetching `blob/v4.0.0/src/PoolManager.sol`. Commit hash only from third-party trackers; confirm in P0-T2 |
| 2 | At `v4.0.0`, PoolManager.sol is `BUSL-1.1`, `pragma solidity 0.8.26`, `constructor(address initialOwner)`, and uses `IPoolManager.ModifyLiquidityParams` / `IPoolManager.SwapParams` | VERIFIED (`src/PoolManager.sol@v4.0.0`) |
| 3 | On `main`, those params moved to `src/types/PoolOperation.sol` | VERIFIED (`IPoolManager.sol@main`) |
| 4 | `unlock` reverts `AlreadyUnlocked`, and reverts `CurrencyNotSettled` after the callback if `NonzeroDeltaCount.read() != 0` | VERIFIED (v4.0.0) |
| 5 | `initialize` checks tick-spacing bounds, `CurrenciesOutOfOrderOrEqual` and `isValidHookAddress`; sets `lpFee = key.fee.getInitialLPFee()`; emits Initialize before `afterInitialize`; does not need unlock | VERIFIED (v4.0.0) |
| 6 | `swap` reverts `SwapAmountCannotBeZero`; `_swap` emits `Swap(id, msg.sender, delta.amount0(), delta.amount1(), result.sqrtPriceX96, result.liquidity, result.tick, swapFee)` before `afterSwap` | VERIFIED (v4.0.0) |
| 7 | `donate` emits `Donate(poolId, msg.sender, amount0, amount1)`; `Pool.donate` reverts `NoLiquidityToReceiveFees` when liquidity is 0 | VERIFIED |
| 8 | Settlement functions: `sync(Currency)`, `take(Currency,address,uint256)`, `settle() payable returns(uint256)`, `settleFor(address)`, `clear` (exact positive delta only), `mint`, `burn`, `updateDynamicLPFee` (hook only, dynamic pools only) | VERIFIED (v4.0.0) |
| 9 | Event signatures: `Initialize(PoolId indexed id, Currency indexed currency0, Currency indexed currency1, uint24 fee, int24 tickSpacing, IHooks hooks, uint160 sqrtPriceX96, int24 tick)`; `ModifyLiquidity(PoolId indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)`; `Swap(PoolId indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)`; `Donate(PoolId indexed id, address indexed sender, uint256, uint256)` | VERIFIED. `sender` is an indexed topic, not part of the log data |
| 10 | `setProtocolFee(PoolKey,uint24)` can only be called by `protocolFeeController` and emits `ProtocolFeeUpdated(id, newProtocolFee)`; `setProtocolFeeController` is `onlyOwner` | VERIFIED (`ProtocolFees.sol@main`). Which event fields are indexed is in `IProtocolFees.sol`, which was not fetched |
| 11 | Protocol fee is packed as two 12-bit values: upper bits for 1→0, lower bits for 0→1; max 1000 pips each | VERIFIED (`Slot0.sol`) |
| 12 | `Pool.swap` details: per-direction protocol fee; override applied via `isOverride()` / `removeOverrideFlagAndValidate()`; `swapFee = protocolFee==0 ? lpFee : calculateSwapFee`; exact-output iff `amountSpecified > 0`; protocol cut is `(amountIn+feeAmount)*protocolFee/1e6`; fee growth only accrues when liquidity > 0; a price limit at or beyond MIN/MAX_SQRT_PRICE reverts `PriceLimitOutOfBounds` | VERIFIED (`Pool.sol@main`, BUSL-1.1) |
| 13 | Hook flags run from 1<<13 down to 1<<0; `ALL_HOOK_MASK=(1<<14)-1`; with no hook, a valid pool requires `!fee.isDynamicFee()`; `beforeSwap` must return exactly 96 bytes; the returned fee is parsed only on dynamic-fee pools; calls from the hook itself skip hooks; hook failures are wrapped as `HookCallFailed` | VERIFIED (`Hooks.sol@main`, MIT) |
| 14 | `liquidityDelta > 0` calls `beforeAddLiquidity`; `<= 0` (including zero-delta fee-collection pokes) calls `beforeRemoveLiquidity` | VERIFIED |
| 15 | `DYNAMIC_FEE_FLAG=0x800000`, `OVERRIDE_FEE_FLAG=0x400000`, `REMOVE_OVERRIDE_MASK=0xBFFFFF`, `MAX_LP_FEE=1000000`; `isDynamicFee(x)` is `x == 0x800000` | VERIFIED (`LPFeeLibrary.sol`, MIT) |
| 16 | `getInitialLPFee` returns 0 for dynamic pools | UNVERIFIED. Must be proven by a test in P4-T1 |
| 17 | StateView functions: `getSlot0` returns `(uint160, int24, uint24 protocolFee, uint24 lpFee)`; also `getTickInfo`, `getTickLiquidity`, `getTickFeeGrowthOutside`, `getFeeGrowthGlobals`, `getLiquidity`, `getTickBitmap(PoolId,int16)`, two `getPositionInfo` overloads, `getPositionLiquidity`, `getFeeGrowthInside` | VERIFIED (`v4-periphery/src/lens/StateView.sol`, MIT) |
| 18 | Unichain (chain 130): PoolManager `0x1f98400000000000000000000000000000000004`, StateView `0x86e8631a016f9068c3f085faf484ee3f5fdee8f2`, PositionManager `0x4529a01c7a0410167c5740c487a8de60232617bf`. Base PoolManager: `0x498581ff718922c3f8e6a244956af099b2652b2b` | VERIFIED (Uniswap/Unichain docs) |
| 19 | Pool `0xbd0f…8939` is WBTC/USDC on Uniswap v4 (Unichain) with a 0.3% fee rate | PARTIAL: GeckoTerminal and DexScreener search snippets only. Raw fee value, tick spacing, hook address, Initialize block and swap count are UNVERIFIED |
| 20 | Unichain WBTC is `0x0555e30da8f98308edb960aa94c0db47230d2b9c` (8 decimals); native USDC is `0x078d782b760474a361dda0af3839290b0ef57ad6` (6 decimals) | Tokens VERIFIED (uniscan). That this USDC address is in this pool is UNVERIFIED. If both are the pool's tokens, currency0 = WBTC |
| 21 | Proposal 100 (v4 protocol fees, Part 1/2) executed Jul 27, 2026 for Ethereum, Base, Robinhood, BNB, Arbitrum, Optimism and Polygon. Part 2 is planned for Celo, Soneium, X Layer, World Chain and Zora. Unichain is in neither | VERIFIED (governance pages). The tape builder still scans for ProtocolFeeUpdated |
| 22 | BUSL terms: Change Date is the earlier of 2027-06-15 or the date set at `v4-core-license-date.uniswap.eth`; non-production use is permitted; production use needs an Additional Use Grant | VERIFIED. CONFLICT: the licence-text mirror gives the Change License as GPL-2.0-or-later, while Uniswap's support article says MIT |
| 23 | Current versions: Foundry stable v1.9.0 (2026-11-02); forge-std v1.14.0; viem 2.57.x stable; OZ uniswap-hooks v1.2.1 | VERIFIED. OZ's BaseHook imports `PoolOperation.sol`, so it is incompatible with the `v4.0.0` pin |
| 24 | Unichain RPCs: the official public RPC lists no `debug_*` / `trace_*` methods. QuickNode offers archive data and `debug_traceTransaction`. `eth_getLogs` block-range caps: QuickNode 5 (free trial) / 10,000 (paid); Alchemy 10 (free) / 10,000 (pay-as-you-go); BlockPI 1,024 (public) / 5,000 (private) | VERIFIED (provider docs) |
| 25 | The `Swap.amount0` code comment says "delta of the currency0 balance of the pool", but the emitted value is the caller's BalanceDelta (negative means the swapper paid) | CONFLICT between comment and code. The code governs; test U-03 pins the sign convention |

**Pinning decision.** Pin v4-core to `v4.0.0`, the version deployed on-chain, and use its `IPoolManager.*Params` types. StateView is only called over RPC, so vendor its ABI into the TypeScript code. If calibration fails because of a math difference between versions, write an ADR and pin to whichever commit matches the deployed bytecode.

---

## FILE: docs/PRD.md

**HookTape:** "Test your Uniswap v4 hook against real market history before deploying it."

**Problem.** No reusable, Foundry-native workflow does all three of these:
1. Reconstruct a real v4 pool from chain history.
2. Prove the reconstruction is exact.
3. Benchmark hooks and LP strategies on that history with reproducible reports.

Existing projects each cover a piece:
- Arena uses simulated price feeds.
- hook-rehearsal replays a hook's own transactions on a fork.
- Hindsight is a hook-specific backtest written in Python.

**Users:** hook developers, active-liquidity/strategy developers, vault curators, protocol teams.

**MVP scope:**
1. CLI commands: `pool validate`, `tape build`, `tape verify`, `checkpoints build`, `calibrate`, `benchmark`, `report`.
2. Hookless calibration with zero FAIL swaps and matching checkpoints.
3. A FixedFeeHook twin whose results are identical to the hookless run.
4. CuratedRangeHook run with both StaticRange and BandRebalance.
5. A JSON tearsheet (v0.1) and static HTML report, bound to code, tape and config hashes.

**Non-goals:** SaaS, databases, arbitrary hooks, hookData, return-delta hooks, async hooks, sending any transactions, fork replay, intra-block strategies.

**Success criteria:**
- A clean clone reproduces the demo tearsheet hash.
- Calibration shows zero FAILs.
- A third-party developer can add a HookTape test in about 30 lines.

## FILE: docs/TECH_STACK.md

| Component | Role | Pin | Install / notes |
|---|---|---|---|
| Foundry | build and test | v1.9.0 | `foundryup --install v1.9.0`; record `forge --version` in the tearsheet |
| Solidity | contracts | 0.8.26 | Matches PoolManager at v4.0.0 |
| forge-std | Test / Vm | v1.14.0 | `forge install foundry-rs/forge-std@v1.14.0`. Check every cheatcode name in `lib/forge-std/src/Vm.sol` before use (`deployCodeTo`, `readFileBinary`, `snapshotState`, `recordLogs`, `writeLine`, `envOr`) |
| v4-core | PoolManager, libraries, test utilities | `v4.0.0` | `forge install Uniswap/v4-core@v4.0.0`. Licence is per file: BUSL for PoolManager.sol, Pool.sol, Position.sol; MIT elsewhere |
| solmate MockERC20 | mock tokens | whatever commit v4-core vendors | `lib/v4-core/lib/solmate`; read its licence header |
| v4-periphery / OZ uniswap-hooks | not Solidity dependencies | — | StateView ABI is vendored in `cli/lib/abi.ts` |
| Node.js | runtime | 22 LTS | set in the `engines` field |
| TypeScript, tsx, vitest, commander, ajv | CLI | exact versions in the lockfile | `npm ci` |
| viem | RPC and ABI | 2.57.20 | Confirm the `unichain` / `base` chain exports when installing |
| Charts | HTML report | inline SVG | No dependency, deterministic output |
| CI | GitHub Actions | `foundry-rs/foundry-toolchain` at v1.9.0 | No RPC secrets in CI; tests use the committed sample tape |

**Licensing.** This section states facts, not legal advice. NOTICE.md quotes `lib/v4-core/licenses/BUSL_LICENSE` word for word. HookTape compiles the BUSL-licensed code only for local tests and never deploys it. HookTape's own code ships under MIT.

## FILE: docs/ARCHITECTURE.md

```
[A] Tape Builder (TS/viem, read-only RPC) → tapes/<id>/{tape.jsonl, tape.bin.NNN, meta.json, checkpoints.json}
[B] Replay Engine (Foundry): fresh PoolManager; mock tokens at original addresses; Background + Strategy ReplayRouters; Ledger
    → calibration (hookless key) and twin runs (hook × strategy) → reports/raw/<run>.jsonl
[C] Hooks and Strategies: deployCodeTo at hook-flag addresses; IStrategy called once per tape block
[D] Metrics and Reports (TS bigint) → reports/results.json → reports/index.html
```

How data moves between systems:
- TypeScript to Foundry: `tape.bin` files, plus `HOOKTAPE_RUN_JSON` for each benchmark run.
- Foundry to TypeScript: raw JSONL records written with `vm.writeLine`.

## FILE: docs/TAPE_FORMAT.md

**Two files per tape.**
- `tape.jsonl` is the canonical record. It is human-readable and is what gets hashed.
- `tape.bin.NNN` files hold the same events as `abi.encode(TapeEvent[])` chunks of 2,000 events. Solidity reads them with `vm.readFileBinary` and `abi.decode`.
- Don't parse JSON line by line with `vm.parseJson` for more than 10,000 events; it is unproven at that size.

**JSONL line format.** Keys always appear in a fixed order. Hex is lowercase and integers are decimal strings.
- Fields on every line: `k, bn, ts, ti, li, tx, bh, sender`.
- Initialize adds: `c0, c1, fee, tsp, hooks, sqrtP, tick`.
- ModifyLiquidity adds: `tl, tu, ld, salt`.
- Swap adds: `a0, a1, sqrtP, liq, tick, fee`.
- Donate adds: `d0, d1`.
- ProtocolFeeUpdated adds: `pf`.

```solidity
struct TapeEvent { uint8 kind; uint64 blockNumber; uint64 timestamp; uint32 txIndex; uint32 logIndex; address sender;
  int24 tickLower; int24 tickUpper; int256 liquidityDelta; bytes32 salt; int128 amount0; int128 amount1;
  uint160 sqrtPriceX96; uint128 liquidity; int24 tick; uint24 fee; uint256 donate0; uint256 donate1; uint24 protocolFee; }
// kind: 0 INIT, 1 MODIFY, 2 SWAP, 3 DONATE, 4 PFEE
```

**Integrity checks:**
- Sort by block number, transaction index, log index. Remove duplicates on (transaction hash, log index).
- Each log's `blockHash` must equal the hash returned by `getBlock(bn)`.
- `toBlock` must be at or before the `finalized` block.
- A ledger of fetched block ranges must show no gaps.
- `tapeHash = keccak256(utf8(lines.join("\n")))`.

**meta.json** contains: schema `hooktape.tape/0.1`, chainId, poolManager, poolId, poolKey, token details (address, decimals, symbol), from/to blocks and their hashes, event counts by type, tapeHash, the RPC's probed capabilities, toolVersion, v4CorePin and createdAt. `createdAt` is excluded from the hash.

**checkpoints.json** is a list of `{block, slot0, liquidity, fg0, fg1, ticks[], bitmap[], positions[]}`.

The tape must start at the pool's Initialize block. The benchmark window (`benchFrom`) is set separately in config. Transaction tracing is optional enrichment; replay never depends on it.

## FILE: scripts/validate-pool.ts (UNEXECUTED)

```ts
import { createPublicClient, http, parseAbiItem, erc20Abi, keccak256, encodeAbiParameters } from "viem";
import { unichain, base } from "viem/chains";
const PM: Record<number,`0x${string}`> = { 130: "0x1f98400000000000000000000000000000000004", 8453: "0x498581ff718922c3f8e6a244956af099b2652b2b" };
const INIT = parseAbiItem("event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)");
const SWAP = parseAbiItem("event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)");
const PFEE = parseAbiItem("event ProtocolFeeUpdated(bytes32 indexed id, uint24 protocolFee)"); // verify indexing in IProtocolFees.sol at pin
export async function validatePool(name: "unichain"|"base", poolId: `0x${string}`, rpc: string, step = 10_000n) {
  const chain = name === "unichain" ? unichain : base;
  const c = createPublicClient({ chain, transport: http(rpc, { retryCount: 5, retryDelay: 500 }) });
  const fail = (m: string) => { throw new Error(`VALIDATION FAILED: ${m}`); };
  if (await c.getChainId() !== chain.id) fail("chainId");
  const pm = PM[chain.id]; const head = (await c.getBlock({ blockTag: "finalized" })).number;
  let init: any;
  for (let f = 0n; f <= head && !init; f += step) {
    const to = f + step - 1n > head ? head : f + step - 1n;
    init = (await c.getLogs({ address: pm, event: INIT, args: { id: poolId }, fromBlock: f, toBlock: to }))[0]; }
  if (!init) fail("Initialize not found");
  const a = init.args;
  const id = keccak256(encodeAbiParameters([{type:"address"},{type:"address"},{type:"uint24"},{type:"int24"},{type:"address"}],
    [a.currency0, a.currency1, a.fee, a.tickSpacing, a.hooks]));
  if (id !== poolId) fail("PoolId mismatch");
  if (BigInt(a.hooks) !== 0n) fail("hooks != 0");
  if (a.fee & 0x800000) fail("dynamic fee");
  if (BigInt(a.currency0) === 0n) fail("native currency unsupported");
  const dec = await Promise.all([a.currency0, a.currency1].map(t => c.readContract({ address: t, abi: erc20Abi, functionName: "decimals" })));
  let swaps = 0, pfees = 0;
  for (let f = init.blockNumber; f <= head; f += step) {
    const to = f + step - 1n > head ? head : f + step - 1n;
    swaps += (await c.getLogs({ address: pm, event: SWAP, args: { id: poolId }, fromBlock: f, toBlock: to })).length;
    pfees += (await c.getLogs({ address: pm, event: PFEE, args: { id: poolId }, fromBlock: f, toBlock: to })).length; }
  if (swaps < 2000) fail(`only ${swaps} swaps`);
  return { chainId: chain.id, poolManager: pm, poolKey: a, initBlock: init.blockNumber, initTx: init.transactionHash, decimals: dec, swaps, pfees };
}
```

The backup candidate is `0x77ea9d2be50eb3e82b62db928a1bcc573064dd2a14f5026847e755518c8659c9`. There is also a different Unichain WBTC/USDC pool, `0x53b06f1bb8b622cc4b7dbd9bc9f4a34788034bc48702cd2af4135b48444d5b24`, so always match on the full PoolId.

## FILE: scripts/tape-build.ts (UNEXECUTED, core loop)

```ts
const EVENTS = [INIT, MODIFY, SWAP, DONATE, PFEE];
async function fetchRange(c, pm, poolId, from: bigint, to: bigint): Promise<Log[]> {
  for (let i = 0; ; i++) {
    try { return await c.getLogs({ address: pm, events: EVENTS, args: { id: poolId }, fromBlock: from, toBlock: to, strict: true }); }
    catch (e: any) {
      if (/range|limit|too many/i.test(e.message) && to > from) { const m = (from + to) / 2n;
        return [...await fetchRange(c, pm, poolId, from, m), ...await fetchRange(c, pm, poolId, m + 1n, to)]; }
      if (i >= 6) throw e; await sleep(2 ** i * 250 + Math.random() * 250); } } }
// main: assert to <= finalized; windows of config.step (default 2000) cached in .cache/<from>-<to>.json (resumable);
// ledger contiguity check; sort (bn,ti,li); dedupe (tx,li); verify blockHash per block; canonical JSONL;
// tapeHash; encode tape.bin chunks with encodeAbiParameters; write meta.json.
```

Must be proven: that viem's `args` filter works when `events` holds several event types. If it doesn't, filter with `topics: [[...topic0s], poolId]` instead.

## FILE: scripts/checkpoints.ts (UNEXECUTED, core)

```ts
// Checkpoints every 500 tape events + last block. Probe archive first: StateView.getSlot0 at initBlock;
// on "missing trie node"/"header not found" exit 3 ("RPC lacks archive state").
const [slot0, liq, fg] = await Promise.all(["getSlot0","getLiquidity","getFeeGrowthGlobals"].map(fn =>
  c.readContract({ address: STATEVIEW[chainId], abi: stateViewAbi, functionName: fn, args: [poolId], blockNumber: B })));
// ticks: every tickLower/Upper in MODIFY events with bn<=B → getTickInfo; bitmap words floor(tick/spacing)>>8 → getTickBitmap;
// positions: deterministic sample of 50 via keccak(tapeHash,i) over live (sender,tl,tu,salt) → getPositionInfo(poolId,owner,tl,tu,salt).
```

If StateView was deployed after block B, fall back to reading storage with `extsload` using StateLibrary's slot layout. This fallback is unproven; flag it in the report when used.

## FILE: docs/REPLAY_SPEC.md

**Local setup:**
- `new PoolManager(address(this))`.
- Deploy mock tokens at the original token addresses: `deployCodeTo("MockERC20.sol:MockERC20", abi.encode(name, sym, dec), originalAddr)`.
- `vm.chainId(130)`.
- Before each block's events: `vm.roll(bn)` and `vm.warp(ts)`.

**Per event.** Each event runs in its own unlock:

| Event | Action |
|---|---|
| INIT | `initialize(key, sqrtP)`. Assert the returned tick matches and `key.toId() == poolId` |
| MODIFY | Background router, using the namespaced salt `nsSalt` |
| SWAP | Classifier (see CALIBRATION_SPEC) |
| DONATE | Background router `donate` |
| PFEE | `setProtocolFee(key, pf)`. Beforehand, call `setProtocolFeeController(address(this))` once; the test contract is the owner |

**Position namespacing.** All historical LPs share one local router, so their salts are namespaced to keep positions separate.
- Background: `nsSalt = keccak256(abi.encode(bytes32("HT.BG.v1"), origSender, origSalt))`. The encoding is fixed-length and injective, so two different (sender, salt) pairs collide only if keccak256 collides.
- Strategies: `keccak256(abi.encode(bytes32("HT.ST.v1"), strategy, positionId))`, on a separate router.
- Validation: on-chain `getPositionInfo(poolId, origSender, tl, tu, origSalt)` must equal local `getPositionInfo(router, tl, tu, nsSalt)` for liquidity and feeGrowthInsideLast.
- Zero-delta pokes are replayed too. A poke on an empty position reverts, which counts as a FAIL.

**Settlement:**
- If the router owes tokens: `sync`, mint the mock token to the manager, then `settle()`.
- If the router is owed tokens: `take`.
- `unlock` itself enforces that nothing is left unsettled.

**When the twin pool diverges from history.** Catch the revert, count it by error selector (`PriceLimitAlreadyExceeded`, `NoLiquidityToReceiveFees`, `HookCallFailed`), and continue. If a liquidity add was rejected, mark that position dead and skip and count its later removals.

## FILE: src/ReplayRouter.sol (OUTLINE, UNCOMPILED)

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
contract ReplayRouter is IUnlockCallback {
    enum Op { MODIFY, SWAP, DONATE }
    struct Call { Op op; PoolKey key; IPoolManager.ModifyLiquidityParams mlp; IPoolManager.SwapParams sp; uint256 d0; uint256 d1; }
    error NotManager(); error NotOwner(); error SimResult(int128 a0, int128 a1, uint160 sqrtP, int24 tick, uint128 liq);
    IPoolManager public immutable manager; address public immutable owner; mapping(address => int256) public tokenNet;
    constructor(IPoolManager m) { manager = m; owner = msg.sender; }
    function exec(Call calldata c) external returns (BalanceDelta d, BalanceDelta f) {
        if (msg.sender != owner) revert NotOwner();
        (d, f) = abi.decode(manager.unlock(abi.encode(c)), (BalanceDelta, BalanceDelta)); }
    /// simulate-and-revert: caller catches SimResult; post-state read via StateLibrary (verify names at pin)
    function simulate(Call calldata c) external { /* unlock, read slot0/liquidity, revert SimResult(...) */ }
    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert NotManager();
        Call memory c = abi.decode(raw, (Call)); BalanceDelta d; BalanceDelta f;
        if (c.op == Op.MODIFY) (d, f) = manager.modifyLiquidity(c.key, c.mlp, "");
        else if (c.op == Op.SWAP) d = manager.swap(c.key, c.sp, "");
        else d = manager.donate(c.key, c.d0, c.d1, "");
        _settle(c.key.currency0, d.amount0()); _settle(c.key.currency1, d.amount1());
        return abi.encode(d, f); }
    function _settle(Currency cur, int128 amt) internal {
        if (amt < 0) { manager.sync(cur); MockERC20(Currency.unwrap(cur)).mint(address(manager), uint256(uint128(-amt))); manager.settle(); }
        else if (amt > 0) manager.take(cur, address(this), uint256(uint128(amt)));
        tokenNet[Currency.unwrap(cur)] += amt; }
}
```

## FILE: src/TapeReader.sol, src/TapeReplay.sol, src/Ledger.sol (OUTLINES)

- **TapeReader**
  - `_loadChunk(dir, i)` reads `tape.bin.<i>` with `vm.readFileBinary`, decodes it to `TapeEvent[]`, and rejects any `kind > 4`.
  - `_next()` returns events and enforces strictly increasing (block, tx index, log index).
- **TapeReplay**
  - State: `manager`, `bg` (background router), `st` (strategy router), `key`, `ledger`, `strategy`, `mode`, `stats`.
  - Functions: `_setUpWorld`, `_replayAll(Mode)`, `_onEvent`, `_endBlock` (calls the strategy and writes the raw record), `_checkpoint`, `_writeRaw`.
  - Modes: `CALIBRATE` uses the historical hookless key. `TWIN` uses the dynamic-fee key plus a hook and a strategy.
- **Ledger**
  - Actors: BACKGROUND, STRATEGY_A, STRATEGY_B, HOOK.
  - Tracks per actor: deposited, withdrawn, fees collected, idle balances, rebalance count, rebalance gas, rejected actions, reverts by selector.
  - Invariants: deposits never exceed the budget, and idle balances never go negative.

## FILE: docs/CALIBRATION_SPEC.md

**Pass criteria.** All four must hold. There are no tolerances, and every mismatch is reported field by field.
- Every Swap event classifies as something other than FAIL.
- Every other event replays without reverting.
- Every checkpoint matches exactly.
- Two runs produce the same raw-output hash.

**Comparator.**
- These fields must match exactly: poolId, amount0, amount1, sqrtPriceX96, liquidity, tick, fee.
- Sender rule: every historical sender maps to the background router. The local `sender` topic must equal `bgRouter`, and the original sender is recorded in the report.
- Raw log bytes are never compared, because the sender always differs.

**Swap direction.**
- zeroForOne if `a0 < 0 || a1 > 0`; oneForZero if `a0 > 0 || a1 < 0`.
- If both amounts are zero, infer direction from the price movement. If the price didn't move either, the result is FAIL(NO_MOVE_ZERO).
- Let `in` be the input amount (negative) and `out` the output amount (≥ 0).
- The non-binding limit is `L∞ = zeroForOne ? MIN_SQRT_PRICE+1 : MAX_SQRT_PRICE-1`.

**Classifier.** For each Swap, starting from the reconstructed pre-swap state:
1. **EXACT_IN.** Simulate with `amountSpecified = in` and limit `L∞`. If every compared field matches, classify EXACT_IN.
2. **EXACT_OUT.** If `out > 0`, simulate with `amountSpecified = out` and limit `L∞`. If every field matches, classify EXACT_OUT. If both step 1 and step 2 match, record AMBIGUOUS_IN_OUT and commit the EXACT_IN version; the resulting state is identical.
3. **LIMIT.**
   - Pre-condition: the recorded price `P_rec` lies strictly between the pre-swap price and `L∞` in the swap direction.
   - Simulate with `amountSpecified = 2·in − 1` (an amount that should not be exhausted) and limit `P_rec`.
   - Require that the swap ended exactly at `P_rec` without exhausting the amount, and that amounts, liquidity, tick and fee all match exactly.
   - Why this isn't circular: the price is pinned by the limit, but the token amounts needed to move from the pre-swap price to `P_rec` follow from the reconstructed liquidity. Any error in the state shows up as an amount mismatch, and the next swap checks `P_rec` again independently.
   - The earlier proposal to also require an "overshoot" by an unconstrained replay is dropped. Rounding on exact-input replays could make that check reject valid swaps; prove it before reinstating it.
4. **ZERO_MOVE.** Both amounts are zero but the price moved. Simulate with `amountSpecified = -1` and limit `P_rec`; require zero amounts and the same end state.
5. **FAIL.** Dump the pre-swap state, all trial results and the field differences, then halt.

**Commit step.** Re-run the winning call with `exec` under `vm.recordLogs()`, decode the emitted Swap log, and compare it again.

**Cost.** At most three simulations plus one commit per swap. Use simulate-and-revert rather than `vm.snapshotState`.

**Edge cases:**
- Swaps that ended at the MIN/MAX price cannot be reproduced with `L∞`. They are FAIL(BOUNDARY) and documented.
- Swaps with a protocol fee follow the same code path.
- Several swaps in one transaction, and just-in-time liquidity sequences, are replayed in log order with one unlock per event.

**Checkpoints compare:** all four slot0 fields, liquidity, both fee-growth globals, `getTickInfo` for every tick seen on the tape, tick-bitmap words, and a sample of positions.

**Trace validation (optional).**
- Sample: all LIMIT and ZERO_MOVE swaps (capped at 200), plus 100 EXACT swaps picked deterministically with `keccak(tapeHash, i)`.
- Call `debug_traceTransaction(tx, {tracer: "callTracer"})`. Match the k-th PoolManager call frame with the selector for `swap((address,address,uint24,int24,address),(bool,int256,uint160),bytes)` to the k-th Swap log in that transaction.
- Expected: EXACT_IN means `amountSpecified == in`; EXACT_OUT means `amountSpecified == out`; LIMIT means `sqrtPriceLimitX96 == P_rec`.
- A disagreement where the state still matches is informational, not a failure.
- Rule of three: zero disagreements in 100 random samples bounds the true disagreement rate below 3% at 95% confidence.
- If the RPC has no `debug_*` methods, skip this step with a warning.

## FILE: test/Calibrate.t.sol (UNCOMPILED)

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import {TapeReplay} from "../src/TapeReplay.sol";
contract CalibrateTest is TapeReplay {
    function setUp() public { _setUpWorld(vm.envOr("HOOKTAPE_TAPE_DIR", string("tapes/sample"))); }
    function test_calibrate_hookless_exact() public {
        Stats memory s = _replayAll(Mode.CALIBRATE);
        assertEq(s.fail, 0, "FAIL swaps"); assertEq(s.checkpointMismatches, 0, "checkpoint mismatch");
        _writeCalibrationReport(s); }
    function test_calibrate_deterministic() public {
        bytes32 h1 = _replayAll(Mode.CALIBRATE).rawHash; _resetWorld();
        assertEq(h1, _replayAll(Mode.CALIBRATE).rawHash); }
}
```

## FILE: docs/HOOK_SPEC.md

**Permission mask.** BEFORE_ADD_LIQUIDITY (`1<<11 = 0x0800`) + BEFORE_SWAP (`1<<7 = 0x0080`) + AFTER_SWAP (`1<<6 = 0x0040`) = `0x08C0`. No return-delta bits are set. AFTER_INITIALIZE isn't needed because the hook initialises its state on the first swap.

**Deploying in tests.** `deployCodeTo("CuratedRangeHook.sol:CuratedRangeHook", args, address(uint160(0x08C0) ^ (uint160(0x4444) << 144)))`. HookMiner is only needed for real deployments, which are out of scope.

**Twin pool key.** Same currencies and tick spacing, `fee = 0x800000`, `hooks = <hook address>`, initialised at the historical starting price. Every hook configuration gets its own key; never reuse one.

**FixedFeeHook equivalence test (I-07).**
- Must match the hookless run exactly: amounts, sqrtPriceX96, tick, liquidity, fee, fee growth and position fees.
- Expected to differ: PoolId, hook address and gas.

**Background liquidity.** By default it is "grandfathered": the background router is on the hook's allowlist. A "curated-only" run, where background adds are rejected, is labelled as a counterfactual.

## FILE: src/hooks/FixedFeeHook.sol (UNCOMPILED)

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {BeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
contract FixedFeeHook {
    IPoolManager public immutable manager; uint24 public immutable fee; mapping(address => bool) public allowed;
    error NotManager(); error NotAllowed();
    constructor(IPoolManager m, uint24 f, address[] memory routers) {
        manager = m; fee = f; for (uint256 i; i < routers.length; ++i) allowed[routers[i]] = true;
        Hooks.validateHookPermissions(IHooks(address(this)), Hooks.Permissions(false,false,true,false,false,false,true,true,false,false,false,false,false,false)); }
    modifier onlyManager() { if (msg.sender != address(manager)) revert NotManager(); _; }
    function beforeAddLiquidity(address s, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata) external view onlyManager returns (bytes4) {
        if (!allowed[s]) revert NotAllowed(); return IHooks.beforeAddLiquidity.selector; }
    function beforeSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, bytes calldata) external view onlyManager returns (bytes4, BeforeSwapDelta, uint24) {
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), fee | 0x400000); }
    function afterSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata) external view onlyManager returns (bytes4, int128) {
        return (IHooks.afterSwap.selector, 0); }
}
```

## FILE: src/hooks/CuratedRangeHook.sol (UNCOMPILED)

```solidity
// imports as FixedFeeHook + StateLibrary, PoolId/PoolIdLibrary (verify names at pin)
contract CuratedRangeHook {
    using StateLibrary for IPoolManager; using PoolIdLibrary for PoolKey;
    IPoolManager public immutable manager; address public immutable curator;
    uint24 public immutable baseFee; uint24 public immutable minFee; uint24 public immutable maxFee;
    uint256 public immutable kPipsPerTick; uint256 public immutable alphaBps; int24 public immutable bandLower; int24 public immutable bandUpper;
    mapping(address => bool) public allowed; bool public initialised; int24 public lastTick; uint256 public ewmaAbsTick; // scaled 1e6
    event RebalanceSuggested(PoolId indexed id, int24 tick, int24 lower, int24 upper);
    error NotManager(); error NotAllowed(); error NotCurator();
    // constructor: set immutables, allowlist routers, validateHookPermissions (same mask as FixedFeeHook)
    function setAllowed(address r, bool ok) external { if (msg.sender != curator) revert NotCurator(); allowed[r] = ok; }
    function beforeAddLiquidity(address s, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata) external view returns (bytes4) {
        if (msg.sender != address(manager)) revert NotManager(); if (!allowed[s]) revert NotAllowed(); return IHooks.beforeAddLiquidity.selector; }
    function beforeSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, bytes calldata) external view returns (bytes4, BeforeSwapDelta, uint24) {
        if (msg.sender != address(manager)) revert NotManager();
        uint256 f = baseFee + (kPipsPerTick * ewmaAbsTick) / 1e6; if (f < minFee) f = minFee; if (f > maxFee) f = maxFee;
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), uint24(f) | 0x400000); }
    function afterSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata) external returns (bytes4, int128) {
        if (msg.sender != address(manager)) revert NotManager();
        (, int24 t,,) = manager.getSlot0(key.toId());
        if (initialised) { uint256 d = uint256(int256(t > lastTick ? t - lastTick : lastTick - t)) * 1e6;
            ewmaAbsTick = (alphaBps * d + (10_000 - alphaBps) * ewmaAbsTick) / 10_000; } else initialised = true;
        lastTick = t;
        if (t < bandLower || t >= bandUpper) emit RebalanceSuggested(key.toId(), t, bandLower, bandUpper);
        return (IHooks.afterSwap.selector, 0); }
}
```

## FILE: docs/STRATEGY_SPEC.md + IStrategy.sol, StaticRange.sol, BandRebalance.sol (UNCOMPILED)

```solidity
interface IStrategy {
    struct BlockContext { uint64 blockNumber; uint64 timestamp; uint160 sqrtPriceX96; int24 tick; uint128 poolLiquidity; int24 tickSpacing;
        int24 posLower; int24 posUpper; uint128 posLiquidity; uint256 idle0; uint256 idle1; uint32 lastActionRejected; }
    struct Action { bool exit; int24 tickLower; int24 tickUpper; }
    function initialize(BlockContext calldata ctx) external returns (Action memory);
    function onBlock(BlockContext calldata ctx) external returns (bool act, Action memory a);
}
contract StaticRange is IStrategy {
    int24 public immutable w; constructor(int24 _w) { w = _w; }
    function _al(int24 t, int24 s) internal pure returns (int24) { int24 c = t / s; if (t < 0 && t % s != 0) c--; return c * s; }
    function initialize(BlockContext calldata c) external view returns (Action memory) { int24 m = _al(c.tick, c.tickSpacing); return Action(false, m - w, m + w + c.tickSpacing); }
    function onBlock(BlockContext calldata) external pure returns (bool, Action memory a) { return (false, a); }
}
contract BandRebalance is IStrategy {
    int24 public immutable w; int24 public immutable margin; uint64 public immutable cooldown; uint64 public last;
    constructor(int24 _w, int24 _m, uint64 _cd) { w = _w; margin = _m; cooldown = _cd; }
    function _al(int24 t, int24 s) internal pure returns (int24) { int24 c = t / s; if (t < 0 && t % s != 0) c--; return c * s; }
    function _r(BlockContext calldata c) internal view returns (Action memory) { int24 m = _al(c.tick, c.tickSpacing); return Action(false, m - w, m + w + c.tickSpacing); }
    function initialize(BlockContext calldata c) external returns (Action memory) { last = c.blockNumber; return _r(c); }
    function onBlock(BlockContext calldata c) external returns (bool, Action memory a) {
        if (c.blockNumber < last + cooldown) return (false, a);
        if (c.tick >= c.posLower + margin && c.tick < c.posUpper - margin) return (false, a);
        last = c.blockNumber; return (true, _r(c)); }
}
```

**What the runner does:**
- The runner, not the strategy, controls salts, funding and liquidity sizing. Strategies only return target ranges.
- On a redeploy it removes the old position (collected fees go to idle balances), then adds `L = min(L0(idle0), L1(idle1))` using a vendored MIT copy of `LiquidityAmounts`. Use `lib/v4-core/test/utils/LiquidityAmounts.sol` if it exists at the pin.
- Leftover tokens stay idle. The MVP never swaps to rebalance inventory.
- Gas is measured by bracketing calls with `gasleft()`. A rejected or reverted action sets `lastActionRejected`.

**Timing:**
- Strategies run once per tape block, after all of that block's historical events.
- They cannot react within a block. Just-in-time strategies are unsupported, and every swap in a block hits the position as it stood after the previous block.
- On Unichain's 1-second blocks this granularity is fine. An optional `everyNBlocks` setting can throttle calls further.

**Capital:** budgets default to at most 1% of pool TVL. Strategy liquidity changes the price impact of every later swap, so runs are labelled `counterfactual`.

## FILE: docs/METRICS_SPEC.md

**Inputs.** Raw per-block records exported from Foundry:
`{bn, ts, sqrtP, tick, poolLiq, posLower, posUpper, posLiq, amt0, amt1, idle0, idle1, fees0Cum, fees1Cum, rebalances, rebalanceGas, hookGasSwaps, reverts}`.
TypeScript computes with bigint at 1e18 fixed-point.

**Reference price.**
- Source: a user-supplied CSV of `(unixSeconds, price)`, hashed with sha256. Suggested: Binance BTCUSDT 1-minute closes, though availability and format at data.binance.vision must be checked first.
- Alignment: for each block, use the last row at or before the block timestamp.
- Conversion: `P = price · 10^dec1 / 10^dec0`, oriented by which token is currency0.
- Caveat: WBTC is not BTC and USDC is not USDT.
- With no CSV, LVR-type metrics fall back to the pool's own price and are labelled REANCHORING ("re-anchoring cost", not true LVR).

In the table, V = x·P + y, in token1 units.

| Metric | Definition | Label |
|---|---|---|
| LP fees | Fees collected plus uncollected `L · Δfg_inside / 2^128` | EXACT |
| Net LP PnL | Final position value + idle + fees − initial capital, valued at P_K | ESTIMATED |
| IL vs HODL | (x_0·P_K + y_0) − position value excluding fees at K | ESTIMATED |
| LVR_est | Σ x_{k−1}(P_k − P_{k−1}) − (V^{ex-fee}_K − V^{ex-fee}_0) | ESTIMATED |
| Markout_h | −(a0·P_{t+h} + a1) for h ∈ {1, 10, 60} blocks | ESTIMATED |
| Gas overhead | Gas with the candidate hook minus gas with FixedFeeHook, on the same swaps | EXACT (local EVM) |
| Rebalancing cost | Rebalance gas × a labelled gas price | ESTIMATED |
| Revert rate | Reverted events / total events, broken down by selector | EXACT |
| Time in range | Blocks where the position was in range / total blocks | EXACT |
| Missed fees | For out-of-range blocks: fee growth a same-width range centred on the price would have earned × L | ESTIMATED |

**Headline metric:** `Δ Hedged LP PnL vs FixedFeeHook baseline`, where hedged PnL = fees − LVR_est − gas − rebalancing cost.
- It is broken down into ΔFees, ΔLVR_est, ΔGas, ΔRebalance and ΔRevertRate.
- Why hedged: over a few days, raw PnL is mostly noise from price direction. This follows Milionis, Moallemi, Roughgarden & Zhang (arXiv:2208.06046).

**Worked example.** The position holds x = 0.1 WBTC and the price moves from 60,000 to 61,000.
- The HODL-style term is 0.1 × 1,000 = 100.
- The position's value excluding fees rose by 98.4.
- LVR for that step is 100 − 98.4 = 1.6 USDC.
- With 2.0 USDC of fees earned, hedged PnL is +0.4 USDC before gas.

## FILE: docs/TEARSHEET_SCHEMA.md / schemas/tearsheet-v0.1.json

```json
{ "$schema": "https://json-schema.org/draft/2020-12/schema", "$id": "hooktape.tearsheet/0.1", "type": "object",
  "required": ["schema","tool","tape","runs","comparison","labels","hashes"],
  "properties": {
    "schema": {"const": "hooktape.tearsheet/0.1"},
    "tool": {"type":"object","required":["version","gitCommit","forgeVersion","solc","v4CorePin"]},
    "tape": {"type":"object","required":["chainId","poolManager","poolId","fromBlock","toBlock","fromBlockHash","toBlockHash","events","tapeHash"],
      "properties":{"refPrice":{"type":"object","properties":{"source":{"type":"string"},"sha256":{"type":"string"}}}}},
    "runs": {"type":"array","items":{"type":"object","required":["id","hook","strategy","config","fidelity","metrics"],"properties":{
      "hook":{"type":"object","required":["name","runtimeCodehash","buildInfoHash","address","permissions","constructorArgs"]},
      "strategy":{"type":"object","required":["name","runtimeCodehash","buildInfoHash","params"]},
      "config":{"type":"object","required":["mode","budget0","budget1","gasPriceWei","benchFrom","configHash"]},
      "fidelity":{"type":"object","required":["exactIn","exactOut","limit","zeroMove","ambiguous","fail","checkpointMismatches"]},
      "metrics":{"type":"object","additionalProperties":{"type":"object","required":["value","unit","label"],
        "properties":{"value":{"type":"string"},"unit":{"type":"string"},"label":{"enum":["EXACT","ESTIMATED","REANCHORING"]}}}}}}},
    "comparison": {"type":"object","required":["baselineRunId","headline","decomposition"]},
    "labels": {"type":"object","required":["counterfactual","backgroundLiquidityExogenous","referencePriceEndogenous"]},
    "hashes": {"type":"object","required":["canonicalTearsheetHash"]} } }
```

**Canonical hash.** keccak256 over the JSON with sorted keys, no whitespace and all numbers as strings, excluding `hashes` and `createdAt`. Each report records both the runtime codehash and the Foundry build-info hash, because compiler metadata changes alter deployed bytes.

## FILE: docs/DEVELOPER_GUIDE.md

```bash
git clone <repo> && cd hooktape && forge install && forge build && npm ci
cp .env.example .env            # RPC_UNICHAIN (archive; debug optional) — never commit
npx hooktape pool validate --chain unichain --pool <POOL_ID>
npx hooktape tape build --chain unichain --pool <POOL_ID> --from <initBlock> --to <finalizedBlock>
npx hooktape tape verify --tape tapes/<POOL_ID>
npx hooktape checkpoints build --tape tapes/<POOL_ID> --every 500
npx hooktape calibrate --tape tapes/<POOL_ID>   # HOOKTAPE_TAPE_DIR=… forge test --match-contract CalibrateTest -vv
npx hooktape benchmark --config hooktape.config.json
npx hooktape report --input reports/results.json --output reports/index.html
```

**Exit codes:** 0 ok, 1 usage error, 2 validation failed, 3 RPC lacks a needed capability, 4 calibration FAIL, 5 schema invalid.

**Config file.** `{tape, benchFrom, refPriceCsv|null, gasPriceWei, runs: [{id, hook, hookArgs, strategy, strategyArgs, budget0, budget1}]}`. The CLI passes each run to Foundry as `HOOKTAPE_RUN_JSON`. Hooks are deployed with `deployCodeTo`; strategies with `vm.deployCode`.

**Adding HookTape to your own repo.** Run `forge install <org>/hooktape`, add the remapping `hooktape/=lib/hooktape/src/`, then write a test like this:

```solidity
contract MyHookTape is HookTapeTest {
    function hookArtifact() internal pure override returns (string memory) { return "MyHook.sol:MyHook"; }
    function hookFlags() internal pure override returns (uint160) { return uint160(0x08C0); }
    function hookArgs() internal view override returns (bytes memory) { return abi.encode(manager, uint24(3000)); }
    function test_benchmark() public { _runBenchmark("tapes/sample", "StaticRange.sol:StaticRange", abi.encode(int24(600))); }
}
```

**Hook compatibility.**
- Supported: beforeSwap/afterSwap that need no hookData, beforeSwap fee overrides, liquidity gating by router allowlist, logic based on block time and number.
- Not supported: hookData or signatures, tx.origin-based logic, return-delta hooks, async settlement, dependencies on external protocols, proxies.

## FILE: docs/REPOSITORY_STRUCTURE.md

```
hooktape/  CLAUDE.md README.md NOTICE.md TASKS.md foundry.toml remappings.txt package.json tsconfig.json .env.example hooktape.config.json
  docs/     the 16 specs + DECISIONS.md
  src/      ReplayRouter.sol TapeReader.sol TapeReplay.sol Ledger.sol HookTapeTest.sol types/TapeEvent.sol libraries/LiquidityAmounts.sol
            hooks/{FixedFeeHook,CuratedRangeHook}.sol strategies/{IStrategy,StaticRange,BandRebalance}.sol
  test/     Calibrate.t.sol Benchmark.t.sol unit/*.t.sol invariant/ReplayInvariants.t.sol
  cli/      index.ts commands/*.ts lib/{rpc,logs,canonical,hash,abi,forge}.ts metrics/*.ts reports/{tearsheet,html}.ts test/*.test.ts
  scripts/  tape-build.ts validate-pool.ts checkpoints.ts   schemas/*.json   tapes/sample/ (≤5k events, CI)   reports/
  .github/workflows/ci.yml  (forge build; forge test --no-match-contract Benchmark; npm test; tape verify on sample)
```

The repo is one npm package plus one Foundry project, with no monorepo tooling.

## FILE: foundry.toml / remappings.txt / package.json (UNEXECUTED)

```toml
[profile.default]
src = "src"
test = "test"
libs = ["lib"]
solc_version = "0.8.26"
evm_version = "cancun"
optimizer = true
optimizer_runs = 200
via_ir = false
ffi = false
gas_limit = "18446744073709551615"
memory_limit = 4294967296
fs_permissions = [{ access = "read", path = "./tapes" }, { access = "read", path = "./data" }, { access = "read-write", path = "./reports" }]
```

```
v4-core/=lib/v4-core/
solmate/=lib/v4-core/lib/solmate/
forge-std/=lib/forge-std/src/
```

```json
{ "name": "hooktape", "version": "0.1.0", "license": "MIT", "type": "module", "bin": { "hooktape": "./dist/cli/index.js" },
  "engines": { "node": ">=22" }, "scripts": { "build": "tsc -p .", "hooktape": "tsx cli/index.ts", "test": "vitest run", "lint": "tsc --noEmit" },
  "dependencies": { "viem": "2.57.20", "commander": "<exact>", "ajv": "<exact>" },
  "devDependencies": { "typescript": "<exact 5.x>", "tsx": "<exact>", "vitest": "<exact>", "@types/node": "<exact 22.x>" } }
```

In P0-T3, replace each `<exact>` placeholder with the version npm resolves, and commit the lockfile.

## FILE: docs/TEST_PLAN.md

| Test ID | Scenario | Expected result | Failure condition | Priority |
|---|---|---|---|---|
| U-01 | Decode all 5 event types (TS and Solidity) | Matches fixtures | Any mismatch | P0 |
| U-02 | PoolKey → PoolId, TS vs Solidity `toId` | Equals the on-chain id | Differs | P0 |
| U-03 | Swap sign convention | Input < 0, output > 0 | Reversed | P0 |
| U-04 | Fuzz the namespaced salt | No collisions | Any collision | P0 |
| U-05 | Fuzz router settlement | Never reverts with CurrencyNotSettled | Reverts | P0 |
| U-06 | Tape hash stability | Same hash every run | Differs | P0 |
| U-07 | Mask 0x08C0 with validateHookPermissions | Passes only at the flag address | Otherwise | P0 |
| U-08 | Range alignment with negative ticks | Bounds are multiples of tick spacing | Misaligned | P1 |
| U-09 | Metrics on hand-computed fixtures | Exact bigint matches | Differs | P1 |
| U-10 | Tearsheet hash sensitivity | Changes whenever any bound hash changes | Doesn't change | P1 |
| I-01 | Initialize with mocks at original addresses | PoolId and tick match | Differ | P0 |
| I-02 | Liquidity replay up to a checkpoint | Ticks, bitmap and positions match | Any differ | P0 |
| I-03 | Full swap replay | Zero FAILs | One or more FAILs | P0 |
| I-04 | Donate replay | Fields and fee growth match | Differ | P1 |
| I-05 | ProtocolFeeUpdated replay (synthetic fixture if the pool has none) | slot0 and Swap `fee` field match | Differ | P1 |
| I-06 | StateView comparison at every checkpoint | Zero mismatches | Any mismatch | P0 |
| I-07 | FixedFeeHook twin vs hookless run | Identical swaps and fee growth | Any difference | P0 |
| I-08 | CuratedRangeHook run | Fee stays within [min, max]; events emitted | Reverts | P1 |
| I-09 | StaticRange vs BandRebalance | Separate, independent ledgers | Cross-contamination | P1 |
| V-01 | No unsettled deltas after any event | NonzeroDeltaCount is 0 | Not 0 | P0 |
| V-02 | Strategy budget respected; idle never negative | Holds | Violated | P0 |
| V-03 | Background liquidity kept separate | Holds | Violated | P0 |
| V-04 | No future information | Strategy called only after its block's events | Otherwise | P0 |
| D-01 | Original pool vs hookless replay | All exact fields match | Differ | P0 |
| D-02 | Hookless vs FixedFeeHook twin | Only PoolId, hook address and gas differ | Anything else differs | P0 |
| R-01 | Run the same benchmark twice | Identical canonical tearsheet hash | Differs | P0 |
| P-01..04 | 100 / 1k / 2k / 10k swaps, timed with `/usr/bin/time -v` | Recorded; 2k swaps under 10 minutes | Out of memory or timeout | P1 |
| T-01 | Trace-validation sample | Disagreements reported | RPC lacks debug → skipped with warning | P2 |
| E-01 | Clean clone plus CI | Green | Red | P0 |

## FILE: docs/IMPLEMENTATION_PLAN.md

**Critical path:** P0 → P1-T1 → P1-T2 → P2 → P3 (go/no-go on Nov 23) → P4-T1 → P5 → P6 → P7 → P8.

| Phase | Dates |
|---|---|
| P0 Setup | Nov 17 |
| P1 Pool selection and tape | Nov 17–18 |
| P2 Replay infrastructure | Nov 19–20 |
| P3 Calibration | Nov 21–23 (Nov 23 reserved for debugging) |
| P4 Hooks | Nov 24–25 |
| P5 Strategies | Nov 26–27 |
| P6 Metrics | Nov 28–29 |
| P7 CLI and reports | Nov 30 – Dec 1 |
| P8 Final validation and submission | Dec 2–3 (deadline 11:59 pm PST, Dec 3) |

Each task below gives the objective, files, implementation, commands, tests, acceptance, failure cases, debugging and definition of done. Unless stated, the prerequisite is the previous task, the dependency is the pinned stack, and no existing files are modified.

**P0-T1 Repository and toolchain**
- Files: config files, CLAUDE.md, TASKS.md, DECISIONS.md.
- Steps: `foundryup --install v1.9.0`, then `forge init --no-commit`.
- Check: `forge --version`; a placeholder test passes.
- Done when `forge build` is green.
- If it fails: wrong forge version; check `which forge`.
- Record the toolchain version in an ADR.

**P0-T2 Pin dependencies**
- Run `forge install foundry-rs/forge-std@v1.14.0 Uniswap/v4-core@v4.0.0`.
- Record `git -C lib/v4-core rev-parse HEAD` (expect `e50237c4…`) and the vendored solmate commit.
- Create remappings.txt and NOTICE.md, with the BUSL text quoted word for word.
- Write `test/unit/Smoke.t.sol`: deploy PoolManager, initialise a mock pool, add liquidity once and swap once using `src/test/PoolSwapTest.sol`.
- If `IPoolManager.SwapParams` is missing, the pin is wrong. Check with `grep -rn "struct SwapParams" lib/v4-core/src`.
- Done: ADR-001 records the pins.

**P0-T3 TypeScript scaffold**
- Files: package.json, tsconfig, `cli/index.ts`, vitest config, CI workflow.
- Check: `npm ci && npm test`.
- Done when CI runs both stacks green.

**P1-T1 Pool validation and RPC probe**
- Probe the RPC for archive `eth_call` at the Initialize block, the maximum `eth_getLogs` range, and debug support.
- Tests: U-02 plus a unit test against a mock transport.
- Output: `validation.json`.
- Acceptance: every check passes for candidate 1, or else candidate 2.
- If it fails: usually range caps or a non-zero hooks address. Print the raw Initialize log.
- Done: ADR-002 records the chosen pool.

**P1-T2 Tape builder**
- Implement range halving, backoff, caching, the range ledger, block-hash checks and binary chunks.
- Tests: U-01, U-06, and sort/dedupe on shuffled fixtures.
- Acceptance: `tape verify` reproduces the hash and event counts.
- Done: a sample tape is committed.

**P1-T3 Checkpoints**
- Acceptance: StateView reads succeed at 3 historical blocks, or the command exits with code 3 and a clear message.

**P2-T1 ReplayRouter**
- Tests: U-05, V-01.
- Common failures: CurrencyNotSettled (wrong sync order) and ManagerLocked. Debug with `-vvvv`.

**P2-T2 TapeReader**
- Test: a fixture encoded in TypeScript decodes identically in Solidity.
- Common failure: tuple field order mismatch.

**P2-T3 Hookless TapeReplay with naive exact-input swaps**
- Tests: I-01, I-02, U-04.
- Done when the sample tape replays end to end, with FAILs reported (not yet fixed).

**P3-T1 Classifier**
- Write tests with synthetic swaps of each class, generated locally from known parameters.

**P3-T2 Full calibration**
- Acceptance: I-03, I-06, D-01 and R-01 all green.
- Debugging: dump the first FAIL's pre-swap state, compare it with StateView at the previous block, and bisect between checkpoints.
- **Go/no-go decision at end of day, Nov 23.**

**P3-T3 Trace validation (optional):** test T-01.

**P4-T1 FixedFeeHook**
- First write a test that proves how `getInitialLPFee` and the event `fee` field behave on a dynamic-fee key.
- Tests: U-07, I-07, D-02.
- Common failures: HookAddressNotValid, InvalidHookResponse.

**P4-T2 CuratedRangeHook**
- Tests: I-08, plus gating tests (a rejected add reverts with HookCallFailed wrapping NotAllowed).

**P5-T1 IStrategy, runner and Ledger:** tests V-02 to V-04.

**P5-T2 StaticRange and BandRebalance:** tests U-08, I-09.

**P6-T1 Raw export:** `vm.writeLine` output plus a schema test.

**P6-T2 Metrics:** test U-09, the reference-price CSV loader, and labels on every metric.

**P7-T1 Benchmark command:** run forge via `child_process.spawn('forge', [...], {env})` and write `results.json`.

**P7-T2 Tearsheet and HTML:** validate with Ajv, compute the canonical hash, render inline SVG, then pass R-01.

**P8 Final validation:** E-01, P-01 to P-04, README, demo video, Tally submission.

**Fallback if calibration is NO-GO ("MVP C", Nov 24 – Dec 2).**
- Build an Arena `HistoricalFeed` that replays the recorded `sqrtPriceX96` path from our tape.
- Arena's arbitrageur trades against the hooked pool, using our hooks unchanged and the strategies ported to Arena's `Strategy` trait.
- Reuse the metrics and tearsheet code, labelled `referencePriceEndogenous: true` and `orderFlow: "synthetic-arbitrage"`.
- What we know about Arena's internals comes only from its README, so spend the first 2 hours of the fallback verifying it.

**What to cut first if time runs short, in order:**
1. Anchored mode (never part of the MVP).
2. Trace validation.
3. The 10k-swap performance test.
4. HTML polish.
5. BandRebalance's cooldown.
6. The EWMA fee in CuratedRangeHook (fall back to a fixed fee).
7. The second strategy.

**Templates.**
- TASKS.md: `- [ ] ID — owner — started — done — evidence (command + output)`.
- DECISIONS.md: `## ADR-NNN Title — Date — Status — Context — Decision — Evidence (file@commit) — Consequences`.

## FILE: CLAUDE.md

**What HookTape is.** A Foundry library plus a TypeScript CLI. It rebuilds a real hookless Uniswap v4 pool from its on-chain events, proves the rebuild is exact, then benchmarks hooks and LP strategies on a dynamic-fee twin pool using the same event tape.

**What HookTape is not.** It is not a SaaS, a fork-replay tool, a simulator for arbitrary hooks, or anything that sends transactions.

**Architectural constraints.** Change these only with an ADR:
1. v4-core is pinned at `v4.0.0`. Use the `IPoolManager.*Params` types.
2. A fresh PoolManager, with mock tokens at the original token addresses.
3. One unlock per event, in (block, tx index, log index) order.
4. Background positions use the namespaced salt; strategies use a separate router.
5. Swaps go through the CALIBRATION_SPEC classifier. No tolerances.
6. Hooks use mask 0x08C0, are placed with `deployCodeTo`, and run on dynamic-fee twin keys.
7. Strategies run once per block, after that block's events, and never see future data.
8. Metrics are computed in TypeScript with bigint, and every estimate carries a label.

**Conventions.**
- Solidity 0.8.26, custom errors, `forge fmt`. Test names: `test_*`, `testFuzz_*`, `invariant_*`.
- TypeScript: strict mode, ESM, bigint for chain values, decimal strings in JSON.
- Fail loudly with the documented exit codes, and log JSON lines to stderr.

**Testing requirements.**
- After changing Solidity, run `forge build && forge test --match-path <area> -vv`, then `forge test --no-match-contract Benchmark`.
- After changing TypeScript, run `npm run lint && npm test`.
- Never claim tests pass without pasting the command and its summary line. If a test cannot run, say so.

**Workflow.**
1. Read the existing code and the relevant `lib/` sources before editing.
2. Work on one TASKS.md item at a time.
3. Don't refactor unrelated code.
4. Write tests alongside the code.
5. Run tests after each meaningful change.
6. Explain failures with evidence.
7. Update the docs you affected.
8. Tick TASKS.md with evidence.
9. Record architectural decisions as ADRs.
10. Never invent an API or function signature. Grep `lib/v4-core`, `lib/forge-std/src/Vm.sol` or viem's types first, and cite file and line.

**Safety.**
- No transactions on any network, no real funds, no private keys anywhere.
- RPC access is read-only, configured through an uncommitted `.env`.
- No deployments and no new external services.
- Never assume pool metadata. Use only what validate-pool output shows.

**Milestones.** Stop at the end of every phase. Report what was done, the commands run and their outputs, open risks and the proposed next task, then wait for approval.

## FILE: docs/CLAUDE_CODE_KICKOFF.md

```
Read CLAUDE.md, then all of docs/ (IMPLEMENTATION_PLAN, REPLAY_SPEC, CALIBRATION_SPEC first).
1. Inspect the repository (git status, tree) and report what exists.
2. Verify tools: forge --version must be v1.9.0 stable (else stop and tell me); node >=22; npm.
3. Execute Phase 0 ONLY: P0-T1, P0-T2, P0-T3 exactly as specified.
4. After installing v4-core@v4.0.0 run `git -C lib/v4-core rev-parse HEAD` and `grep -rn "struct SwapParams" lib/v4-core/src`; paste output. If SwapParams is not inside IPoolManager, STOP.
5. Copy the BUSL licence parameters verbatim from lib/v4-core/licenses/ into NOTICE.md, no legal interpretation.
6. Run forge build, forge test -vv, npm ci, npm test; paste the real summary lines.
7. Update TASKS.md (with evidence) and docs/DECISIONS.md (ADR-001 pins).
8. STOP. Report done items, outputs, deviations, risks, and propose P1-T1. Do not start Phase 1 without approval.
Never send transactions, never commit secrets, never invent signatures.
```

## FILE: docs/PHASE_PROMPTS.md

- **Tape builder (P1):** "Implement P1-T1 to P1-T3 per TAPE_FORMAT. Probe my RPC's capabilities first and print the results. Validate pool 0xbd0f…8939, falling back to 0x77ea…59c9. Never hard-code pool metadata. Commit validation.json and the sample tape, report the event counts and tape hash, then stop."
- **ReplayRouter (P2):** "Implement ReplayRouter, TapeReader and the hookless TapeReplay per REPLAY_SPEC. Grep every v4-core signature in lib/ before using it. Pass U-04, U-05, V-01 and I-01. Report naive-replay FAIL counts grouped by the first field that differs, then stop."
- **Calibration (P3):** "Implement the classifier exactly as specified, writing the synthetic tests first. Run full calibration and write reports/calibration.json. Debug the first FAIL using a pre-state dump and StateView at the previous block. Add no tolerances. Report go/no-go evidence by Nov 23."
- **Hooks (P4):** "First prove how getInitialLPFee and the event fee field behave on a dynamic-fee key. Then implement FixedFeeHook and pass I-07. Only then implement CuratedRangeHook and pass I-08."
- **Strategies (P5):** "Implement IStrategy, the runner, Ledger and both strategies. Prove V-02 to V-04, U-08 and I-09."
- **Metrics (P6):** "Export raw per-block records with vm.writeLine. Implement the bigint metrics with fixture tests (U-09). Label every estimate, and use REANCHORING when no reference CSV is given."
- **CLI and reports (P7):** "Implement the benchmark and report commands, the schema, canonical hashing and the inline-SVG HTML report. Prove R-01."
- **Final integration (P8):** "Do a clean-clone run following DEVELOPER_GUIDE word for word. Run the full benchmark and record P-01 to P-04. Fix blockers only, and update the README with real outputs."

## Caveats

- **Nothing has been run.** All code here is a specification for Claude Code to implement and test; none of it was compiled or executed.
- **The pool is only partly verified.** Only the pair (WBTC/USDC) and the 0.3% fee rate are confirmed. The pool has more than eight months of history; one 24-hour snapshot on GeckoTerminal showed 884 transactions. Replaying full history may be slow, and tests P-01 to P-04 will measure it.
- **Swap math was read on `main`, not `v4.0.0`.** P2 must diff `Pool.sol` between the two versions inside `lib/`.
- **The v4.0.0 commit hash is unconfirmed.** It comes only from third-party trackers.
- **Protocol fees.** Unichain is in neither v4 fee-activation proposal, so ProtocolFeeUpdated events are unlikely for this pool. The tape builder still scans for them.
- **BUSL Change License.** Sources disagree (GPL-2.0-or-later vs MIT). Quote the licence file at the pinned commit rather than either summary.
- **Enrichment did not run.** As noted at the top, the `enrich_draft` pass failed, so some claims lack named-source substitutions.
