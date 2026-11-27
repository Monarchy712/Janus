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
- Background: `nsSalt = keccak256(abi.encode(bytes32("JANUS.BG.v1"), origSender, origSalt))`. The encoding is fixed-length and injective, so two different (sender, salt) pairs collide only if keccak256 collides.
- Strategies: `keccak256(abi.encode(bytes32("JANUS.ST.v1"), strategy, positionId))`, on a separate router.
- Validation: on-chain `getPositionInfo(poolId, origSender, tl, tu, origSalt)` must equal local `getPositionInfo(router, tl, tu, nsSalt)` for liquidity and feeGrowthInsideLast.
- Zero-delta pokes are replayed too. A poke on an empty position reverts, which counts as a FAIL.

**Settlement:**
- If the router owes tokens: `sync`, mint the mock token to the manager, then `settle()`.
- If the router is owed tokens: `take`.
- `unlock` itself enforces that nothing is left unsettled.

**When the twin pool diverges from history.** Catch the revert, count it by error selector (`PriceLimitAlreadyExceeded`, `NoLiquidityToReceiveFees`, `HookCallFailed`), and continue. If a liquidity add was rejected, mark that position dead and skip and count its later removals.
