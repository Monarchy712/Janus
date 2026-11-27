// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";

/// @title StepFeeHook (example: bring your own hook)
/// @notice A deliberately simple dynamic-fee hook: `lowFee` while the pool tick is below `midTick`, `highFee` at or
///         above it. BEFORE_SWAP only (flag 0x0080): no beforeAddLiquidity (no allowlist), no afterSwap, no hookData,
///         no return deltas. Benchmarked purely through janus.config.json — no Janus source or test changes.
contract StepFeeHook {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    IPoolManager public immutable manager;
    int24 public immutable midTick;
    uint24 public immutable lowFee;
    uint24 public immutable highFee;

    error NotManager();

    constructor(IPoolManager m, int24 mid, uint24 low, uint24 high) {
        manager = m;
        midTick = mid;
        lowFee = low;
        highFee = high;
        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: false,
                afterInitialize: false,
                beforeAddLiquidity: false,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: true,
                afterSwap: false,
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: false,
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
    }

    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != address(manager)) revert NotManager();
        (, int24 tick,,) = manager.getSlot0(key.toId());
        uint24 fee = tick < midTick ? lowFee : highFee;
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), fee | 0x400000); // OVERRIDE_FEE_FLAG
    }
}
