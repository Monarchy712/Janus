**Permission mask.** BEFORE_ADD_LIQUIDITY (`1<<11 = 0x0800`) + BEFORE_SWAP (`1<<7 = 0x0080`) + AFTER_SWAP (`1<<6 = 0x0040`) = `0x08C0`. No return-delta bits are set. AFTER_INITIALIZE isn't needed because the hook initialises its state on the first swap.

**Deploying in tests.** `deployCodeTo("CuratedRangeHook.sol:CuratedRangeHook", args, address(uint160(0x08C0) ^ (uint160(0x4444) << 144)))`. HookMiner is only needed for real deployments, which are out of scope.

**Twin pool key.** Same currencies and tick spacing, `fee = 0x800000`, `hooks = <hook address>`, initialised at the historical starting price. Every hook configuration gets its own key; never reuse one.

**FixedFeeHook equivalence test (I-07).**
- Must match the hookless run exactly: amounts, sqrtPriceX96, tick, liquidity, fee, fee growth and position fees.
- Expected to differ: PoolId, hook address and gas.

**Background liquidity.** By default it is "grandfathered": the background router is on the hook's allowlist. A "curated-only" run, where background adds are rejected, is labelled as a counterfactual.
