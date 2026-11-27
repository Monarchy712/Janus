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
