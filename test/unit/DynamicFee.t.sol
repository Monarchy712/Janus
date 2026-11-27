// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {ReplayRouter} from "../../src/ReplayRouter.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";

/// @notice beforeSwap-only probe hook returning a configurable uint24 as its fee word.
contract FeeProbeHook {
    uint24 public ret;

    function set(uint24 r) external {
        ret = r;
    }

    function beforeSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), ret);
    }
}

/// @notice P4-T1 step 1: how a dynamic-fee PoolKey initialises its LP fee, and what the Swap event's fee carries
///         when beforeSwap returns an override (Finding 16, VERIFICATION_LEDGER re-verification).
contract DynamicFeeTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPoolManager manager;
    ReplayRouter router;
    FeeProbeHook hook;
    address t0;
    address t1;

    uint24 constant DYNAMIC = 0x800000;
    uint24 constant OVERRIDE = 0x400000;

    function setUp() public {
        manager = IPoolManager(address(new PoolManager(address(this))));
        router = new ReplayRouter(manager);
        address a = address(new MockToken("A", "A", 18));
        address b = address(new MockToken("B", "B", 18));
        (t0, t1) = a < b ? (a, b) : (b, a);
        // BEFORE_SWAP_FLAG = 1 << 7 (Hooks.sol:37); no other flag bits
        address at = address(uint160(1 << 7) ^ (uint160(0x4444) << 144));
        deployCodeTo("DynamicFee.t.sol:FeeProbeHook", at);
        hook = FeeProbeHook(at);
    }

    function _pool(uint24 fee) internal returns (PoolKey memory key) {
        key = PoolKey(Currency.wrap(t0), Currency.wrap(t1), fee, 60, IHooks(address(hook)));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.MODIFY;
        c.key = key;
        c.mlp = IPoolManager.ModifyLiquidityParams(-6000, 6000, 1e21, 0);
        router.exec(c);
    }

    /// returns the fee field of the emitted Swap event
    function _swapFee(PoolKey memory key) internal returns (uint24 fee) {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = key;
        c.sp = IPoolManager.SwapParams(true, -1e15, TickMath.MIN_SQRT_PRICE + 1);
        vm.recordLogs();
        router.exec(c);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(manager) && logs[i].topics[0] == IPoolManager.Swap.selector) {
                (,,,,, fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                return fee;
            }
        }
        revert("no Swap log");
    }

    /// getInitialLPFee(0x800000) == 0 (LPFeeLibrary.sol:51-56, used at PoolManager.sol:127)
    function test_dynamicPool_initialLpFee_isZero() public {
        PoolKey memory key = _pool(DYNAMIC);
        (,,, uint24 lpFee) = manager.getSlot0(key.toId());
        assertEq(lpFee, 0);
    }

    /// beforeSwap returning fee | OVERRIDE_FEE_FLAG: the Swap event carries the override fee (flag stripped),
    /// and the stored slot0.lpFee stays 0 (the override is per swap, not persisted).
    function test_override_feeInSwapEvent() public {
        PoolKey memory key = _pool(DYNAMIC);
        hook.set(2500 | OVERRIDE);
        assertEq(_swapFee(key), 2500);
        (,,, uint24 lpFee) = manager.getSlot0(key.toId());
        assertEq(lpFee, 0, "override is not stored");
    }

    /// Without the override flag the returned value is ignored and the stored LP fee (0) is charged.
    function test_noOverrideFlag_usesStoredFee() public {
        PoolKey memory key = _pool(DYNAMIC);
        hook.set(2500);
        assertEq(_swapFee(key), 0);
    }

    /// On a static-fee pool the hook's fee word is not parsed at all (Hooks.sol:262).
    function test_staticPool_ignoresOverride() public {
        PoolKey memory key = _pool(3000);
        hook.set(2500 | OVERRIDE);
        assertEq(_swapFee(key), 3000);
    }

    /// With a protocol fee the event carries the combined fee pf + lp − pf·lp/1e6 (Pool.sol:307, ProtocolFeeLibrary.sol:38-46).
    function test_override_withProtocolFee_eventCarriesCombinedFee() public {
        PoolKey memory key = _pool(DYNAMIC);
        manager.setProtocolFeeController(address(this));
        manager.setProtocolFee(key, (300 << 12) | 200); // zeroForOne 200 pips
        hook.set(2500 | OVERRIDE);
        uint256 pf = 200;
        uint256 lp = 2500;
        assertEq(uint256(_swapFee(key)), pf + lp - (pf * lp) / 1_000_000); // = 2700
    }

    /// Invalid override (> MAX_LP_FEE) reverts the swap (removeOverrideFlagAndValidate, LPFeeLibrary.sol:75).
    function test_invalidOverride_reverts() public {
        PoolKey memory key = _pool(DYNAMIC);
        hook.set(1_000_001 | OVERRIDE);
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = key;
        c.sp = IPoolManager.SwapParams(true, -1e15, TickMath.MIN_SQRT_PRICE + 1);
        vm.expectRevert();
        router.exec(c);
    }
}
