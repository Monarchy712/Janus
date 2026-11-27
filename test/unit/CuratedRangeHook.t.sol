// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {CuratedRangeHook} from "../../src/hooks/CuratedRangeHook.sol";
import {ReplayRouter} from "../../src/ReplayRouter.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";

contract CuratedRangeHookTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPoolManager manager;
    ReplayRouter lp;
    ReplayRouter other;
    PoolKey key;
    CuratedRangeHook hook;
    address constant HOOK = address(uint160(0x08C0) ^ (uint160(0x4444) << 144));

    uint256 ref = 355_669; // ADR-016: pre-benchFrom median EWMA of the ADR-005 tape

    function _deploy(uint24 base, uint24 minF, uint24 maxF, uint256 k, uint256 alpha) internal {
        address[] memory r = new address[](1);
        r[0] = address(lp);
        deployCodeTo(
            "CuratedRangeHook.sol:CuratedRangeHook", abi.encode(manager, address(this), base, minF, maxF, k, alpha, ref, r), HOOK
        );
        hook = CuratedRangeHook(HOOK);
        address a = address(new MockToken("A", "A", 18));
        address b = address(new MockToken("B", "B", 18));
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        key = PoolKey(Currency.wrap(t0), Currency.wrap(t1), 0x800000, 25, IHooks(HOOK));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(25_800));
        _modify(lp, 25_000, 26_600, 1e22);
        _modify(lp, -887_250, 887_250, 1e22); // full-range backstop so random swaps never exhaust the pool
    }

    function setUp() public {
        manager = IPoolManager(address(new PoolManager(address(this))));
        lp = new ReplayRouter(manager);
        other = new ReplayRouter(manager);
    }

    function _modify(ReplayRouter r, int24 tl, int24 tu, int256 ld) internal {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.MODIFY;
        c.key = key;
        c.mlp = IPoolManager.ModifyLiquidityParams(tl, tu, ld, 0);
        r.exec(c);
    }

    /// exact-input swap; returns the Swap event's fee
    function _swap(bool zf, int256 amtIn) internal returns (uint24 fee) {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = key;
        c.sp = IPoolManager.SwapParams(zf, -amtIn, zf ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        vm.recordLogs();
        lp.exec(c);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(manager) && logs[i].topics[0] == IPoolManager.Swap.selector) {
                (,,,,, fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
            }
        }
    }

    /// I-08: the charged fee equals currentFee() before the swap and always lies in [minFee, maxFee].
    function testFuzz_I08_feeWithinBounds(uint256 seed, uint24 minF, uint24 span, uint256 k, uint256 refSeed) public {
        minF = uint24(bound(minF, 0, 20_000));
        span = uint24(bound(span, 0, 50_000));
        k = bound(k, 0, 20_000);
        ref = bound(refSeed, 0, 5e6);
        _deploy(2500, minF, minF + span, k, 1000);
        for (uint256 i; i < 16; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint24 expected = hook.currentFee();
            uint24 fee = _swap(r % 2 == 0, int256(1e15 + (r >> 8) % 5e18));
            assertEq(fee, expected, "event fee = currentFee() at swap time");
            assertGe(fee, minF, "fee >= minFee");
            assertLe(fee, minF + span, "fee <= maxFee");
        }
    }

    function test_I08_clampsAtMaxAndMin() public {
        _deploy(2500, 500, 10_000, 1_000_000, 1000); // huge k: any movement saturates
        _swap(true, 1e19);
        _swap(false, 2e19);
        assertEq(hook.currentFee(), 10_000);
        assertEq(_swap(true, 1e19), 10_000);
        // base below min: the floor binds
        CuratedRangeHook h2 = new CuratedRangeHookHarness().make(manager, 100, 500, 10_000);
        assertEq(h2.currentFee(), 500);
    }

    /// ADR-016: two-sided — a market calmer than EWMA_ref is charged less than base, down to minFee.
    function test_I08_minFeeReachable_twoSided() public {
        _deploy(2500, 500, 10_000, 9000, 1000);
        // cold start: EWMA 0 < ref → 2500 + 9000·(0 − 0.355669) = −701 → clamped to minFee
        assertEq(hook.currentFee(), 500);
        assertEq(_swap(true, 1e15), 500, "minFee charged");
        // a calm market converges back towards ref from below; at EWMA == ref the fee is exactly base
        ref = 0;
        _deployAt(2500, 500, 10_000, 9000, 1000, address(uint160(0x08C0) ^ (uint160(0x6666) << 144)));
    }

    function _deployAt(uint24 base, uint24 minF, uint24 maxF, uint256 k, uint256 alpha, address at) internal {
        address[] memory r = new address[](0);
        deployCodeTo("CuratedRangeHook.sol:CuratedRangeHook", abi.encode(manager, address(this), base, minF, maxF, k, alpha, ref, r), at);
        assertEq(CuratedRangeHook(at).currentFee(), base, "EWMA == ref (both 0) -> baseFee");
    }

    function test_ewmaUpdatesFromPostSwapTick() public {
        _deploy(2500, 500, 10_000, 200, 1000);
        _swap(true, 1e18); // seeds lastTick
        assertTrue(hook.initialised());
        assertEq(hook.ewmaAbsTick(), 0);
        (, int24 t0,,) = manager.getSlot0(key.toId());
        _swap(true, 5e19);
        (, int24 t1,,) = manager.getSlot0(key.toId());
        uint256 d = uint256(int256(t0 - t1)) * 1e6;
        assertEq(hook.ewmaAbsTick(), (1000 * d) / 10_000);
        assertEq(hook.lastTick(), t1);
        int256 want = 2500 + (200 * (int256(hook.ewmaAbsTick()) - int256(ref))) / 1e6;
        assertEq(int256(uint256(hook.currentFee())), want < 500 ? int256(500) : want);
    }

    function test_nonAllowlistedAdd_revertsHookCallFailedWrappingNotAllowed() public {
        _deploy(2500, 500, 10_000, 200, 1000);
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.MODIFY;
        c.key = key;
        c.mlp = IPoolManager.ModifyLiquidityParams(25_000, 26_600, 1e18, 0);
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                HOOK,
                IHooks.beforeAddLiquidity.selector,
                abi.encodeWithSelector(CuratedRangeHook.NotAllowed.selector),
                abi.encodeWithSelector(Hooks.HookCallFailed.selector)
            )
        );
        other.exec(c);
        // curator can allowlist it
        hook.setAllowed(address(other), true);
        other.exec(c);
    }

    function test_rebalanceSuggested_onBandExit() public {
        _deploy(2500, 500, 10_000, 200, 1000);
        hook.setBand(25_700, 25_900);
        _swap(true, 1e17); // stays inside (tiny)
        (, int24 t,,) = manager.getSlot0(key.toId());
        assertGe(t, 25_700);
        vm.recordLogs();
        _swapNoLogs(true, 1e21); // leaves the band downward
        (, int24 tOut,,) = manager.getSlot0(key.toId());
        assertLt(tOut, 25_700);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == HOOK && logs[i].topics[0] == CuratedRangeHook.RebalanceSuggested.selector) {
                assertEq(logs[i].topics[1], PoolId.unwrap(key.toId()));
                (int24 tt, int24 lo, int24 hi) = abi.decode(logs[i].data, (int24, int24, int24));
                assertEq(tt, tOut);
                assertEq(lo, 25_700);
                assertEq(hi, 25_900);
                seen = true;
            }
        }
        assertTrue(seen, "RebalanceSuggested emitted");
    }

    function _swapNoLogs(bool zf, int256 amtIn) internal {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = key;
        c.sp = IPoolManager.SwapParams(zf, -amtIn, zf ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        lp.exec(c);
    }

    function test_onlyCurator_setBand_setAllowed() public {
        _deploy(2500, 500, 10_000, 200, 1000);
        vm.prank(address(0xBAD));
        vm.expectRevert(CuratedRangeHook.NotCurator.selector);
        hook.setBand(1, 2);
        vm.prank(address(0xBAD));
        vm.expectRevert(CuratedRangeHook.NotCurator.selector);
        hook.setAllowed(address(0xBAD), true);
        vm.expectRevert(CuratedRangeHook.BadBand.selector);
        hook.setBand(2, 2);
        hook.setBand(-50, 50);
        assertEq(hook.bandLower(), -50);
    }

    function test_onlyManager_hookEntryPoints() public {
        _deploy(2500, 500, 10_000, 200, 1000);
        IPoolManager.SwapParams memory sp;
        vm.expectRevert(CuratedRangeHook.NotManager.selector);
        hook.beforeSwap(address(this), key, sp, "");
    }
}

/// Deploys a CuratedRangeHook at the 0x08C0 flag address of a second namespace (base below min).
contract CuratedRangeHookHarness is Test {
    function make(IPoolManager m, uint24 base, uint24 minF, uint24 maxF) external returns (CuratedRangeHook) {
        address at = address(uint160(0x08C0) ^ (uint160(0x5555) << 144));
        deployCodeTo(
            "CuratedRangeHook.sol:CuratedRangeHook", abi.encode(m, address(this), base, minF, maxF, uint256(200), uint256(1000), uint256(0), new address[](0)), at
        );
        return CuratedRangeHook(at);
    }
}
