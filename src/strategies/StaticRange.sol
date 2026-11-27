// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IStrategy, RangeMath} from "./IStrategy.sol";

/// @notice Deploys once around the entry price and never moves (STRATEGY_SPEC).
contract StaticRange is IStrategy {
    int24 public immutable w;

    constructor(int24 _w) {
        w = _w;
    }

    function initialize(BlockContext calldata c) external view returns (Action memory) {
        return RangeMath.around(c.tick, c.tickSpacing, w);
    }

    function onBlock(BlockContext calldata) external pure returns (bool, Action memory a) {
        return (false, a);
    }
}
