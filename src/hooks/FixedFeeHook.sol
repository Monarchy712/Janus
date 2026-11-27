// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {BeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";

/// @title FixedFeeHook
/// @notice Baseline hook (docs/HOOK_SPEC.md): overrides the LP fee of a dynamic-fee pool with a constant and gates
///         liquidity adds by a router allowlist. Mask 0x08C0 = BEFORE_ADD_LIQUIDITY | BEFORE_SWAP | AFTER_SWAP, no
///         return-delta bits. A FixedFeeHook twin with fee = the historical static fee must reproduce the hookless pool.
contract FixedFeeHook {
    IPoolManager public immutable manager;
    uint24 public immutable fee;
    mapping(address => bool) public allowed;

    error NotManager();
    error NotAllowed();

    /// @param routers allowlist, known only after the routers are deployed (ADR-003 #22)
    constructor(IPoolManager m, uint24 f, address[] memory routers) {
        manager = m;
        fee = f;
        for (uint256 i; i < routers.length; ++i) allowed[routers[i]] = true;
        // Permissions field order: lib/v4-core/src/libraries/Hooks.sol struct Permissions
        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: false,
                afterInitialize: false,
                beforeAddLiquidity: true,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: true,
                afterSwap: true,
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: false,
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
    }

    /// @notice The LP fee this hook charges (ADR-015 anchored mode reads it).
    function currentFee() external view returns (uint24) {
        return fee;
    }

    modifier onlyManager() {
        if (msg.sender != address(manager)) revert NotManager();
        _;
    }

    function beforeAddLiquidity(address sender, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        onlyManager
        returns (bytes4)
    {
        if (!allowed[sender]) revert NotAllowed();
        return IHooks.beforeAddLiquidity.selector;
    }

    function beforeSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, bytes calldata)
        external
        view
        onlyManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        // LPFeeLibrary.OVERRIDE_FEE_FLAG = 0x400000 (lib/v4-core/src/libraries/LPFeeLibrary.sol:19)
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), fee | 0x400000);
    }

    function afterSwap(address, PoolKey calldata, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata)
        external
        view
        onlyManager
        returns (bytes4, int128)
    {
        return (IHooks.afterSwap.selector, 0);
    }
}
