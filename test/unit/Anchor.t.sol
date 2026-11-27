// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TapeReplay} from "../../src/TapeReplay.sol";
import {ReplayRouter} from "../../src/ReplayRouter.sol";

/// @notice ADR-015 anchored mode, synthetic: a local FixedFeeHook twin (fee 3000) with known liquidity.
contract AnchorTest is TapeReplay {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant T0 = 0x0555E30da8f98308EdB960aa94C0Db47230d2B9c;
    address constant T1 = 0x078D782b760474a361dDA0AF3839290b0EF57AD6;
    uint160 P0;

    function setUp() public {
        TapeMeta memory m;
        m.key = PoolKey(Currency.wrap(T0), Currency.wrap(T1), 3000, 60, IHooks(address(0)));
        m.poolId = PoolId.unwrap(m.key.toId());
        m.tokens = [T0, T1];
        m.decimals = [uint8(18), uint8(18)];
        m.symbols = ["A", "B"];
        _setUpTwinWith(m, "FixedFeeHook.sol:FixedFeeHook");
        mode = Mode.TWIN;
        anchored = true;
        P0 = TickMath.getSqrtPriceAtTick(1000);
        manager.initialize(key, P0);
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.MODIFY);
        c.mlp = IPoolManager.ModifyLiquidityParams(-6000, 7980, 1e21, 0);
        bg.exec(c);
        histSqrtP = P0;
    }

    function _push(bool zf, int256 amtIn) internal {
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.SWAP);
        c.sp = IPoolManager.SwapParams(zf, -amtIn, zf ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        st.exec(c); // a non-historical deviation
    }

    function _price() internal view returns (uint160 p) {
        (p,,,) = manager.getSlot0(poolId);
    }

    /// independent hand formula: value of (a0, a1) at price P = (s/2^96)^2, in token1 units
    function _hand(int256 a0, int256 a1, uint160 s) internal pure returns (int256) {
        uint256 v = FullMath.mulDiv(FullMath.mulDiv(uint256(a0 < 0 ? -a0 : a0), s, 1 << 96), s, 1 << 96);
        return (a0 < 0 ? -int256(v) : int256(v)) + a1;
    }

    function test_belowBand_arbEndsExactlyAtLowerEdge() public {
        _push(true, 2e19); // price falls well below P0·sqrt(1-f)
        (uint160 lo,) = _band(P0, 3000);
        assertLt(_price(), lo);
        _anchor();
        assertEq(_price(), lo, "ends exactly at the lower band edge");
        assertEq(arbTrades, 1);
        assertGt(blkArbA0, 0, "arb receives token0");
        assertLt(blkArbA1, 0, "arb pays token1");
        assertEq(blkArbProfit, _hand(blkArbA0, blkArbA1, P0), "profit at the historical price");
        assertGt(blkArbProfit, 0);
        assertEq(blkArbFeePips, 3000, "fee from FixedFeeHook.currentFee()");
    }

    function test_aboveBand_arbEndsExactlyAtUpperEdge() public {
        _push(false, 2e19);
        (, uint160 hi) = _band(P0, 3000);
        assertGt(_price(), hi);
        _anchor();
        assertEq(_price(), hi, "ends exactly at the upper band edge");
        assertLt(blkArbA0, 0);
        assertGt(blkArbA1, 0);
        assertEq(blkArbProfit, _hand(blkArbA0, blkArbA1, P0));
        assertGt(blkArbProfit, 0);
    }

    function test_insideBand_noTrade() public {
        _push(true, 1e15); // tiny move, inside [P(1-f), P/(1-f)]
        (uint160 lo, uint160 hi) = _band(P0, 3000);
        uint160 p = _price();
        assertTrue(p >= lo && p <= hi);
        _anchor();
        assertEq(_price(), p);
        assertEq(arbTrades, 0);
    }

    function test_notAnchored_noTrade() public {
        anchored = false;
        _push(true, 2e19);
        uint160 p = _price();
        _anchor();
        assertEq(_price(), p);
        assertEq(arbTrades, 0);
    }

    /// hand-computed profit fixtures (sqrtP = 2·2^96 → P = 4; sqrtP = 2^96 → P = 1)
    function test_profitFixtures() public pure {
        uint160 two = uint160(2 << 96);
        uint160 one = uint160(1 << 96);
        assertEq(_arbValue(-10, 50, two), 10); // pays 10 token0 (=40), receives 50 token1
        assertEq(_arbValue(100, -90, one), 10);
        assertEq(_arbValue(-3, 11, two), -1);
        assertEq(_arbValue(0, 0, two), 0);
        assertEq(_arbValue(1e18, -3e18, two), 1e18);
    }

    /// band factors: lo = P·sqrt(1-f), hi = P/sqrt(1-f) in sqrt-price space
    function test_bandFactors() public pure {
        (uint160 lo, uint160 hi) = _band(uint160(1 << 96), 0);
        assertEq(lo, 1 << 96);
        assertEq(hi, 1 << 96);
        (lo, hi) = _band(uint160(1 << 96), 190_000); // 1 - f = 0.81, sqrt = 0.9
        assertApproxEqAbs(lo, (uint256(9) << 96) / 10, 1);
        assertApproxEqAbs(hi, (uint256(10) << 96) / 9, 1);
    }
}
