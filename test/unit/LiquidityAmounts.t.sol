// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {LiquidityAmounts as Janus} from "../../src/libraries/LiquidityAmounts.sol";
// test-only differential reference (UNLICENSED, never compiled into src/)
import {LiquidityAmounts as Ref} from "v4-core/test/utils/LiquidityAmounts.sol";

contract LAWrap {
    function j(uint160 p, uint160 a, uint160 b, uint256 x, uint256 y) external pure returns (uint128) {
        return Janus.getLiquidityForAmounts(p, a, b, x, y);
    }

    function r(uint160 p, uint160 a, uint160 b, uint256 x, uint256 y) external pure returns (uint128) {
        return Ref.getLiquidityForAmounts(p, a, b, x, y);
    }
}

/// @notice ADR-004 #2: Janus's MIT LiquidityAmounts is differentially fuzzed against the v4-core copy.
contract LiquidityAmountsTest is Test {
    LAWrap w = new LAWrap();

    function _p(int256 t) internal pure returns (uint160) {
        return TickMath.getSqrtPriceAtTick(int24(bound(t, TickMath.MIN_TICK, TickMath.MAX_TICK)));
    }

    function testFuzz_liquidityForAmounts_matchesReference(int256 tp, int256 ta, int256 tb, uint256 x, uint256 y) public view {
        (uint160 p, uint160 a, uint160 b) = (_p(tp), _p(ta), _p(tb));
        vm.assume(a != b);
        x = bound(x, 0, type(uint128).max);
        y = bound(y, 0, type(uint128).max);
        bool okJ;
        bool okR;
        uint128 lj;
        uint128 lr;
        try w.j(p, a, b, x, y) returns (uint128 v) {
            (okJ, lj) = (true, v);
        } catch {}
        try w.r(p, a, b, x, y) returns (uint128 v) {
            (okR, lr) = (true, v);
        } catch {}
        assertEq(okJ, okR, "both revert or neither");
        assertEq(lj, lr);
    }

    function testFuzz_amountsForLiquidity_matchesReference(int256 tp, int256 ta, int256 tb, uint128 l) public pure {
        (uint160 p, uint160 a, uint160 b) = (_p(tp), _p(ta), _p(tb));
        vm.assume(a != b);
        (uint256 j0, uint256 j1) = Janus.getAmountsForLiquidity(p, a, b, l);
        (uint256 r0, uint256 r1) = Ref.getAmountsForLiquidity(p, a, b, l);
        assertEq(j0, r0);
        assertEq(j1, r1);
    }

    function testFuzz_singleSided_matchReference(int256 ta, int256 tb, uint128 amt) public pure {
        (uint160 a, uint160 b) = (_p(ta), _p(tb));
        vm.assume(a != b);
        assertEq(Janus.getAmount0ForLiquidity(a, b, amt), Ref.getAmount0ForLiquidity(a, b, amt));
        assertEq(Janus.getAmount1ForLiquidity(a, b, amt), Ref.getAmount1ForLiquidity(a, b, amt));
    }

    /// round trip: liquidity from amounts never needs more than the amounts (rounding down both ways)
    function testFuzz_roundTrip_neverExceedsAmounts(int256 tp, int256 ta, int256 tb, uint96 x, uint96 y) public view {
        (uint160 p, uint160 a, uint160 b) = (_p(tp), _p(ta), _p(tb));
        vm.assume(a != b);
        uint128 l;
        try w.j(p, a, b, x, y) returns (uint128 v) {
            l = v;
        } catch {
            return; // liquidity above uint128 (extreme ranges): both implementations revert, covered above
        }
        (uint256 a0, uint256 a1) = Janus.getAmountsForLiquidity(p, a, b, l);
        assertLe(a0, x);
        assertLe(a1, y);
    }
}
