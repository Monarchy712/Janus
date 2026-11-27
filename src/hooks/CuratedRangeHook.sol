// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";

/// @title CuratedRangeHook
/// @notice HOOK_SPEC + blueprint CuratedRangeHook, mask 0x08C0 (BEFORE_ADD_LIQUIDITY | BEFORE_SWAP | AFTER_SWAP).
///         - Two-sided volatility-adjusted LP fee (ADR-016): clamp(baseFee + k * (EWMA − EWMA_ref), minFee, maxFee),
///           EWMA of |tick change per swap|, returned with OVERRIDE_FEE_FLAG from beforeSwap; the EWMA is updated in
///           afterSwap from the post-swap tick. Calmer than the reference → cheaper; more volatile → dearer.
///         - Liquidity adds gated by a curator-managed router allowlist ("grandfathered": background router allowed).
///         - A curator-set band; afterSwap emits RebalanceSuggested when the tick leaves it.
///         No hookData, no return deltas; the only external reads are PoolManager slot0 (StateLibrary/extsload).
contract CuratedRangeHook {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    uint256 internal constant SCALE = 1e6; // EWMA fixed point
    uint24 internal constant OVERRIDE_FEE_FLAG = 0x400000; // LPFeeLibrary.sol:19
    uint24 internal constant MAX_LP_FEE = 1_000_000; // LPFeeLibrary.sol:25

    IPoolManager public immutable manager;
    address public immutable curator;
    uint24 public immutable baseFee;
    uint24 public immutable minFee;
    uint24 public immutable maxFee;
    uint256 public immutable kPipsPerTick;
    uint256 public immutable alphaBps;
    uint256 public immutable ewmaRef; // reference EWMA (1e6-scaled ticks) at which the fee equals baseFee

    mapping(address => bool) public allowed;
    bool public bandSet;
    int24 public bandLower;
    int24 public bandUpper;
    bool public initialised;
    int24 public lastTick;
    uint256 public ewmaAbsTick; // |tick change| EWMA, scaled by 1e6

    event RebalanceSuggested(PoolId indexed id, int24 tick, int24 lower, int24 upper);
    event BandSet(int24 lower, int24 upper);
    event AllowedSet(address router, bool ok);

    error NotManager();
    error NotAllowed();
    error NotCurator();
    error BadBand();
    error BadParams();

    constructor(
        IPoolManager m,
        address curator_,
        uint24 baseFee_,
        uint24 minFee_,
        uint24 maxFee_,
        uint256 kPipsPerTick_,
        uint256 alphaBps_,
        uint256 ewmaRef_,
        address[] memory routers
    ) {
        if (minFee_ > maxFee_ || maxFee_ > MAX_LP_FEE || alphaBps_ == 0 || alphaBps_ > 10_000) revert BadParams();
        manager = m;
        curator = curator_;
        baseFee = baseFee_;
        minFee = minFee_;
        maxFee = maxFee_;
        kPipsPerTick = kPipsPerTick_;
        alphaBps = alphaBps_;
        ewmaRef = ewmaRef_;
        for (uint256 i; i < routers.length; ++i) allowed[routers[i]] = true;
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

    modifier onlyManager() {
        if (msg.sender != address(manager)) revert NotManager();
        _;
    }

    modifier onlyCurator() {
        if (msg.sender != curator) revert NotCurator();
        _;
    }

    function setAllowed(address router, bool ok) external onlyCurator {
        allowed[router] = ok;
        emit AllowedSet(router, ok);
    }

    function setBand(int24 lower, int24 upper) external onlyCurator {
        if (lower >= upper) revert BadBand();
        bandLower = lower;
        bandUpper = upper;
        bandSet = true;
        emit BandSet(lower, upper);
    }

    /// @notice The LP fee the next swap will pay, in pips.
    function currentFee() public view returns (uint24) {
        int256 f = int256(uint256(baseFee))
            + (int256(kPipsPerTick) * (int256(ewmaAbsTick) - int256(ewmaRef))) / int256(SCALE);
        if (f < int256(uint256(minFee))) f = int256(uint256(minFee));
        if (f > int256(uint256(maxFee))) f = int256(uint256(maxFee));
        return uint24(uint256(f));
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
        return (IHooks.beforeSwap.selector, BeforeSwapDelta.wrap(0), currentFee() | OVERRIDE_FEE_FLAG);
    }

    function afterSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata, BalanceDelta, bytes calldata)
        external
        onlyManager
        returns (bytes4, int128)
    {
        PoolId id = key.toId();
        (, int24 t,,) = manager.getSlot0(id);
        if (initialised) {
            uint256 d = uint256(int256(t > lastTick ? t - lastTick : lastTick - t)) * SCALE;
            ewmaAbsTick = (alphaBps * d + (10_000 - alphaBps) * ewmaAbsTick) / 10_000;
        } else {
            initialised = true; // no AFTER_INITIALIZE permission: the first swap seeds lastTick
        }
        lastTick = t;
        if (bandSet && (t < bandLower || t >= bandUpper)) emit RebalanceSuggested(id, t, bandLower, bandUpper);
        return (IHooks.afterSwap.selector, 0);
    }
}
