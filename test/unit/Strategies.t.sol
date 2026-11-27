// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IStrategy, RangeMath} from "../../src/strategies/IStrategy.sol";
import {StaticRange} from "../../src/strategies/StaticRange.sol";
import {BandRebalance} from "../../src/strategies/BandRebalance.sol";

contract AlignExt {
    function around(int24 t, int24 s, int24 w) external pure returns (IStrategy.Action memory) {
        return RangeMath.around(t, s, w);
    }
}

contract StrategiesTest is Test {
    AlignExt ext = new AlignExt();

    function _ctx(uint64 bn, int24 tick, int24 lo, int24 hi, uint128 liq) internal pure returns (IStrategy.BlockContext memory c) {
        c.blockNumber = bn;
        c.tick = tick;
        c.tickSpacing = 25;
        c.posLower = lo;
        c.posUpper = hi;
        c.posLiquidity = liq;
    }

    /// U-08: bounds are multiples of tick spacing for any tick, including negative ticks.
    function testFuzz_U08_alignment(int24 tick, uint8 spacingSel, uint8 mult) public view {
        int24[5] memory sp = [int24(1), 10, 25, 60, 200];
        int24 s = sp[spacingSel % 5];
        tick = int24(bound(tick, -800_000, 800_000));
        int24 w = s * int24(uint24(bound(mult, 1, 40)));
        IStrategy.Action memory a = ext.around(tick, s, w);
        assertEq(a.tickLower % s, 0, "lower aligned");
        assertEq(a.tickUpper % s, 0, "upper aligned");
        assertLe(a.tickLower, tick, "contains tick (lower)");
        assertGt(a.tickUpper, tick, "contains tick (upper)");
        assertEq(a.tickUpper - a.tickLower, 2 * w + s);
    }

    function test_U08_negativeTicks() public pure {
        assertEq(RangeMath.alignDown(-1, 25), -25);
        assertEq(RangeMath.alignDown(-25, 25), -25);
        assertEq(RangeMath.alignDown(-26, 25), -50);
        assertEq(RangeMath.alignDown(24, 25), 0);
        assertEq(RangeMath.alignDown(0, 25), 0);
    }

    /// ADR-003 #26: width must be a positive multiple of tickSpacing.
    function test_U08_widthCheck_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(IStrategy.WidthNotMultiple.selector, int24(240), int24(25)));
        ext.around(100, 25, 240);
        vm.expectRevert(abi.encodeWithSelector(IStrategy.WidthNotMultiple.selector, int24(0), int24(25)));
        ext.around(100, 25, 0);
        StaticRange bad = new StaticRange(260);
        vm.expectRevert(abi.encodeWithSelector(IStrategy.WidthNotMultiple.selector, int24(260), int24(25)));
        bad.initialize(_ctx(1, 100, 0, 0, 0));
    }

    function test_staticRange_neverActs() public {
        StaticRange s = new StaticRange(250);
        IStrategy.Action memory a = s.initialize(_ctx(1, 25_822, 0, 0, 0));
        assertEq(a.tickLower, 25_800 - 250);
        assertEq(a.tickUpper, 25_800 + 250 + 25);
        (bool act,) = s.onBlock(_ctx(2, 99_999, a.tickLower, a.tickUpper, 1));
        assertFalse(act);
    }

    function test_bandRebalance_marginAndCooldown() public {
        BandRebalance b = new BandRebalance(250, 50, 300);
        IStrategy.Action memory a = b.initialize(_ctx(1000, 25_822, 0, 0, 0)); // [25550, 26075)
        (bool act,) = b.onBlock(_ctx(1100, 25_200, a.tickLower, a.tickUpper, 1)); // out of band but in cooldown
        assertFalse(act, "cooldown");
        (act,) = b.onBlock(_ctx(1300, 25_700, a.tickLower, a.tickUpper, 1)); // inside band minus margin
        assertFalse(act, "inside");
        (act,) = b.onBlock(_ctx(1300, 25_590, a.tickLower, a.tickUpper, 1)); // within margin of lower edge
        assertTrue(act, "near edge");
        assertEq(b.last(), 1300);
        (act,) = b.onBlock(_ctx(1301, 25_000, a.tickLower, a.tickUpper, 1));
        assertFalse(act, "cooldown restarts");
        (act,) = b.onBlock(_ctx(1600, 25_700, a.tickLower, a.tickUpper, 0)); // no position: redeploy
        assertTrue(act, "empty position");
    }
}
