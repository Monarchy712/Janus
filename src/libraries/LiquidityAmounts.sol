// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {FixedPoint96} from "v4-core/src/libraries/FixedPoint96.sol";

/// @title LiquidityAmounts (Janus, MIT)
/// @notice Concentrated-liquidity conversions between token amounts and liquidity, from the standard formulas
///         (L = x·√a·√b / (√b − √a) for token0, L = y / (√b − √a) for token1; amounts are the inverse).
///         Prices are sqrt prices in Q64.96. Written for Janus (ADR-004 #2); differentially tested against the
///         UNLICENSED v4-core test utility in test/unit/LiquidityAmounts.t.sol only.
library LiquidityAmounts {
    error LiquidityOverflow();

    function _sort(uint160 a, uint160 b) private pure returns (uint160, uint160) {
        return a > b ? (b, a) : (a, b);
    }

    function _u128(uint256 x) private pure returns (uint128) {
        if (x > type(uint128).max) revert LiquidityOverflow();
        return uint128(x);
    }

    /// @notice Liquidity bought by `amount0` of token0 over [a, b] (price at or below a).
    function getLiquidityForAmount0(uint160 sqrtA, uint160 sqrtB, uint256 amount0) internal pure returns (uint128) {
        (sqrtA, sqrtB) = _sort(sqrtA, sqrtB);
        uint256 mid = FullMath.mulDiv(sqrtA, sqrtB, FixedPoint96.Q96);
        return _u128(FullMath.mulDiv(amount0, mid, sqrtB - sqrtA));
    }

    /// @notice Liquidity bought by `amount1` of token1 over [a, b] (price at or above b).
    function getLiquidityForAmount1(uint160 sqrtA, uint160 sqrtB, uint256 amount1) internal pure returns (uint128) {
        (sqrtA, sqrtB) = _sort(sqrtA, sqrtB);
        return _u128(FullMath.mulDiv(amount1, FixedPoint96.Q96, sqrtB - sqrtA));
    }

    /// @notice The largest liquidity both amounts can fund at the current price.
    function getLiquidityForAmounts(uint160 sqrtP, uint160 sqrtA, uint160 sqrtB, uint256 amount0, uint256 amount1)
        internal
        pure
        returns (uint128 liquidity)
    {
        (sqrtA, sqrtB) = _sort(sqrtA, sqrtB);
        if (sqrtP <= sqrtA) return getLiquidityForAmount0(sqrtA, sqrtB, amount0);
        if (sqrtP >= sqrtB) return getLiquidityForAmount1(sqrtA, sqrtB, amount1);
        uint128 l0 = getLiquidityForAmount0(sqrtP, sqrtB, amount0);
        uint128 l1 = getLiquidityForAmount1(sqrtA, sqrtP, amount1);
        return l0 < l1 ? l0 : l1;
    }

    /// @notice token0 held by `liquidity` over [a, b] when the price is at or below a (rounded down).
    function getAmount0ForLiquidity(uint160 sqrtA, uint160 sqrtB, uint128 liquidity) internal pure returns (uint256) {
        (sqrtA, sqrtB) = _sort(sqrtA, sqrtB);
        return FullMath.mulDiv(uint256(liquidity) << FixedPoint96.RESOLUTION, sqrtB - sqrtA, sqrtB) / sqrtA;
    }

    /// @notice token1 held by `liquidity` over [a, b] when the price is at or above b (rounded down).
    function getAmount1ForLiquidity(uint160 sqrtA, uint160 sqrtB, uint128 liquidity) internal pure returns (uint256) {
        (sqrtA, sqrtB) = _sort(sqrtA, sqrtB);
        return FullMath.mulDiv(liquidity, sqrtB - sqrtA, FixedPoint96.Q96);
    }

    /// @notice Token amounts held by `liquidity` at the current price (rounded down).
    function getAmountsForLiquidity(uint160 sqrtP, uint160 sqrtA, uint160 sqrtB, uint128 liquidity)
        internal
        pure
        returns (uint256 amount0, uint256 amount1)
    {
        (sqrtA, sqrtB) = _sort(sqrtA, sqrtB);
        if (sqrtP <= sqrtA) {
            amount0 = getAmount0ForLiquidity(sqrtA, sqrtB, liquidity);
        } else if (sqrtP < sqrtB) {
            amount0 = getAmount0ForLiquidity(sqrtP, sqrtB, liquidity);
            amount1 = getAmount1ForLiquidity(sqrtA, sqrtP, liquidity);
        } else {
            amount1 = getAmount1ForLiquidity(sqrtA, sqrtB, liquidity);
        }
    }
}
