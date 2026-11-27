// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {TapeEvent} from "./types/TapeEvent.sol";

/// @title TapeReader
/// @notice Reads a tape directory: meta.json (PoolKey, ADR-003 #11) via vm.parseJson and the
///         abi.encode(TapeEvent[]) chunks tape.bin.NNN via vm.readFileBinary.
abstract contract TapeReader {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error BadKind(uint256 index, uint8 kind);
    error OutOfOrder(uint256 index);
    error ChunkHashMismatch(uint256 chunk);

    struct TapeMeta {
        bytes32 poolId;
        PoolKey key;
        uint256 fromBlock;
        uint256 toBlock;
        uint256 total;
        uint256 chunkSize;
        uint256 chunkCount;
        address[2] tokens;
        uint8[2] decimals;
        string[2] symbols;
        bytes32 tapeHash;
    }

    function _loadMeta(string memory dir) internal view returns (TapeMeta memory m) {
        string memory json = VM.readFile(string.concat(dir, "/meta.json"));
        m.poolId = VM.parseJsonBytes32(json, ".poolId");
        m.key = PoolKey({
            currency0: Currency.wrap(VM.parseJsonAddress(json, ".poolKey.currency0")),
            currency1: Currency.wrap(VM.parseJsonAddress(json, ".poolKey.currency1")),
            fee: uint24(VM.parseJsonUint(json, ".poolKey.fee")),
            tickSpacing: int24(VM.parseJsonInt(json, ".poolKey.tickSpacing")),
            hooks: IHooks(VM.parseJsonAddress(json, ".poolKey.hooks"))
        });
        m.fromBlock = VM.parseJsonUint(json, ".fromBlock");
        m.toBlock = VM.parseJsonUint(json, ".toBlock");
        m.total = VM.parseJsonUint(json, ".events.total");
        m.chunkSize = VM.parseJsonUint(json, ".chunkSize");
        m.chunkCount = VM.parseJsonUint(json, ".chunkCount");
        m.tapeHash = VM.parseJsonBytes32(json, ".tapeHash");
        for (uint256 i; i < 2; ++i) {
            string memory p = string.concat(".tokens[", VM.toString(i), "]");
            m.tokens[i] = VM.parseJsonAddress(json, string.concat(p, ".address"));
            m.decimals[i] = uint8(VM.parseJsonUint(json, string.concat(p, ".decimals")));
            m.symbols[i] = VM.parseJsonString(json, string.concat(p, ".symbol"));
        }
    }

    function _chunkPath(string memory dir, uint256 i) internal pure returns (string memory) {
        string memory n = i < 10 ? string.concat("00", _u(i)) : i < 100 ? string.concat("0", _u(i)) : _u(i);
        return string.concat(dir, "/tape.bin.", n);
    }

    /// @notice Decode chunk i, check its keccak against meta.json, and reject kind > 4.
    function _loadChunk(string memory dir, uint256 i) internal view returns (TapeEvent[] memory evs) {
        bytes memory raw = VM.readFileBinary(_chunkPath(dir, i));
        string memory json = VM.readFile(string.concat(dir, "/meta.json"));
        bytes32 want = VM.parseJsonBytes32(json, string.concat(".chunks[", VM.toString(i), "].keccak256"));
        if (keccak256(raw) != want) revert ChunkHashMismatch(i);
        evs = abi.decode(raw, (TapeEvent[]));
        for (uint256 j; j < evs.length; ++j) {
            if (evs[j].kind > 4) revert BadKind(j, evs[j].kind);
        }
    }

    /// @notice (block, txIndex, logIndex) must strictly increase across the whole tape.
    function _checkOrder(TapeEvent memory prev, TapeEvent memory e, uint256 index) internal pure {
        if (index == 0) return;
        bool inc = e.blockNumber > prev.blockNumber
            || (e.blockNumber == prev.blockNumber
                && (e.txIndex > prev.txIndex || (e.txIndex == prev.txIndex && e.logIndex > prev.logIndex)));
        if (!inc) revert OutOfOrder(index);
    }

    function _u(uint256 x) private pure returns (string memory) {
        return VM.toString(x);
    }
}
