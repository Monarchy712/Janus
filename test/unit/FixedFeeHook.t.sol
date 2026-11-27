// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {FixedFeeHook} from "../../src/hooks/FixedFeeHook.sol";
import {ReplayRouter} from "../../src/ReplayRouter.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";

contract FixedFeeHookTest is Test {
    IPoolManager manager;
    ReplayRouter allowedRouter;
    ReplayRouter otherRouter;

    function setUp() public {
        manager = IPoolManager(address(new PoolManager(address(this))));
        allowedRouter = new ReplayRouter(manager);
        otherRouter = new ReplayRouter(manager);
    }

    function _args() internal view returns (bytes memory) {
        address[] memory r = new address[](1);
        r[0] = address(allowedRouter);
        return abi.encode(manager, uint24(2500), r);
    }

    function _at(uint160 flags) internal pure returns (address) {
        return address(flags ^ (uint160(0x4444) << 144));
    }

    /// U-07: mask 0x08C0 passes validateHookPermissions only at an address whose low 14 bits are exactly 0x08C0.
    function test_U07_mask_onlyAtFlagAddress() public {
        deployCodeTo("FixedFeeHook.sol:FixedFeeHook", _args(), _at(0x08C0));
        assertEq(FixedFeeHook(_at(0x08C0)).fee(), 2500);
        assertTrue(FixedFeeHook(_at(0x08C0)).allowed(address(allowedRouter)));
    }

    /// Runs the constructor at `at` the way StdCheats.deployCodeTo does, but returns the raw revert data
    /// (deployCodeTo replaces it with "Failed to create runtime bytecode").
    function _constructAt(address at) internal returns (bool ok, bytes memory ret) {
        vm.etch(at, abi.encodePacked(vm.getCode("FixedFeeHook.sol:FixedFeeHook"), _args()));
        (ok, ret) = at.call("");
    }

    function test_U07_missingFlag_reverts() public {
        (bool ok, bytes memory ret) = _constructAt(_at(0x0880)); // BEFORE_ADD_LIQUIDITY bit missing
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(Hooks.HookAddressNotValid.selector, _at(0x0880)));
    }

    function test_U07_extraFlag_reverts() public {
        (bool ok, bytes memory ret) = _constructAt(_at(0x08C1)); // AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA bit set
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(Hooks.HookAddressNotValid.selector, _at(0x08C1)));
    }

    function test_U07_wrongFlags_deployCodeToRefuses() public {
        vm.expectRevert();
        this.deployExt(_at(0x0080)); // only BEFORE_SWAP
    }

    function deployExt(address at) external {
        deployCodeTo("FixedFeeHook.sol:FixedFeeHook", _args(), at);
    }

    /// Allowlist gating: a router that is not allowlisted cannot add liquidity (HookCallFailed wrapping NotAllowed).
    function test_allowlist_gatesAdds() public {
        deployCodeTo("FixedFeeHook.sol:FixedFeeHook", _args(), _at(0x08C0));
        address a = address(new MockToken("A", "A", 18));
        address b = address(new MockToken("B", "B", 18));
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        PoolKey memory key = PoolKey(Currency.wrap(t0), Currency.wrap(t1), 0x800000, 60, IHooks(_at(0x08C0)));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.MODIFY;
        c.key = key;
        c.mlp = IPoolManager.ModifyLiquidityParams(-600, 600, 1e18, 0);
        allowedRouter.exec(c); // allowed
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                _at(0x08C0),
                IHooks.beforeAddLiquidity.selector,
                abi.encodeWithSelector(FixedFeeHook.NotAllowed.selector),
                abi.encodeWithSelector(Hooks.HookCallFailed.selector)
            )
        );
        otherRouter.exec(c);
    }
}
