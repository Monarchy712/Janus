// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IStrategy, RangeMath} from "./IStrategy.sol";

/// @notice Recentres the range when the tick comes within `margin` ticks of an edge, at most once per `cooldown`
///         blocks (STRATEGY_SPEC).
contract BandRebalance is IStrategy {
    int24 public immutable w;
    int24 public immutable margin;
    uint64 public immutable cooldown;
    uint64 public last;

    constructor(int24 _w, int24 _m, uint64 _cd) {
        w = _w;
        margin = _m;
        cooldown = _cd;
    }

    function initialize(BlockContext calldata c) external returns (Action memory) {
        last = c.blockNumber;
        return RangeMath.around(c.tick, c.tickSpacing, w);
    }

    function onBlock(BlockContext calldata c) external returns (bool, Action memory a) {
        if (c.blockNumber < last + cooldown) return (false, a);
        if (c.posLiquidity > 0 && c.tick >= c.posLower + margin && c.tick < c.posUpper - margin) return (false, a);
        last = c.blockNumber;
        return (true, RangeMath.around(c.tick, c.tickSpacing, w));
    }
}
