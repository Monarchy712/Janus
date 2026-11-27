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

## Caveats

- **Nothing has been run.** All code here is a specification for Claude Code to implement and test; none of it was compiled or executed.
- **The pool is only partly verified.** Only the pair (WBTC/USDC) and the 0.3% fee rate are confirmed. The pool has more than eight months of history; one 24-hour snapshot on GeckoTerminal showed 884 transactions. Replaying full history may be slow, and tests P-01 to P-04 will measure it.
- **Swap math was read on `main`, not `v4.0.0`.** P2 must diff `Pool.sol` between the two versions inside `lib/`.
- **The v4.0.0 commit hash is unconfirmed.** It comes only from third-party trackers.
- **Protocol fees.** Unichain is in neither v4 fee-activation proposal, so ProtocolFeeUpdated events are unlikely for this pool. The tape builder still scans for them.
- **BUSL Change License.** Sources disagree (GPL-2.0-or-later vs MIT). Quote the licence file at the pinned commit rather than either summary.
- **Enrichment did not run.** As noted at the top, the `enrich_draft` pass failed, so some claims lack named-source substitutions.

## Re-verification at the pin (ADR-003 #12), 2026-11-27

Source: `lib/v4-core` at tag `v4.0.0` = `e50237c43811bd9b526eff40f26772152a42daba` (`git -C lib/v4-core rev-parse HEAD`). Paths below are under `lib/v4-core/src/`. All claims match; nothing contradicts the docs.

| Finding | Claim | v4.0.0 evidence | Result |
|---|---|---|---|
| 10 | `setProtocolFee` only by `protocolFeeController`, emits `ProtocolFeeUpdated(id, newProtocolFee)`; `setProtocolFeeController` is `onlyOwner` | `ProtocolFees.sol:29-31` (`onlyOwner`, emits `ProtocolFeeControllerUpdated`), `:35-40` (`InvalidCaller` unless controller; `ProtocolFeeTooLarge` unless `isValidProtocolFee`; emit); `interfaces/IProtocolFees.sol:23` `event ProtocolFeeUpdated(PoolId indexed id, uint24 protocolFee)` — `id` is indexed | CONFIRMED |
| 11 | 12-bit per direction | `libraries/ProtocolFeeLibrary.sol:17-23`: zeroForOne = `self & 0xfff`, oneForZero = `self >> 12`; `:8` `MAX_PROTOCOL_FEE = 1000`; `:25-35` validity | CONFIRMED |
| 12 | fee selection | `libraries/Pool.sol:286-287` per-direction protocol fee; `:303-305` `lpFee = lpFeeOverride.isOverride() ? removeOverrideFlagAndValidate() : slot0.lpFee()`; `:307` `swapFee = protocolFee == 0 ? lpFee : calculateSwapFee(protocolFee, lpFee)`; `ProtocolFeeLibrary.sol:38-46` `swapFee = pf + lp − pf·lp/1e6` | CONFIRMED |
| 12 | exact-output iff `amountSpecified > 0` | `Pool.sol:371` (`if (params.amountSpecified > 0)` exact output), `:313` (`InvalidFeeForExactOut` if `swapFee >= 1e6` and exact output); `SwapMath.sol:61` `exactIn = amountRemaining < 0`; `interfaces/IPoolManager.sol:146-152` ("negative (exactIn) … positive (exactOut)") | CONFIRMED |
| 12 | zero amount | `PoolManager.sol:191` reverts `SwapAmountCannotBeZero`; `Pool.sol:320` returns early (unreachable from PoolManager) | CONFIRMED |
| 12 | price limits | `Pool.sol:322-338`: zeroForOne needs `limit < current` (else `PriceLimitAlreadyExceeded`) and `limit > MIN_SQRT_PRICE` (else `PriceLimitOutOfBounds`); mirror for oneForZero with `MAX_SQRT_PRICE`. So `MIN_SQRT_PRICE+1` / `MAX_SQRT_PRICE−1` are valid non-binding limits | CONFIRMED |
| 12 | step loop | `Pool.sol:344` `while (!(amountSpecifiedRemaining == 0 \|\| sqrtPrice == limit))`; `:347-359` next initialized tick within one word, clamped to MIN/MAX_TICK; `:362-368` `computeSwapStep(price, getSqrtPriceTarget(...), liquidity, remaining, swapFee)`; `:371-382` exact-out: `remaining −= amountOut`, `calculated −= amountIn+fee`; exact-in: `remaining += amountIn+fee`, `calculated += amountOut` | CONFIRMED |
| 12 | protocol cut | `Pool.sol:385-398`: `delta = swapFee == protocolFee ? feeAmount : (amountIn+feeAmount)·protocolFee/1e6`; `feeAmount −= delta` | CONFIRMED |
| 12 | fee growth only with liquidity | `Pool.sol:401-407` | CONFIRMED |
| 12 | tick after a step | `Pool.sol:413-436`: on reaching the next price, cross if initialized (`:415-428`, liquidityNet negated for zeroForOne) and `tick = zeroForOne ? tickNext−1 : tickNext` (`:431`); otherwise `getTickAtSqrtPrice` if the price moved (`:433-436`) | CONFIRMED |
| 12 | delta sign | `Pool.sol:453-461`: `(amountSpecified − remaining)` on the specified side, `amountCalculated` on the other — caller's perspective (negative = owed by the swapper). Finding 25 | CONFIRMED |
| — | `SwapMath.computeSwapStep` exact-input branch | `SwapMath.sol:63-86`: `remLessFee = floor(|rem|·(1e6−fee)/1e6)`; `amountIn` to target rounded **up**; if `remLessFee >= amountIn` → reach target, `fee = ceil(amountIn·fee/(1e6−fee))` (`:72-74`); else `amountIn = remLessFee`, price from input, **`fee = |rem| − amountIn`** (whole remainder, `:82`); `amountOut` rounded **down** (`:84-86`) | CONFIRMED |
| — | `computeSwapStep` exact-output branch | `SwapMath.sol:87-105`: `amountOut` to target rounded down, capped at remaining (`:91-99`); `amountIn` rounded **up** (`:100-102`); `fee = ceil(amountIn·fee/(1e6−fee))` (`:104`) | CONFIRMED |
| 6 | Swap event `fee` | `PoolManager.sol:228-248`: `_swap` emits `Swap(id, msg.sender, delta.amount0(), delta.amount1(), result.sqrtPriceX96, result.liquidity, result.tick, swapFee)` before `afterSwap`; `swapFee` is the value from `Pool.sol:307`, i.e. the **combined LP+protocol fee after any hook override** | CONFIRMED (event fee includes the protocol fee) |
| 13 | hook flags, mask | `libraries/Hooks.sol:26` `ALL_HOOK_MASK = (1<<14)−1`; `:28-46` flags (BEFORE_ADD_LIQUIDITY `1<<11`, BEFORE_SWAP `1<<7`, AFTER_SWAP `1<<6`) | CONFIRMED |
| 13 | hookless ⇒ static fee | `Hooks.sol:121-125` | CONFIRMED |
| 13 | beforeSwap 96 bytes; fee parsed only on dynamic pools; self-call skipped | `Hooks.sol:252` (self-call), `:258` (`result.length != 96` → `InvalidHookResponse`), `:262` (`if (key.fee.isDynamicFee()) lpFeeOverride = result.parseFee()`) | CONFIRMED |
| 13 | failures wrapped | `Hooks.sol:136` `bubbleUpAndRevertWith(..., HookCallFailed.selector)` | CONFIRMED |
| 15 | LP fee constants | `libraries/LPFeeLibrary.sol:15,19,22,25`; `isDynamicFee` is `self == 0x800000` (`:30-32`) | CONFIRMED |
| 16 | `getInitialLPFee` = 0 for dynamic pools | `LPFeeLibrary.sol:51-56` (`if (self.isDynamicFee()) return 0`); used at `PoolManager.sol:127` | CONFIRMED by source (test in P4-T1) |

**Consequences for calibration.** (1) The fee-state pre-check must compare the recorded `fee` with the *combined* fee for the swap's direction: `pf == 0 ? lpFee : pf + lpFee − pf·lpFee/1e6` with `pf` the direction's 12-bit protocol fee. (2) In the exact-input "exhaust" branch the whole remainder becomes fee (`SwapMath.sol:82`), so an exact-input replay can match price and amounts while charging a different fee than the original exact-output or limit call; per-swap fields cannot see this, the checkpoint fee-growth comparison can.
