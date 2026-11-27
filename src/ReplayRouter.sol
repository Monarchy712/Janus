// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {MockToken} from "./mocks/MockToken.sol";

/// @title ReplayRouter
/// @notice Executes one MODIFY / SWAP / DONATE per unlock against a local PoolManager and settles every delta
///         with freshly minted mock tokens (docs/REPLAY_SPEC.md). `simulate` runs the same call and reverts with
///         the post-state so the caller can try alternatives without committing.
contract ReplayRouter is IUnlockCallback {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    enum Op {
        MODIFY,
        SWAP,
        DONATE
    }

    struct Call {
        Op op;
        PoolKey key;
        IPoolManager.ModifyLiquidityParams mlp;
        IPoolManager.SwapParams sp;
        uint256 d0;
        uint256 d1;
    }

    error NotManager();
    error NotOwner();
    /// @notice Post-state of a simulated call (never committed).
    error SimResult(int128 a0, int128 a1, uint160 sqrtP, int24 tick, uint128 liq, uint24 lpFee, uint24 protocolFee);

    IPoolManager public immutable manager;
    address public immutable owner;
    /// @notice net token flow per currency: + received from the manager, - paid to it
    mapping(address => int256) public tokenNet;

    constructor(IPoolManager m) {
        manager = m;
        owner = msg.sender;
    }

    function exec(Call calldata c) external returns (BalanceDelta d, BalanceDelta f) {
        if (msg.sender != owner) revert NotOwner();
        (d, f) = abi.decode(manager.unlock(abi.encode(false, c)), (BalanceDelta, BalanceDelta));
    }

    /// @notice Always reverts: with SimResult on success, or with the call's own error.
    function simulate(Call calldata c) external {
        if (msg.sender != owner) revert NotOwner();
        manager.unlock(abi.encode(true, c));
    }

    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert NotManager();
        (bool sim, Call memory c) = abi.decode(raw, (bool, Call));
        BalanceDelta d;
        BalanceDelta f;
        if (c.op == Op.MODIFY) (d, f) = manager.modifyLiquidity(c.key, c.mlp, "");
        else if (c.op == Op.SWAP) d = manager.swap(c.key, c.sp, "");
        else d = manager.donate(c.key, c.d0, c.d1, "");
        if (sim) {
            (uint160 sqrtP, int24 tick, uint24 pf, uint24 lpFee) = manager.getSlot0(c.key.toId());
            revert SimResult(d.amount0(), d.amount1(), sqrtP, tick, manager.getLiquidity(c.key.toId()), lpFee, pf);
        }
        _settle(c.key.currency0, d.amount0());
        _settle(c.key.currency1, d.amount1());
        return abi.encode(d, f);
    }

    function _settle(Currency cur, int128 amt) internal {
        address token = Currency.unwrap(cur);
        if (amt < 0) {
            // router owes the manager: sync -> mint to manager -> settle (IPoolManager.sol:189,201)
            manager.sync(cur);
            MockToken(token).mint(address(manager), uint256(uint128(-amt)));
            manager.settle();
        } else if (amt > 0) {
            manager.take(cur, address(this), uint256(uint128(amt)));
        }
        tokenNet[token] += amt;
    }
}
