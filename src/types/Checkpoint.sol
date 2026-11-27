// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice StateView snapshot at the end of a block (tapes/<id>/checkpoints/NNN.bin = abi.encode(Checkpoint)).
struct TickRec {
    int24 tick;
    uint128 liquidityGross;
    int128 liquidityNet;
    uint256 feeGrowthOutside0X128;
    uint256 feeGrowthOutside1X128;
}

struct WordRec {
    int16 word;
    uint256 bitmap;
}

struct PosRec {
    address owner; // original on-chain owner (ModifyLiquidity sender)
    int24 tickLower;
    int24 tickUpper;
    bytes32 salt; // original salt
    uint128 liquidity;
    uint256 feeGrowthInside0LastX128;
    uint256 feeGrowthInside1LastX128;
}

struct Checkpoint {
    uint64 blockNumber;
    uint64 afterEventIndex;
    uint160 sqrtPriceX96;
    int24 tick;
    uint24 protocolFee;
    uint24 lpFee;
    uint128 liquidity;
    uint256 feeGrowthGlobal0X128;
    uint256 feeGrowthGlobal1X128;
    TickRec[] ticks;
    WordRec[] words;
    PosRec[] positions;
}
