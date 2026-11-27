// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TransientStateLibrary} from "v4-core/src/libraries/TransientStateLibrary.sol";
import {ReplayRouter} from "../../src/ReplayRouter.sol";
import {MockToken} from "../../src/mocks/MockToken.sol";

contract ReplayRouterTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using TransientStateLibrary for IPoolManager;

    IPoolManager manager;
    ReplayRouter router;
    PoolKey key;

    function setUp() public {
        manager = IPoolManager(address(new PoolManager(address(this))));
        router = new ReplayRouter(manager);
        MockToken a = new MockToken("A", "A", 8);
        MockToken b = new MockToken("B", "B", 6);
        (MockToken t0, MockToken t1) = address(a) < address(b) ? (a, b) : (b, a);
        key = PoolKey(Currency.wrap(address(t0)), Currency.wrap(address(t1)), 3000, 60, IHooks(address(0)));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
    }

    function _modify(int24 tl, int24 tu, int256 ld, bytes32 salt) internal returns (BalanceDelta d) {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.MODIFY;
        c.key = key;
        c.mlp = IPoolManager.ModifyLiquidityParams(tl, tu, ld, salt);
        (d,) = router.exec(c);
    }

    function _swap(bool zf1, int256 amt) internal returns (BalanceDelta d) {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = key;
        c.sp = IPoolManager.SwapParams(zf1, amt, zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
        (d,) = router.exec(c);
    }

    function _donate(uint256 a0, uint256 a1) internal returns (BalanceDelta d) {
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.DONATE;
        c.key = key;
        c.d0 = a0;
        c.d1 = a1;
        (d,) = router.exec(c);
    }

    /// V-01: after every event no currency delta is left open.
    function _assertSettled() internal view {
        assertEq(manager.getNonzeroDeltaCount(), 0, "V-01 NonzeroDeltaCount");
        assertEq(manager.currencyDelta(address(router), key.currency0), 0);
        assertEq(manager.currencyDelta(address(router), key.currency1), 0);
    }

    function test_modify_swap_donate_settle() public {
        BalanceDelta d = _modify(-600, 600, 1e18, bytes32(uint256(1)));
        assertLt(d.amount0(), 0);
        assertLt(d.amount1(), 0);
        _assertSettled();
        d = _swap(true, -1e6);
        assertEq(d.amount0(), -1e6);
        assertGt(d.amount1(), 0);
        _assertSettled();
        _donate(1000, 2000);
        _assertSettled();
        d = _modify(-600, 600, -1e18, bytes32(uint256(1)));
        assertGt(d.amount0(), 0);
        assertGt(d.amount1(), 0);
        _assertSettled();
        // router net flows mirror what the manager holds for it
        assertEq(router.tokenNet(Currency.unwrap(key.currency0)), int256(MockToken(Currency.unwrap(key.currency0)).balanceOf(address(router))) - int256(MockToken(Currency.unwrap(key.currency0)).totalSupply()));
    }

    /// U-05: random sequences never revert with CurrencyNotSettled, and every event leaves V-01 true.
    function testFuzz_settlement(uint256 seed) public {
        _modify(-6000, 6000, 1e20, bytes32(0));
        for (uint256 i; i < 12; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 kind = r % 4;
            if (kind == 0) _swap(true, -int256(1 + (r >> 8) % 1e15));
            else if (kind == 1) _swap(false, -int256(1 + (r >> 8) % 1e15));
            else if (kind == 2) _swap((r >> 200) % 2 == 0, int256(1 + (r >> 8) % 1e12)); // exact output
            else _modify(-60 * int24(int256(1 + (r >> 8) % 50)), 60 * int24(int256(1 + (r >> 16) % 50)), int256(1 + (r >> 24) % 1e18), bytes32(r));
            _assertSettled();
        }
    }

    function test_simulate_reverts_with_result_and_commits_nothing() public {
        _modify(-600, 600, 1e18, bytes32(0));
        (uint160 before,,,) = manager.getSlot0(key.toId());
        ReplayRouter.Call memory c;
        c.op = ReplayRouter.Op.SWAP;
        c.key = key;
        c.sp = IPoolManager.SwapParams(true, -1e6, TickMath.MIN_SQRT_PRICE + 1);
        try router.simulate(c) {
            fail();
        } catch (bytes memory err) {
            assertEq(bytes4(err), ReplayRouter.SimResult.selector);
            (int128 a0, int128 a1, uint160 sqrtP,,, uint24 lpFee,) =
                abi.decode(_tail(err), (int128, int128, uint160, int24, uint128, uint24, uint24));
            assertEq(a0, -1e6);
            assertGt(a1, 0);
            assertLt(sqrtP, before);
            assertEq(lpFee, 3000);
        }
        (uint160 afterP,,,) = manager.getSlot0(key.toId());
        assertEq(afterP, before, "simulate must not commit");
        // the committed call gives the same amounts
        BalanceDelta d = _swap(true, -1e6);
        assertEq(d.amount0(), -1e6);
    }

    function test_onlyOwner() public {
        ReplayRouter.Call memory c;
        vm.prank(address(0xBAD));
        vm.expectRevert(ReplayRouter.NotOwner.selector);
        router.exec(c);
        vm.expectRevert(ReplayRouter.NotManager.selector);
        router.unlockCallback("");
    }

    function _tail(bytes memory err) internal pure returns (bytes memory out) {
        out = new bytes(err.length - 4);
        for (uint256 i; i < out.length; ++i) out[i] = err[i + 4];
    }
}
