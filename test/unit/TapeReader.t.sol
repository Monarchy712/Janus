// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary, PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TapeReader} from "../../src/TapeReader.sol";
import {TapeEvent, TapeKind} from "../../src/types/TapeEvent.sol";
import {Checkpoint} from "../../src/types/Checkpoint.sol";

/// @notice P2-T2: tapes/fixture was encoded in TypeScript (cli/tools/make-fixture.ts from cli/test/fixtures.ts);
///         it must decode identically in Solidity.
contract TapeReaderTest is Test, TapeReader {
    using PoolIdLibrary for PoolKey;

    string constant DIR = "tapes/fixture";

    function test_meta() public view {
        TapeMeta memory m = _loadMeta(DIR);
        assertEq(PoolId.unwrap(m.key.toId()), m.poolId, "PoolKey from meta hashes to poolId");
        assertEq(Currency.unwrap(m.key.currency0), 0x0555E30da8f98308EdB960aa94C0Db47230d2B9c);
        assertEq(m.key.fee, 3000);
        assertEq(m.key.tickSpacing, 60);
        assertEq(m.fromBlock, 100);
        assertEq(m.toBlock, 200);
        assertEq(m.total, 8);
        assertEq(m.chunkSize, 2000);
        assertEq(m.chunkCount, 1);
        assertEq(m.decimals[0], 8);
        assertEq(m.decimals[1], 6);
        assertEq(m.symbols[1], "USDC");
    }

    function test_chunk_roundtrip_byteExact() public view {
        TapeEvent[] memory e = _loadChunk(DIR, 0);
        assertEq(e.length, 8);
        // re-encoding the decoded array reproduces the TypeScript bytes exactly
        assertEq(keccak256(abi.encode(e)), keccak256(vm.readFileBinary("tapes/fixture/tape.bin.000")));
        for (uint256 i; i < e.length; ++i) {
            _checkOrder(i == 0 ? e[0] : e[i - 1], e[i], i);
        }
    }

    function test_chunk_fieldValues() public view {
        TapeEvent[] memory e = _loadChunk(DIR, 0);
        // INIT (cli/test/fixtures.ts fxInit)
        assertEq(e[0].kind, TapeKind.INIT);
        assertEq(e[0].blockNumber, 100);
        assertEq(e[0].timestamp, 1_730_748_359 + 100);
        assertEq(e[0].sender, address(0), "ADR-003 #10");
        assertEq(e[0].fee, 3000);
        assertEq(e[0].tick, 69726);
        assertEq(e[0].sqrtPriceX96, 2587650330974814143950190292037);
        // MODIFY
        assertEq(e[1].kind, TapeKind.MODIFY);
        assertEq(e[1].tickLower, -887220);
        assertEq(e[1].tickUpper, 887220);
        assertEq(e[1].liquidityDelta, 1e18);
        assertEq(e[1].salt, bytes32(uint256(0x2a)));
        assertEq(e[1].sender, 0x4529A01c7A0410167c5740C487A8DE60232617bf);
        // SWAP
        assertEq(e[2].kind, TapeKind.SWAP);
        assertEq(e[2].txIndex, 1);
        assertEq(e[2].logIndex, 1);
        assertEq(e[2].amount0, -1000);
        assertEq(e[2].amount1, 997);
        assertEq(e[2].liquidity, 123456789);
        assertEq(e[2].tick, -887272);
        assertEq(e[3].amount0, 2000);
        assertEq(e[3].amount1, -1990);
        // DONATE
        assertEq(e[4].kind, TapeKind.DONATE);
        assertEq(e[4].donate0, 5);
        assertEq(e[4].donate1, 7);
        // PFEE
        assertEq(e[5].kind, TapeKind.PFEE);
        assertEq(e[5].protocolFee, (100 << 12) | 50);
        assertEq(e[5].sender, address(0));
        // negative MODIFY and a zero-delta poke
        assertEq(e[6].liquidityDelta, -1e17);
        assertEq(e[6].salt, bytes32(uint256(1)));
        assertEq(e[7].liquidityDelta, 0);
    }

    /// TS encodeCheckpoint (cli/commands/checkpoints.ts) == Solidity Checkpoint layout.
    function test_checkpoint_encoding_matchesSolidityStruct() public view {
        bytes memory raw = vm.readFileBinary("tapes/fixture/checkpoint-sample.bin");
        Checkpoint memory c = abi.decode(raw, (Checkpoint));
        assertEq(keccak256(abi.encode(c)), keccak256(raw), "byte-exact");
        assertEq(c.blockNumber, 104);
        assertEq(c.afterEventIndex, 7);
        assertEq(c.tick, -69726);
        assertEq(c.protocolFee, 409650);
        assertEq(c.liquidity, 1e18);
        assertEq(c.feeGrowthGlobal0X128, type(uint128).max);
        assertEq(c.ticks[0].tick, -887220);
        assertEq(c.ticks[0].liquidityNet, -10);
        assertEq(c.words[0].word, -58);
        assertEq(c.words[0].bitmap, type(uint256).max);
        assertEq(c.positions[0].owner, 0x4529A01c7A0410167c5740C487A8DE60232617bf);
        assertEq(c.positions[0].salt, bytes32(uint256(0x2a)));
        assertEq(c.positions[0].feeGrowthInside1LastX128, 9);
    }

    function test_rejects_outOfOrder() public {
        TapeEvent[] memory e = _loadChunk(DIR, 0);
        vm.expectRevert(abi.encodeWithSelector(TapeReader.OutOfOrder.selector, 1));
        this.checkOrderExt(e[2], e[1], 1);
    }

    function checkOrderExt(TapeEvent memory a, TapeEvent memory b, uint256 i) external pure {
        _checkOrder(a, b, i);
    }
}
