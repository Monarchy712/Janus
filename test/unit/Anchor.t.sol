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
        bgKeys.push(LpKey(-6000, 7980, 0));
        histSqrtP = P0;
    }

    function _addBg(int24 tl, int24 tu, int256 l, bytes32 salt) internal {
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.MODIFY);
        c.mlp = IPoolManager.ModifyLiquidityParams(tl, tu, l, salt);
        bg.exec(c);
        bgKeys.push(LpKey(tl, tu, salt));
    }

    function _abs(int256 x) internal pure returns (int256) {
        return x < 0 ? -x : x;
    }

    /// ADR-019 identity, per token: arbitrageur delta + LPs' ex-fee holdings change + LPs' owed-fee change = dust,
    /// with |dust| <= 9n + 3 (rounding sources in TapeReplay._dustBound). The recorded fee (input·f/1e6) equals the
    /// owed-fee accrual minus dust on the input token (fees + pool-retained rounding), within the same bound.
    function _checkIdentity(bool inputIsToken0) internal view {
        assertEq(identityChecks, 1);
        assertEq(identityViolations, 0, "rounding dust within bound");
        int256 b = _dustBound(blkArbLpN);
        assertLe(_abs(blkArbDust0), b);
        assertLe(_abs(blkArbDust1), b);
        // ADR-026: per token, a + ΔH + ΔF + ΔP = dust (ΔP = protocol share; 0 without a protocol fee)
        assertEq(int256(blkArbA0) + blkArbDH0 + blkArbDF0 + blkArbPF0, blkArbDust0);
        assertEq(int256(blkArbA1) + blkArbDH1 + blkArbDF1 + blkArbPF1, blkArbDust1);
        // dust = a + ΔH + ΔF + ΔP, so the arbitrageur's payment beyond LP ex-fee holdings is (ΔF − dust) + ΔP
        // (fees owed to LPs plus rounding the pool keeps, plus the protocol's share; pool-favoured rounding: dust <= 0)
        int256 feeIn = inputIsToken0 ? blkArbDF0 - blkArbDust0 + blkArbPF0 : blkArbDF1 - blkArbDust1 + blkArbPF1;
        assertLe(_abs(int256(blkArbFeeAmount) - feeIn), b, "recorded fee = LP + protocol fee accrual + pool rounding");
        // no fee accrues on the output token, to LPs or to the protocol
        assertEq(inputIsToken0 ? blkArbDF1 : blkArbDF0, 0);
        assertEq(inputIsToken0 ? blkArbPF1 : blkArbPF0, 0);
        // valued identity: LP ex-fee loss = arb net profit + fees paid to LPs (ΔF − dust) + fees paid to the protocol
        int256 lpLoss = -_arbValue(blkArbDH0, blkArbDH1, histSqrtP);
        int256 gross = _arbValue(blkArbA0, blkArbA1, histSqrtP) + _arbValue(blkArbDF0 - blkArbDust0, blkArbDF1 - blkArbDust1, histSqrtP)
            + _arbValue(blkArbPF0, blkArbPF1, histSqrtP);
        // each _arbValue term floors twice (|x|·s/2^96, then ·s/2^96): error < ceil(s/2^96) + 1 wei per term, 4 terms
        int256 vb = 4 * (int256(uint256(histSqrtP) >> 96) + 2);
        assertLe(_abs(lpLoss - gross), vb, "valued identity within the conversion rounding bound");
        assertGt(lpLoss, 0, "LPs lose ex-fee value to the arbitrageur");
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

    function test_identity_belowBand_onePosition() public {
        _push(true, 2e19);
        _anchor();
        _checkIdentity(false); // price below the band: the arbitrageur buys token0 with token1
        assertEq(blkArbLpN, 1);
    }

    function test_identity_aboveBand_onePosition() public {
        _push(false, 2e19);
        _anchor();
        _checkIdentity(true);
    }

    function test_identity_manyPositions_tickCrossings() public {
        _addBg(600, 1200, 3e20, bytes32(uint256(1)));
        _addBg(840, 960, 5e20, bytes32(uint256(2)));
        _addBg(1020, 1500, 2e20, bytes32(uint256(3)));
        _addBg(-1200, 600, 4e20, bytes32(uint256(4)));
        _push(true, 6e19); // crosses several initialized ticks downwards
        _anchor();
        _checkIdentity(false);
        assertGe(blkArbLpN, 4);
    }

    // ---------------------------------------------------------------- ADR-026: directional protocol fee

    uint24 constant PF_ZF = 1000; // zeroForOne (low 12 bits), the maximum
    uint24 constant PF_OZ = 250; // oneForZero (high 12 bits)

    /// independent hand formula for the combined fee (ProtocolFeeLibrary.sol:38-45)
    function _combinedFee(uint24 lp, uint256 dir) internal pure returns (uint24) {
        return dir == 0 ? lp : uint24(dir + lp - (dir * lp) / 1_000_000);
    }

    function _setPf() internal {
        protocolFeeTape = true;
        manager.setProtocolFee(key, (PF_OZ << 12) | PF_ZF); // this contract is the protocol fee controller
    }

    /// above the band the arb sells token0 (zeroForOne) and pays 3000 combined with the low 12 bits
    function test_protocolFee_aboveBand_endsOnCombinedFeeEdge() public {
        _setPf();
        uint24 f = _combinedFee(3000, PF_ZF);
        assertEq(f, 3997); // 1000 + 3000 − 1000·3000/1e6 (Pool.sol:307)
        (, uint160 hi) = _band(P0, f);
        (, uint160 hiLp) = _band(P0, 3000);
        assertGt(hi, hiLp, "the combined-fee edge is wider than the LP-fee edge");
        _push(false, 2e19);
        assertGt(_price(), hi);
        _anchor();
        assertEq(_price(), hi, "ends exactly at the combined-fee upper edge");
        assertEq(blkArbFeePips, f);
        assertGt(blkArbPF0, 0, "protocol share accrues on the input token");
        assertEq(manager.protocolFeesAccrued(key.currency0), uint256(blkArbPF0), "= PoolManager.protocolFeesAccrued");
        _checkIdentity(true);
        _checkProtocolShare(true, PF_ZF);
    }

    /// below the band the arb sells token1 (oneForZero) and pays 3000 combined with the high 12 bits
    function test_protocolFee_belowBand_endsOnCombinedFeeEdge() public {
        _setPf();
        uint24 f = _combinedFee(3000, PF_OZ);
        assertEq(f, 3250); // 250 + 3000 − floor(0.75)
        (uint160 lo,) = _band(P0, f);
        _push(true, 2e19);
        assertLt(_price(), lo);
        _anchor();
        assertEq(_price(), lo, "ends exactly at the combined-fee lower edge");
        assertEq(blkArbFeePips, f);
        assertEq(manager.protocolFeesAccrued(key.currency1), uint256(blkArbPF1));
        _checkIdentity(false);
        _checkProtocolShare(false, PF_OZ);
    }

    /// ΔP ≈ input·pf/1e6: the pool floors (amountIn + fee)·pf/1e6 per step (Pool.sol:385-397), so the per-trade
    /// protocol share is at most that and at most one wei per step below it
    function _checkProtocolShare(bool inputIsToken0, uint24 pfDir) internal view {
        uint256 input = uint256(int256(inputIsToken0 ? -blkArbA0 : -blkArbA1));
        int256 expect = int256(FullMath.mulDiv(input, pfDir, 1_000_000));
        int256 got = inputIsToken0 ? blkArbPF0 : blkArbPF1;
        assertLe(got, expect);
        assertLe(expect - got, int256(2 * blkArbLpN + 2));
        assertEq(arbProtoFee0 + arbProtoFee1, uint256(got));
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
