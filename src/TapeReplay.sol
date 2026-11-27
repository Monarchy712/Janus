// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TransientStateLibrary} from "v4-core/src/libraries/TransientStateLibrary.sol";
import {ReplayRouter} from "./ReplayRouter.sol";
import {TapeReader} from "./TapeReader.sol";
import {TapeEvent, TapeKind} from "./types/TapeEvent.sol";
import {Checkpoint, TickRec, PosRec} from "./types/Checkpoint.sol";

/// @title TapeReplay
/// @notice Replays a tape on a fresh local PoolManager (docs/REPLAY_SPEC.md). Phase 2: hookless CALIBRATE mode
///         with swaps replayed NAIVELY as exact-input with a non-binding price limit. The Phase 3 classifier
///         (docs/CALIBRATION_SPEC.md) replaces `_swapNaive`.
abstract contract TapeReplay is Test, TapeReader {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using TransientStateLibrary for IPoolManager;

    enum Mode {
        CALIBRATE,
        TWIN
    }

    // Swap outcome codes; FAILs are grouped by the first field that differed (fields in comparator order).
    uint8 internal constant MATCH = 0;
    uint8 internal constant F_REVERT = 1;
    uint8 internal constant F_AMOUNT0 = 2;
    uint8 internal constant F_AMOUNT1 = 3;
    uint8 internal constant F_SQRTP = 4;
    uint8 internal constant F_LIQUIDITY = 5;
    uint8 internal constant F_TICK = 6;
    uint8 internal constant F_FEE = 7;
    uint8 internal constant F_SENDER = 8;
    uint8 internal constant F_NO_INPUT = 9; // both amounts zero, or no negative (input) side: naive replay cannot express it
    uint8 internal constant N_CODES = 10;

    struct Stats {
        uint256 events;
        uint256 swaps;
        uint256 swapMatch;
        uint256 fail;
        uint256[10] swapByCode;
        uint256 firstFailIndex; // 1-based; 0 = none
        uint256 initFail;
        uint256 modify;
        uint256 modifyFail;
        uint256 donate;
        uint256 donateFail;
        uint256 pfee;
        uint256 pfeeFail;
        uint256 checkpoints;
        uint256 checkpointMismatches;
        uint256 checkpointFieldMismatches;
        uint256 settleViolations; // V-01
        bytes32 rawHash;
    }

    bytes32 internal constant BG_NAMESPACE = bytes32("JANUS.BG.v1");
    bytes32 internal constant ST_NAMESPACE = bytes32("JANUS.ST.v1");

    IPoolManager internal manager;
    ReplayRouter internal bg;
    PoolKey internal key;
    PoolId internal poolId;
    Mode internal mode;
    Stats internal stats;
    string internal tapeDir;
    uint256 internal chunkCount;
    uint256 internal chunkSize;
    uint64[] internal cpBlocks;
    uint256 internal cpNext;
    uint64 internal curBlock;
    TapeEvent internal lastEvent;
    string internal failsPath;
    uint256 internal failLinesWritten;
    uint256 internal constant MAX_FAIL_LINES = 5_000;

    // ------------------------------------------------------------------ setup

    /// @notice Namespaced salt for background (historical) positions — REPLAY_SPEC "Position namespacing".
    function nsSaltBg(address origSender, bytes32 origSalt) public pure returns (bytes32) {
        return keccak256(abi.encode(BG_NAMESPACE, origSender, origSalt));
    }

    function nsSaltSt(address strategy, uint256 positionId) public pure returns (bytes32) {
        return keccak256(abi.encode(ST_NAMESPACE, strategy, positionId));
    }

    function _setUpWorld(string memory dir) internal {
        tapeDir = dir;
        TapeMeta memory m = _loadMeta(dir);
        chunkCount = m.chunkCount;
        chunkSize = m.chunkSize;
        _setUpWorldWith(m);
        string memory idx = string.concat(dir, "/checkpoints/index.bin");
        if (vm.exists(idx)) {
            uint64[] memory b = abi.decode(vm.readFileBinary(idx), (uint64[]));
            for (uint256 i; i < b.length; ++i) cpBlocks.push(b[i]);
        }
    }

    function _setUpWorldWith(TapeMeta memory m) internal {
        vm.chainId(130);
        manager = IPoolManager(address(new PoolManager(address(this))));
        for (uint256 i; i < 2; ++i) {
            if (m.tokens[i].code.length == 0) {
                deployCodeTo("MockToken.sol:MockToken", abi.encode(m.symbols[i], m.symbols[i], m.decimals[i]), m.tokens[i]);
            }
        }
        bg = new ReplayRouter(manager);
        manager.setProtocolFeeController(address(this));
        key = m.key;
        poolId = m.key.toId();
        require(PoolId.unwrap(poolId) == m.poolId, "meta PoolKey does not hash to poolId");
        vm.label(address(manager), "PoolManager");
        vm.label(address(bg), "BackgroundRouter");
    }

    /// @notice Fresh world for a second run (Calibrate determinism test, ADR-003 #21).
    function _resetWorld() internal {
        delete stats;
        delete lastEvent;
        cpNext = 0;
        curBlock = 0;
        failLinesWritten = 0;
        TapeMeta memory m = _loadMeta(tapeDir);
        // tokens at the original addresses are reused; their balances do not affect pool state
        _setUpWorldWith(m);
    }

    // ------------------------------------------------------------------ data sources (overridable in tests)

    function _eventsChunk(uint256 i) internal view virtual returns (TapeEvent[] memory) {
        return _loadChunk(tapeDir, i);
    }

    function _checkpoint(uint256 k) internal view virtual returns (Checkpoint memory) {
        string memory n = k < 10 ? string.concat("00", vm.toString(k)) : k < 100 ? string.concat("0", vm.toString(k)) : vm.toString(k);
        return abi.decode(vm.readFileBinary(string.concat(tapeDir, "/checkpoints/", n, ".bin")), (Checkpoint));
    }

    // ------------------------------------------------------------------ main loop

    function _replayAll(Mode m) internal returns (Stats memory) {
        require(m == Mode.CALIBRATE, "TWIN mode is Phase 4");
        mode = m;
        _openFails();
        for (uint256 i; i < chunkCount; ++i) this.replayChunk(i);
        _finish();
        return stats;
    }

    /// @dev external self-call so EVM memory is released between chunks
    function replayChunk(uint256 i) external {
        require(msg.sender == address(this), "self only");
        TapeEvent[] memory evs = _eventsChunk(i);
        for (uint256 j; j < evs.length; ++j) _step(evs[j], i * chunkSize + j);
    }

    /// @notice Replay events held in memory (tests).
    function _replayEvents(TapeEvent[] memory evs) internal returns (Stats memory) {
        mode = Mode.CALIBRATE;
        _openFails();
        for (uint256 j; j < evs.length; ++j) _step(evs[j], j);
        _finish();
        return stats;
    }

    function _finish() internal {
        _checkpointsUpTo(type(uint64).max);
        if (bytes(failsPath).length != 0) vm.writeLine(failsPath, _summaryJson());
    }

    function _step(TapeEvent memory e, uint256 index) internal {
        TapeEvent memory prev = lastEvent;
        _checkOrder(prev, e, index);
        if (e.blockNumber != curBlock) {
            _checkpointsUpTo(e.blockNumber - 1); // every checkpoint block < this block is complete
            curBlock = e.blockNumber;
            vm.roll(e.blockNumber);
            vm.warp(e.timestamp);
        }
        uint8 code = MATCH;
        if (e.kind == TapeKind.INIT) code = _init(e);
        else if (e.kind == TapeKind.MODIFY) code = _modify(e, index);
        else if (e.kind == TapeKind.SWAP) code = _swapNaive(e, index);
        else if (e.kind == TapeKind.DONATE) code = _donate(e, index);
        else code = _pfee(e, index);
        if (manager.getNonzeroDeltaCount() != 0) stats.settleViolations++;
        stats.events++;
        stats.rawHash = keccak256(abi.encode(stats.rawHash, index, e.kind, code, _slot0Word()));
        lastEvent = e;
    }

    function _slot0Word() internal view returns (bytes32) {
        (uint160 p, int24 t,,) = manager.getSlot0(poolId);
        return keccak256(abi.encode(p, t, manager.getLiquidity(poolId)));
    }

    // ------------------------------------------------------------------ per-event handlers

    function _init(TapeEvent memory e) internal returns (uint8) {
        // initialize does not need unlock (ADR-003 #14)
        if (e.fee != key.fee) {
            stats.initFail++;
            return F_FEE;
        }
        int24 tick = manager.initialize(key, e.sqrtPriceX96);
        if (tick != e.tick) {
            stats.initFail++;
            return F_TICK;
        }
        return MATCH;
    }

    function _call(ReplayRouter.Op op) internal view returns (ReplayRouter.Call memory c) {
        c.op = op;
        c.key = key;
    }

    function _modify(TapeEvent memory e, uint256 index) internal returns (uint8) {
        stats.modify++;
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.MODIFY);
        c.mlp = IPoolManager.ModifyLiquidityParams(e.tickLower, e.tickUpper, e.liquidityDelta, nsSaltBg(e.sender, e.salt));
        try bg.exec(c) {
            return MATCH;
        } catch (bytes memory err) {
            stats.modifyFail++;
            _noteFail(index, e, "MODIFY", F_REVERT, err);
            return F_REVERT;
        }
    }

    function _donate(TapeEvent memory e, uint256 index) internal returns (uint8) {
        stats.donate++;
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.DONATE);
        c.d0 = e.donate0;
        c.d1 = e.donate1;
        try bg.exec(c) {
            return MATCH;
        } catch (bytes memory err) {
            stats.donateFail++;
            _noteFail(index, e, "DONATE", F_REVERT, err);
            return F_REVERT;
        }
    }

    function _pfee(TapeEvent memory e, uint256 index) internal returns (uint8) {
        stats.pfee++;
        try manager.setProtocolFee(key, e.protocolFee) {
            return MATCH;
        } catch (bytes memory err) {
            stats.pfeeFail++;
            _noteFail(index, e, "PFEE", F_REVERT, err);
            return F_REVERT;
        }
    }

    /// @notice Phase 2: exact input = the historical negative amount, non-binding limit L∞.
    function _swapNaive(TapeEvent memory e, uint256 index) internal returns (uint8 code) {
        stats.swaps++;
        bool zeroForOne = e.amount0 < 0 || e.amount1 > 0;
        int128 amountIn = zeroForOne ? e.amount0 : e.amount1;
        if (amountIn >= 0) {
            code = F_NO_INPUT;
        } else {
            ReplayRouter.Call memory c = _call(ReplayRouter.Op.SWAP);
            c.sp = IPoolManager.SwapParams(
                zeroForOne, int256(amountIn), zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            );
            vm.recordLogs();
            try bg.exec(c) {
                code = _compareSwapLog(e);
            } catch (bytes memory err) {
                vm.getRecordedLogs();
                _countSwap(F_REVERT);
                _noteFail(index, e, "SWAP", F_REVERT, err);
                return F_REVERT;
            }
        }
        _countSwap(code);
        if (code != MATCH) _noteFail(index, e, "SWAP", code, "");
    }

    function _countSwap(uint8 code) internal {
        stats.swapByCode[code]++;
        if (code == MATCH) stats.swapMatch++;
        else {
            stats.fail++;
            if (stats.firstFailIndex == 0) stats.firstFailIndex = stats.events + 1;
        }
    }

    function _compareSwapLog(TapeEvent memory e) internal view returns (uint8) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory l = logs[i];
            if (l.emitter != address(manager) || l.topics[0] != IPoolManager.Swap.selector) continue;
            (int128 a0, int128 a1, uint160 p, uint128 liq, int24 t, uint24 fee) =
                abi.decode(l.data, (int128, int128, uint160, uint128, int24, uint24));
            if (l.topics[1] != PoolId.unwrap(poolId)) return F_REVERT;
            if (a0 != e.amount0) return F_AMOUNT0;
            if (a1 != e.amount1) return F_AMOUNT1;
            if (p != e.sqrtPriceX96) return F_SQRTP;
            if (liq != e.liquidity) return F_LIQUIDITY;
            if (t != e.tick) return F_TICK;
            if (fee != e.fee) return F_FEE;
            if (address(uint160(uint256(l.topics[2]))) != address(bg)) return F_SENDER;
            return MATCH;
        }
        return F_REVERT; // no Swap log
    }

    // ------------------------------------------------------------------ checkpoints (I-02 / I-06)

    function _checkpointsUpTo(uint64 lastCompleteBlock) internal {
        while (cpNext < cpBlocks.length && cpBlocks[cpNext] <= lastCompleteBlock) {
            _compareCheckpoint(_checkpoint(cpNext));
            cpNext++;
        }
    }

    function _compareCheckpoint(Checkpoint memory cp) internal {
        stats.checkpoints++;
        uint256 bad = _cmpGlobals(cp) + _cmpTicks(cp) + _cmpWords(cp) + _cmpPositions(cp);
        if (bad == 0) return;
        stats.checkpointMismatches++;
        stats.checkpointFieldMismatches += bad;
        if (bytes(failsPath).length != 0 && failLinesWritten < MAX_FAIL_LINES) {
            failLinesWritten++;
            (uint160 p,,,) = manager.getSlot0(poolId);
            vm.writeLine(
                failsPath,
                string.concat(
                    '{"type":"CHECKPOINT","block":"', vm.toString(cp.blockNumber), '","mismatchedFields":"', vm.toString(bad),
                    '","localSqrtP":"', vm.toString(p), '","wantSqrtP":"', vm.toString(cp.sqrtPriceX96),
                    '","localLiq":"', vm.toString(manager.getLiquidity(poolId)), '","wantLiq":"', vm.toString(cp.liquidity), '"}'
                )
            );
        }
    }

    function _cmpGlobals(Checkpoint memory cp) internal view returns (uint256 bad) {
        (uint160 p, int24 t, uint24 pf, uint24 lp) = manager.getSlot0(poolId);
        if (p != cp.sqrtPriceX96) bad++;
        if (t != cp.tick) bad++;
        if (pf != cp.protocolFee) bad++;
        if (lp != cp.lpFee) bad++;
        if (manager.getLiquidity(poolId) != cp.liquidity) bad++;
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(poolId);
        if (g0 != cp.feeGrowthGlobal0X128) bad++;
        if (g1 != cp.feeGrowthGlobal1X128) bad++;
    }

    function _cmpTicks(Checkpoint memory cp) internal view returns (uint256 bad) {
        for (uint256 i; i < cp.ticks.length; ++i) {
            TickRec memory w = cp.ticks[i];
            (uint128 lg, int128 ln, uint256 o0, uint256 o1) = manager.getTickInfo(poolId, w.tick);
            if (lg != w.liquidityGross || ln != w.liquidityNet) bad++;
            if (o0 != w.feeGrowthOutside0X128 || o1 != w.feeGrowthOutside1X128) bad++;
        }
    }

    function _cmpWords(Checkpoint memory cp) internal view returns (uint256 bad) {
        for (uint256 i; i < cp.words.length; ++i) {
            if (manager.getTickBitmap(poolId, cp.words[i].word) != cp.words[i].bitmap) bad++;
        }
    }

    function _cmpPositions(Checkpoint memory cp) internal view returns (uint256 bad) {
        for (uint256 i; i < cp.positions.length; ++i) {
            PosRec memory w = cp.positions[i];
            (uint128 l, uint256 f0, uint256 f1) =
                manager.getPositionInfo(poolId, address(bg), w.tickLower, w.tickUpper, nsSaltBg(w.owner, w.salt));
            if (l != w.liquidity) bad++;
            if (f0 != w.feeGrowthInside0LastX128 || f1 != w.feeGrowthInside1LastX128) bad++;
        }
    }

    // ------------------------------------------------------------------ reporting

    function _openFails() internal {
        if (bytes(tapeDir).length == 0) return;
        vm.createDir("reports/calibration", true);
        // one report per tape directory, so runs on different tapes never overwrite each other
        failsPath = string.concat("reports/calibration/naive-", vm.replace(tapeDir, "/", "_"), ".jsonl");
        if (vm.exists(failsPath)) vm.removeFile(failsPath);
    }

    string[10] internal CODE_NAMES =
        ["MATCH", "REVERT", "amount0", "amount1", "sqrtPriceX96", "liquidity", "tick", "fee", "sender", "NO_INPUT"];

    function _noteFail(uint256 index, TapeEvent memory e, string memory what, uint8 code, bytes memory err) internal {
        if (bytes(failsPath).length == 0 || failLinesWritten >= MAX_FAIL_LINES) return;
        failLinesWritten++;
        vm.writeLine(
            failsPath,
            string.concat(
                '{"type":"', what, '","index":"', vm.toString(index), '","block":"', vm.toString(e.blockNumber),
                '","logIndex":"', vm.toString(e.logIndex), '","first":"', CODE_NAMES[code], '","selector":"',
                err.length >= 4 ? vm.toString(bytes4(err)) : "", '"}'
            )
        );
    }

    function _summaryJson() internal view returns (string memory s) {
        s = string.concat(
            '{"type":"SUMMARY","events":"', vm.toString(stats.events), '","swaps":"', vm.toString(stats.swaps),
            '","swapMatch":"', vm.toString(stats.swapMatch), '","swapFail":"', vm.toString(stats.fail),
            '","firstFailEventIndex":"', vm.toString(stats.firstFailIndex == 0 ? 0 : stats.firstFailIndex - 1)
        );
        for (uint8 i = 1; i < N_CODES; ++i) {
            s = string.concat(s, '","fail_', CODE_NAMES[i], '":"', vm.toString(stats.swapByCode[i]));
        }
        s = string.concat(
            s, '","modify":"', vm.toString(stats.modify), '","modifyFail":"', vm.toString(stats.modifyFail),
            '","donate":"', vm.toString(stats.donate), '","donateFail":"', vm.toString(stats.donateFail),
            '","pfee":"', vm.toString(stats.pfee), '","pfeeFail":"', vm.toString(stats.pfeeFail)
        );
        s = string.concat(
            s, '","checkpoints":"', vm.toString(stats.checkpoints), '","checkpointMismatches":"',
            vm.toString(stats.checkpointMismatches), '","settleViolations":"', vm.toString(stats.settleViolations),
            '","rawHash":"', vm.toString(stats.rawHash), '"}'
        );
    }
}
