// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice One tape event (docs/TAPE_FORMAT.md). Field order is the ABI layout of tape.bin chunks.
/// kind: 0 INIT, 1 MODIFY, 2 SWAP, 3 DONATE, 4 PFEE
struct TapeEvent {
    uint8 kind;
    uint64 blockNumber;
    uint64 timestamp;
    uint32 txIndex;
    uint32 logIndex;
    address sender;
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
    int128 amount0;
    int128 amount1;
    uint160 sqrtPriceX96;
    uint128 liquidity;
    int24 tick;
    uint24 fee;
    uint256 donate0;
    uint256 donate1;
    uint24 protocolFee;
}

library TapeKind {
    uint8 internal constant INIT = 0;
    uint8 internal constant MODIFY = 1;
    uint8 internal constant SWAP = 2;
    uint8 internal constant DONATE = 3;
    uint8 internal constant PFEE = 4;
}
