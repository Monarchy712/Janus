import { parseAbi, parseAbiItem, toEventSelector } from "viem";
import { CHAINS } from "./chains.js";

// Event declarations as in lib/v4-core (tag v4.0.0). Types are the ABI types of the
// user-defined value types (PoolId = bytes32, Currency = address, IHooks = address).
//   Initialize / ModifyLiquidity / Swap / Donate: lib/v4-core/src/interfaces/IPoolManager.sol:59-100
//   ProtocolFeeUpdated: lib/v4-core/src/interfaces/IProtocolFees.sol:23
export const EV_INITIALIZE = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
);
export const EV_MODIFY_LIQUIDITY = parseAbiItem(
  "event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)",
);
export const EV_SWAP = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
);
export const EV_DONATE = parseAbiItem(
  "event Donate(bytes32 indexed id, address indexed sender, uint256 amount0, uint256 amount1)",
);
export const EV_PROTOCOL_FEE_UPDATED = parseAbiItem("event ProtocolFeeUpdated(bytes32 indexed id, uint24 protocolFee)");

export const POOL_EVENTS = [EV_INITIALIZE, EV_MODIFY_LIQUIDITY, EV_SWAP, EV_DONATE, EV_PROTOCOL_FEE_UPDATED] as const;

export const TOPIC = {
  INITIALIZE: toEventSelector(EV_INITIALIZE),
  MODIFY_LIQUIDITY: toEventSelector(EV_MODIFY_LIQUIDITY),
  SWAP: toEventSelector(EV_SWAP),
  DONATE: toEventSelector(EV_DONATE),
  PROTOCOL_FEE_UPDATED: toEventSelector(EV_PROTOCOL_FEE_UPDATED),
} as const;

// StateView ABI (vendored, ADR-003/TECH_STACK): Uniswap/v4-periphery src/lens/StateView.sol.
export const STATE_VIEW_ABI = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getTickInfo(bytes32 poolId, int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128)",
  "function getFeeGrowthGlobals(bytes32 poolId) view returns (uint256 feeGrowthGlobal0, uint256 feeGrowthGlobal1)",
  "function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)",
  "function getTickBitmap(bytes32 poolId, int16 tick) view returns (uint256 tickBitmap)",
  "function getPositionInfo(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128)",
  // ImmutableState (v4-periphery src/base/ImmutableState.sol): `IPoolManager public immutable poolManager`
  "function poolManager() view returns (address)",
]);

export const ERC20_META_ABI = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function name() view returns (string)",
]);

// Finding 18 (Uniswap/Unichain docs); ADR-024: derived from the per-chain config.
export const ADDRESSES: Record<number, { poolManager: `0x${string}`; stateView: `0x${string}` }> = Object.fromEntries(
  Object.values(CHAINS).map((c) => [c.chainId, { poolManager: c.poolManager, stateView: c.stateView }]),
);

// LPFeeLibrary (lib/v4-core/src/libraries/LPFeeLibrary.sol)
export const DYNAMIC_FEE_FLAG = 0x800000;
export const MAX_LP_FEE = 1_000_000;
