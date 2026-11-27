// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

/// @notice P0-T2 smoke test: the v4.0.0 pin compiles and a hookless pool can be
///         initialised, given liquidity once and swapped once.
contract SmokeTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    PoolManager manager;
    PoolSwapTest swapRouter;
    PoolModifyLiquidityTest lpRouter;
    PoolKey key;

    function setUp() public {
        // PoolManager.sol:100 — constructor(address initialOwner)
        manager = new PoolManager(address(this));
        swapRouter = new PoolSwapTest(IPoolManager(address(manager)));
        lpRouter = new PoolModifyLiquidityTest(IPoolManager(address(manager)));

        MockERC20 a = new MockERC20("Token A", "A", 18);
        MockERC20 b = new MockERC20("Token B", "B", 18);
        (MockERC20 t0, MockERC20 t1) = address(a) < address(b) ? (a, b) : (b, a);
        for (uint256 i; i < 2; ++i) {
            MockERC20 t = i == 0 ? t0 : t1;
            t.mint(address(this), 1e30);
            t.approve(address(swapRouter), type(uint256).max);
            t.approve(address(lpRouter), type(uint256).max);
        }

        key = PoolKey({
            currency0: Currency.wrap(address(t0)),
            currency1: Currency.wrap(address(t1)),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(0))
        });
    }

    function test_smoke_initialize_addLiquidity_swap() public {
        IPoolManager pm = IPoolManager(address(manager));

        // PoolManager.sol:116 — initialize(PoolKey, uint160) returns (int24 tick)
        int24 tick = manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
        assertEq(tick, 0, "initial tick");

        lpRouter.modifyLiquidity(
            key,
            IPoolManager.ModifyLiquidityParams({tickLower: -120, tickUpper: 120, liquidityDelta: 1e18, salt: bytes32(0)}),
            ""
        );
        assertEq(pm.getLiquidity(key.toId()), 1e18, "pool liquidity after add");

        int256 amountIn = -1e15; // exact input (negative amountSpecified)
        BalanceDelta delta = swapRouter.swap(
            key,
            IPoolManager.SwapParams({
                zeroForOne: true,
                amountSpecified: amountIn,
                sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        // Caller's BalanceDelta: negative = paid by swapper, positive = received (Finding 25).
        assertEq(int256(delta.amount0()), amountIn, "exact input paid in token0");
        assertGt(delta.amount1(), 0, "token1 received");

        (uint160 sqrtPriceX96, int24 tickAfter,, uint24 lpFee) = pm.getSlot0(key.toId());
        assertLt(sqrtPriceX96, TickMath.getSqrtPriceAtTick(0), "price moved down for zeroForOne");
        assertLt(tickAfter, 0, "tick moved down");
        assertEq(lpFee, 3000, "static lp fee");
    }
}
