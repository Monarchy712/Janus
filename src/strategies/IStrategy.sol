// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice STRATEGY_SPEC: a strategy only returns target ranges (or exit). The runner owns salts, funding and sizing.
interface IStrategy {
    struct BlockContext {
        uint64 blockNumber;
        uint64 timestamp;
        uint160 sqrtPriceX96;
        int24 tick;
        uint128 poolLiquidity;
        int24 tickSpacing;
        int24 posLower;
        int24 posUpper;
        uint128 posLiquidity;
        uint256 idle0;
        uint256 idle1;
        uint32 lastActionRejected;
    }

    struct Action {
        bool exit;
        int24 tickLower;
        int24 tickUpper;
    }

    error WidthNotMultiple(int24 width, int24 tickSpacing);

    function initialize(BlockContext calldata ctx) external returns (Action memory);
    function onBlock(BlockContext calldata ctx) external returns (bool act, Action memory a);
}

/// @notice Shared range helpers.
library RangeMath {
    /// @notice floor-align a tick to the spacing (works for negative ticks: -1 -> -spacing)
    function alignDown(int24 t, int24 s) internal pure returns (int24) {
        int24 c = t / s;
        if (t < 0 && t % s != 0) c--;
        return c * s;
    }

    /// @notice [m - w, m + w + s] around the aligned current tick; w must be a positive multiple of s (ADR-003 #26)
    function around(int24 tick, int24 s, int24 w) internal pure returns (IStrategy.Action memory a) {
        if (w <= 0 || w % s != 0) revert IStrategy.WidthNotMultiple(w, s);
        int24 m = alignDown(tick, s);
        a = IStrategy.Action(false, m - w, m + w + s);
    }
}
