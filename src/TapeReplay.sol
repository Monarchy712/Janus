// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TransientStateLibrary} from "v4-core/src/libraries/TransientStateLibrary.sol";
import {ReplayRouter} from "./ReplayRouter.sol";
import {TapeReader} from "./TapeReader.sol";
import {TapeEvent, TapeKind} from "./types/TapeEvent.sol";
import {Checkpoint, TickRec, PosRec} from "./types/Checkpoint.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {FixedPoint128} from "v4-core/src/libraries/FixedPoint128.sol";
import {LiquidityAmounts} from "./libraries/LiquidityAmounts.sol";

/// @notice Optional hook view used by anchored mode (ADR-015).
interface ICurrentFee {
    function currentFee() external view returns (uint24);
}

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

    // Classifier modes (docs/CALIBRATION_SPEC.md, ADR-003 #19: no AMBIGUOUS_IN_OUT)
    uint8 internal constant M_FAIL = 0;
    uint8 internal constant M_EXACT_IN = 1;
    uint8 internal constant M_EXACT_OUT = 2;
    uint8 internal constant M_LIMIT = 3;
    uint8 internal constant M_ZERO_MOVE = 4;

    // FAIL reasons
    uint8 internal constant R_NONE = 0;
    uint8 internal constant R_FEE_STATE = 1; // ADR-003 #18
    uint8 internal constant R_NO_MOVE_ZERO = 2;
    uint8 internal constant R_NO_MATCH = 3; // no trial reproduced every field
    uint8 internal constant R_COMMIT = 4; // committed call's Swap log differs from the winning trial
    uint8 internal constant R_BOUNDARY = 5; // recorded price at/beyond the non-binding limit

    /// @notice One simulated attempt at reproducing a Swap event.
    struct Trial {
        bool ran;
        bool reverted;
        bytes4 revertSel;
        int256 amountSpecified;
        uint160 limit;
        int128 a0;
        int128 a1;
        uint160 sqrtP;
        int24 tick;
        uint128 liq;
        uint8 firstDiff; // MATCH or F_* code (comparator order)
    }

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
        uint256 bgPositionLiquidityMismatches; // V-03: background position liquidity vs checkpoints
        bytes32 rawHash;
        // classifier (Phase 3)
        uint256[5] modeCount; // indexed by M_*
        uint256[6] failReasonCount; // indexed by R_*
        bool halted;
        uint256 haltIndex;
    }

    /// @notice A FAIL kept in memory-independent form for calibration.json.
    struct FailRec {
        uint256 index;
        uint64 blockNumber;
        uint8 reason;
        uint8 firstDiff;
    }

    struct CpRec {
        uint64 blockNumber;
        uint256 globals;
        uint256 ticks;
        uint256 words;
        uint256 positions;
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
    uint256 internal constant MAX_FAIL_LINES = 5_000; // per-swap DETAIL lines only; summaries are never capped
    bool internal naive; // Phase 2 naive exact-input mode (NaiveReplayTest); default: classifier
    string internal outDir; // reports/calibration/<tape>
    string internal swapsPath; // classifier: one line per swap (index, mode, amountSpecified, sqrtPriceLimitX96)
    string internal cpPath; // every checkpoint record, always written
    FailRec[] internal failRecs;
    CpRec[] internal cpRecs;
    Trial[4] internal lastFailTrials; // EXACT_IN, EXACT_OUT, LIMIT, ZERO_MOVE trials of the last FAIL
    uint8[] internal swapModes; // per swap, in order
    // classifier results, in swap order (TWIN input when replaying from memory)
    uint256[] internal calIndex;
    int256[] internal calAmt;
    uint160[] internal calLimit;
    bool[] internal calZf;
    // TWIN mode (P4-T1)
    bool internal twin;
    bool internal twinFromMemory;
    address internal hookAddr;
    string internal twinSwapsSource; // reports/calibration/<tape>/swaps.jsonl
    uint256 internal twinCursor;
    bytes32 internal histPoolId;
    bool internal noReports; // in-process passes (e.g. TwinTest's reference calibration) write no files
    ReplayRouter internal st; // strategy router (separate from background; STRATEGY_SPEC / CLAUDE.md constraint 4)
    uint256 internal worldNonce; // hook address namespace per world, so a new world never inherits hook storage
    // divergent-twin bookkeeping (P4-T2)
    bytes4[] internal revSel;
    mapping(bytes4 => uint256) internal revCount;
    uint24 internal feeMin;
    uint24 internal feeMax;
    uint64 internal feeBenchFrom; // set by the runner; fee range also tracked from this block
    uint24 internal feeMinBench;
    uint24 internal feeMaxBench;
    uint256 internal blockSwapGas; // gas of this block's swap calls (pool + hook), reset per block
    uint256 internal totalSwapGas;
    uint256 internal revTotal;
    // anchored mode (ADR-015): residual re-anchoring arbitrageur
    bool internal anchored;
    ReplayRouter internal arb; // separate ARB router / Ledger actor
    uint160 internal histSqrtP; // historical end-of-block price: last recorded Swap (or Initialize) so far
    uint256 internal arbTrades;
    uint256 internal arbVol0;
    uint256 internal arbVol1;
    int256 internal arbProfit; // token1 units, valued at the historical price
    uint256 internal arbFee0;
    uint256 internal arbFee1;
    uint256 internal arbGas;
    int128 internal blkArbA0; // this block's arb trade (caller delta: negative = paid by the arbitrageur)
    int128 internal blkArbA1;
    int256 internal blkArbProfit;
    uint24 internal blkArbFeePips;
    uint256 internal blkArbFeeAmount;
    // metrics validation (ADR-019): LVR decomposition + arbitrage accounting identity
    struct LpKey {
        int24 tl;
        int24 tu;
        bytes32 salt;
    }

    struct LpState {
        uint256 h0; // Σ LP ex-fee token amounts (getAmountsForLiquidity, floored per position)
        uint256 h1;
        uint256 f0; // Σ LP owed fees L·Δfg_inside/2^128 (floored per position)
        uint256 f1;
        uint256 n; // positions with liquidity
    }

    LpKey[] internal bgKeys;
    mapping(bytes32 => bool) internal bgKeySeen;
    uint256 internal blkStratPre0; // strategy position amounts after the block's historical events, before arbitrage
    uint256 internal blkStratPre1;
    uint256 internal blkStratPost0; // ... after arbitrage, before the strategy step
    uint256 internal blkStratPost1;
    int256 internal blkArbDH0; // all LPs' ex-fee holdings change from this block's arb trade
    int256 internal blkArbDH1;
    int256 internal blkArbDF0; // all LPs' owed-fee change from this block's arb trade
    int256 internal blkArbDF1;
    int256 internal blkArbDust0; // a + ΔH + ΔF + ΔP per token: pool rounding not attributed to LPs, protocol or arb
    int256 internal blkArbDust1;
    // ADR-026: the protocol's share of the arbitrageur's fee = change of PoolManager.protocolFeesAccrued per token
    int256 internal blkArbPF0;
    int256 internal blkArbPF1;
    uint256 internal arbProtoFee0;
    uint256 internal arbProtoFee1;
    bool internal protocolFeeTape; // a ProtocolFeeUpdated event was replayed in this run: measure/export the share
    uint256 internal blkArbLpN;
    uint256 internal identityChecks;
    uint256 internal identityViolations;
    int256 internal maxAbsDust;
    // run labels (STEP 1): every TWIN run replays historical order sizes regardless of the hook's fee
    bool internal hookIsBaseline; // FixedFeeHook at the historical fee
    string internal hookName;
    string internal swapsFinalPath; // swaps.jsonl is replaced only when its content changes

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
        _loadCheckpointIndex(dir);
    }

    function _loadCheckpointIndex(string memory dir) internal {
        delete cpBlocks;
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
        st = new ReplayRouter(manager);
        arb = new ReplayRouter(manager);
        manager.setProtocolFeeController(address(this));
        key = m.key;
        poolId = m.key.toId();
        require(PoolId.unwrap(poolId) == m.poolId, "meta PoolKey does not hash to poolId");
        vm.label(address(manager), "PoolManager");
        vm.label(address(bg), "BackgroundRouter");
        vm.label(address(st), "StrategyRouter");
    }

    /// @notice Fresh world for a second run (Calibrate determinism test, ADR-003 #21).
    function _resetWorld() internal {
        _clearRun();
        TapeMeta memory m = _loadMeta(tapeDir);
        // tokens at the original addresses are reused; their balances do not affect pool state
        _setUpWorldWith(m);
    }

    /// @notice Per-run state; calibration results (cal*) are kept for TWIN.
    function _clearRun() internal {
        for (uint256 i; i < bgKeys.length; ++i) {
            delete bgKeySeen[keccak256(abi.encode(bgKeys[i].tl, bgKeys[i].tu, bgKeys[i].salt))];
        }
        delete bgKeys;
        delete stats;
        delete lastEvent;
        delete failRecs;
        delete cpRecs;
        delete swapModes;
        cpNext = 0;
        curBlock = 0;
        failLinesWritten = 0;
        twinCursor = 0;
        for (uint256 i; i < revSel.length; ++i) delete revCount[revSel[i]];
        delete revSel;
        feeMin = type(uint24).max;
        feeMax = 0;
        feeMinBench = type(uint24).max;
        feeMaxBench = 0;
        blockSwapGas = 0;
        totalSwapGas = 0;
        revTotal = 0;
        arbTrades = arbVol0 = arbVol1 = arbFee0 = arbFee1 = arbGas = 0;
        arbProtoFee0 = arbProtoFee1 = 0;
        protocolFeeTape = false;
        arbProfit = 0;
        histSqrtP = 0;
        identityChecks = identityViolations = 0;
        maxAbsDust = 0;
        _clearBlockArb();
    }

    /// @notice The strategy's current position (StrategyRunner overrides); used for the LVR decomposition.
    function _strategyPosition() internal view virtual returns (bool has, int24 tl, int24 tu, bytes32 salt) {
        return (false, 0, 0, 0);
    }

    function _posAmounts(address owner, int24 tl, int24 tu, bytes32 salt, uint160 p)
        internal
        view
        returns (uint128 l, uint256 a0, uint256 a1)
    {
        (l,,) = manager.getPositionInfo(poolId, owner, tl, tu, salt);
        if (l == 0) return (0, 0, 0);
        (a0, a1) = LiquidityAmounts.getAmountsForLiquidity(p, TickMath.getSqrtPriceAtTick(tl), TickMath.getSqrtPriceAtTick(tu), l);
    }

    function _stratAmounts() internal view returns (uint256 a0, uint256 a1) {
        (bool has, int24 tl, int24 tu, bytes32 salt) = _strategyPosition();
        if (!has) return (0, 0);
        (uint160 p,,,) = manager.getSlot0(poolId);
        (, a0, a1) = _posAmounts(address(st), tl, tu, salt, p);
    }

    function _accPos(LpState memory s, address owner, int24 tl, int24 tu, bytes32 salt, uint160 p) internal view {
        (uint128 l, uint256 a0, uint256 a1) = _posAmounts(owner, tl, tu, salt, p);
        if (l == 0) return;
        s.n++;
        s.h0 += a0;
        s.h1 += a1;
        (, uint256 last0, uint256 last1) = manager.getPositionInfo(poolId, owner, tl, tu, salt);
        (uint256 g0, uint256 g1) = manager.getFeeGrowthInside(poolId, tl, tu);
        unchecked {
            s.f0 += FullMath.mulDiv(g0 - last0, l, FixedPoint128.Q128);
            s.f1 += FullMath.mulDiv(g1 - last1, l, FixedPoint128.Q128);
        }
    }

    /// @notice Every LP's ex-fee holdings and owed fees at the current price (background positions + strategy).
    function _lpState() internal view returns (LpState memory s) {
        (uint160 p,,,) = manager.getSlot0(poolId);
        for (uint256 i; i < bgKeys.length; ++i) _accPos(s, address(bg), bgKeys[i].tl, bgKeys[i].tu, bgKeys[i].salt, p);
        (bool has, int24 tl, int24 tu, bytes32 salt) = _strategyPosition();
        if (has) _accPos(s, address(st), tl, tu, salt, p);
    }

    /// @notice Rounding bound per token (ADR-019): 2 wei per position (amounts floored at two evaluations) + 1 per
    ///         position (owed fees floored) + 3 per swap step (pool rounds amountIn up and amountOut down; fee growth
    ///         floored), with at most 2n+1 steps (each step ends at a position boundary or the limit) → 9n + 3.
    function _dustBound(uint256 n) internal pure returns (int256) {
        return int256(9 * n + 3);
    }

    function _recordIdentity(BalanceDelta d, LpState memory s0, LpState memory s1) internal {
        blkArbDH0 = int256(s1.h0) - int256(s0.h0);
        blkArbDH1 = int256(s1.h1) - int256(s0.h1);
        blkArbDF0 = int256(s1.f0) - int256(s0.f0);
        blkArbDF1 = int256(s1.f1) - int256(s0.f1);
        // ADR-026: + the protocol's share (0 when the pool has no protocol fee)
        blkArbDust0 = int256(d.amount0()) + blkArbDH0 + blkArbDF0 + blkArbPF0;
        blkArbDust1 = int256(d.amount1()) + blkArbDH1 + blkArbDF1 + blkArbPF1;
        blkArbLpN = s0.n > s1.n ? s0.n : s1.n;
        identityChecks++;
        int256 b = _dustBound(blkArbLpN);
        int256 m0 = blkArbDust0 < 0 ? -blkArbDust0 : blkArbDust0;
        int256 m1 = blkArbDust1 < 0 ? -blkArbDust1 : blkArbDust1;
        if (m0 > b || m1 > b) identityViolations++;
        if (m0 > maxAbsDust) maxAbsDust = m0;
        if (m1 > maxAbsDust) maxAbsDust = m1;
    }

    function _clearBlockArb() internal {
        blkArbDH0 = blkArbDH1 = blkArbDF0 = blkArbDF1 = blkArbDust0 = blkArbDust1 = 0;
        blkArbPF0 = blkArbPF1 = 0;
        blkArbLpN = 0;
        blkArbA0 = blkArbA1 = 0;
        blkArbProfit = 0;
        blkArbFeePips = 0;
        blkArbFeeAmount = 0;
    }

    // ------------------------------------------------------------------ anchored mode (ADR-015)

    /// @notice floor(sqrt(x)), Babylonian method.
    function _isqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        z = x;
        uint256 y = (x + 1) / 2;
        while (y < z) {
            z = y;
            y = (x / y + y) / 2;
        }
    }

    /// @notice No-arbitrage band [P(1-f), P/(1-f)] in sqrt-price space: [s·√(1-f), s/√(1-f)], f in pips.
    function _band(uint160 s, uint24 f) internal pure returns (uint160 lo, uint160 hi) {
        uint256 q = _isqrt((uint256(1_000_000 - f) << 192) / 1_000_000); // √(1-f) in Q96
        lo = uint160(FullMath.mulDiv(s, q, 1 << 96));
        hi = uint160(FullMath.mulDiv(s, 1 << 96, q));
    }

    /// @notice Value of a caller delta (a0, a1) at price P = (s/2^96)^2, in token1 units (positive = received).
    function _arbValue(int256 a0, int256 a1, uint160 s) internal pure returns (int256) {
        uint256 v = FullMath.mulDiv(FullMath.mulDiv(uint256(a0 < 0 ? -a0 : a0), s, 1 << 96), s, 1 << 96);
        return (a0 < 0 ? -int256(v) : int256(v)) + a1;
    }

    /// @notice The LP fee the hook would charge now: its currentFee() view if it has one, else the last twin swap's
    ///         fee. (Under a protocol fee the fallback is already a combined fee — ADR-026 limitation; only hooks
    ///         without currentFee() on protocol-fee tapes are affected.)
    function _arbFeePips() internal view returns (uint24) {
        try ICurrentFee(address(key.hooks)).currentFee() returns (uint24 f) {
            return f;
        } catch {
            return lastSwapFeeSeen;
        }
    }

    /// @notice Arbitrage step: swap the twin back to the nearest edge of the band around the historical
    ///         end-of-block price. Exact input, unexhaustible amount, band edge as the price limit.
    function _anchor() internal {
        _clearBlockArb();
        (blkStratPre0, blkStratPre1) = _stratAmounts();
        (blkStratPost0, blkStratPost1) = (blkStratPre0, blkStratPre1);
        if (!anchored || !twin || histSqrtP == 0) return;
        (uint160 p,, uint24 pf,) = manager.getSlot0(poolId);
        // ADR-026: the band edge uses the fee an arbitrageur trading that way actually pays — the combined fee
        // dir + lp − dir·lp/1e6 (Pool.sol:307) with that direction's 12-bit protocol fee. Since lo <= P <= hi, a twin
        // above P can only break the upper edge (arb sells token0: zeroForOne, low 12 bits) and one at or below P only
        // the lower edge (arb sells token1: oneForZero, high 12 bits). pf = 0 → the LP fee, exactly as before.
        // (Written inline: a helper function changed the optimizer's output and pool 1's in-harness gas readings.)
        uint24 f = _arbFeePips();
        uint256 dir = p > histSqrtP ? pf & 0xfff : pf >> 12;
        if (dir != 0) f = uint24(dir + f - (dir * f) / 1_000_000);
        (uint160 lo, uint160 hi) = _band(histSqrtP, f);
        if (p >= lo && p <= hi) return;
        bool zf = p > hi; // too expensive: sell token0
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.SWAP);
        c.sp = IPoolManager.SwapParams(zf, -int256(1 << 100), zf ? hi : lo);
        LpState memory s0 = _lpState();
        (uint256 pa0, uint256 pa1) = _protoAccrued();
        uint256 g0 = gasleft();
        try arb.exec(c) returns (BalanceDelta d, BalanceDelta) {
            arbGas += g0 - gasleft();
            if (protocolFeeTape) {
                (uint256 pb0, uint256 pb1) = _protoAccrued();
                blkArbPF0 = int256(pb0) - int256(pa0);
                blkArbPF1 = int256(pb1) - int256(pa1);
                arbProtoFee0 += uint256(blkArbPF0);
                arbProtoFee1 += uint256(blkArbPF1);
            }
            _recordIdentity(d, s0, _lpState());
            (blkStratPost0, blkStratPost1) = _stratAmounts();
            arbTrades++;
            (blkArbA0, blkArbA1) = (d.amount0(), d.amount1());
            blkArbProfit = _arbValue(blkArbA0, blkArbA1, histSqrtP);
            arbProfit += blkArbProfit;
            arbVol0 += uint256(int256(blkArbA0 < 0 ? -blkArbA0 : blkArbA0));
            arbVol1 += uint256(int256(blkArbA1 < 0 ? -blkArbA1 : blkArbA1));
            blkArbFeePips = f;
            uint256 input = uint256(int256(zf ? -blkArbA0 : -blkArbA1));
            blkArbFeeAmount = FullMath.mulDiv(input, f, 1_000_000); // input-token units
            if (zf) arbFee0 += blkArbFeeAmount;
            else arbFee1 += blkArbFeeAmount;
        } catch (bytes memory err) {
            _countRevert(err);
        }
    }

    /// @notice PoolManager.protocolFeesAccrued for both currencies (IProtocolFees.sol:28); read only on protocol-fee
    ///         tapes so that runs without protocol fees touch no extra storage (ADR-026).
    function _protoAccrued() internal view returns (uint256 a0, uint256 a1) {
        if (!protocolFeeTape) return (0, 0);
        a0 = manager.protocolFeesAccrued(key.currency0);
        a1 = manager.protocolFeesAccrued(key.currency1);
    }

    function _countRevert(bytes memory err) internal {
        bytes4 s = err.length >= 4 ? bytes4(err) : bytes4(0);
        if (revCount[s] == 0) revSel.push(s);
        revCount[s]++;
        revTotal++;
    }

    /// @notice true for every run whose results are not historical (a non-baseline hook, or strategy liquidity)
    function _counterfactual() internal view virtual returns (bool) {
        return twin && !hookIsBaseline;
    }

    /// @notice Strategy/runner extension point: called once per tape block after that block's events and
    ///         checkpoint comparison, before the next block (STRATEGY_SPEC "Timing", V-04).
    function _endBlock(uint64 bn, uint64 ts) internal virtual {}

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
        require(m == Mode.CALIBRATE || twin, "TWIN needs _setUpTwin");
        mode = m;
        twinCursor = 0;
        if (m == Mode.TWIN && !twinFromMemory) vm.closeFile(twinSwapsSource); // restart the line reader
        _openFails();
        for (uint256 i; i < chunkCount && !stats.halted; ++i) this.replayChunk(i);
        _finish();
        return stats;
    }

    /// @dev external self-call so EVM memory is released between chunks
    function replayChunk(uint256 i) external {
        require(msg.sender == address(this), "self only");
        TapeEvent[] memory evs = _eventsChunk(i);
        for (uint256 j; j < evs.length && !stats.halted; ++j) _step(evs[j], i * chunkSize + j);
    }

    /// @dev external self-call (fresh memory) for the final block's arbitrage + strategy step
    function endLastBlock(uint64 bn, uint64 ts) external {
        require(msg.sender == address(this), "self only");
        _anchor();
        _endBlock(bn, ts);
    }

    /// @notice Replay events held in memory (tests).
    function _replayEvents(TapeEvent[] memory evs) internal returns (Stats memory) {
        mode = twin ? Mode.TWIN : Mode.CALIBRATE;
        twinCursor = 0;
        _openFails();
        for (uint256 j; j < evs.length && !stats.halted; ++j) _step(evs[j], j);
        _finish();
        return stats;
    }

    function _finish() internal {
        // after a halt the state is not the historical one: later checkpoints are not compared
        if (!stats.halted) {
            _checkpointsUpTo(type(uint64).max);
            // the last block's end-of-block work runs in its own call frame, like every other block (inside
            // replayChunk): gas brackets then never depend on how much memory the caller's frame has grown
            if (curBlock != 0) this.endLastBlock(curBlock, lastEvent.timestamp);
        }
        if (bytes(failsPath).length != 0) vm.writeLine(failsPath, _summaryJson());
        if (bytes(swapsPath).length != 0 && vm.exists(swapsPath)) {
            // replace swaps.jsonl only if it changed, so a deterministic re-run never truncates it under a reader
            string memory fresh = vm.readFile(swapsPath);
            if (!vm.exists(swapsFinalPath) || keccak256(bytes(vm.readFile(swapsFinalPath))) != keccak256(bytes(fresh))) {
                vm.writeFile(swapsFinalPath, fresh);
            }
            vm.removeFile(swapsPath);
        }
    }

    function _step(TapeEvent memory e, uint256 index) internal {
        TapeEvent memory prev = lastEvent;
        _checkOrder(prev, e, index);
        if (e.blockNumber != curBlock) {
            _checkpointsUpTo(e.blockNumber - 1); // every checkpoint block < this block is complete
            if (curBlock != 0) {
                _anchor(); // ADR-015: historical events -> arbitrage -> strategy
                _endBlock(curBlock, prev.timestamp);
            }
            blockSwapGas = 0;
            curBlock = e.blockNumber;
            vm.roll(e.blockNumber);
            vm.warp(e.timestamp);
        }
        uint8 code = MATCH;
        if (e.kind == TapeKind.INIT) code = _init(e);
        else if (e.kind == TapeKind.MODIFY) code = _modify(e, index);
        else if (e.kind == TapeKind.SWAP) {
            code = naive ? _swapNaive(e, index) : mode == Mode.TWIN ? _swapTwin(e, index) : _swapClassify(e, index);
        }
        else if (e.kind == TapeKind.DONATE) code = _donate(e, index);
        else code = _pfee(e, index);
        if (e.kind == TapeKind.SWAP || e.kind == TapeKind.INIT) histSqrtP = e.sqrtPriceX96;
        if (manager.getNonzeroDeltaCount() != 0) stats.settleViolations++;
        stats.events++;
        stats.rawHash = keccak256(abi.encode(stats.rawHash, index, e.kind, code, _slot0Word(), _feeGrowthWord()));
        lastEvent = e;
    }

    function _slot0Word() internal view returns (bytes32) {
        (uint160 p, int24 t,,) = manager.getSlot0(poolId);
        return keccak256(abi.encode(p, t, manager.getLiquidity(poolId)));
    }

    function _feeGrowthWord() internal view returns (bytes32) {
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(poolId);
        return keccak256(abi.encode(g0, g1));
    }

    // ------------------------------------------------------------------ per-event handlers

    function _init(TapeEvent memory e) internal returns (uint8) {
        // initialize does not need unlock (ADR-003 #14); a twin key's fee is the dynamic flag
        if (!twin && e.fee != key.fee) {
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
        bytes32 salt = nsSaltBg(e.sender, e.salt);
        c.mlp = IPoolManager.ModifyLiquidityParams(e.tickLower, e.tickUpper, e.liquidityDelta, salt);
        try bg.exec(c) {
            bytes32 k = keccak256(abi.encode(e.tickLower, e.tickUpper, salt));
            if (!bgKeySeen[k]) {
                bgKeySeen[k] = true;
                bgKeys.push(LpKey(e.tickLower, e.tickUpper, salt));
            }
            return MATCH;
        } catch (bytes memory err) {
            stats.modifyFail++;
            _countRevert(err);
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
            _countRevert(err);
            _noteFail(index, e, "DONATE", F_REVERT, err);
            return F_REVERT;
        }
    }

    function _pfee(TapeEvent memory e, uint256 index) internal returns (uint8) {
        stats.pfee++;
        protocolFeeTape = true; // ADR-026: from here on the arb's protocol share is measured and exported
        try manager.setProtocolFee(key, e.protocolFee) {
            return MATCH;
        } catch (bytes memory err) {
            stats.pfeeFail++;
            _countRevert(err);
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

    // ------------------------------------------------------------------ TWIN mode (P4-T1)

    /// @notice Hook flag bits (HOOK_SPEC mask 0x08C0). Override for other hooks.
    function _hookFlags() internal view virtual returns (uint160) {
        return 0x08C0;
    }

    /// @notice Constructor args, built AFTER the routers exist (ADR-003 #22). Default: FixedFeeHook at the historical fee.
    function _hookArgs(TapeMeta memory m, address[] memory routers) internal view virtual returns (bytes memory) {
        return abi.encode(manager, m.key.fee, routers);
    }

    function _setUpTwin(string memory dir, string memory hookArtifact) internal {
        tapeDir = dir;
        TapeMeta memory m = _loadMeta(dir);
        chunkCount = m.chunkCount;
        chunkSize = m.chunkSize;
        _loadCheckpointIndex(dir);
        twinSwapsSource = string.concat("reports/calibration/", _tapeName(), "/swaps.jsonl");
        require(vm.exists(twinSwapsSource), "run calibration first: swaps.jsonl missing");
        _setUpTwinWith(m, hookArtifact);
    }

    /// @notice Fresh world, routers first, then the hook at its flag address, then the dynamic-fee twin key.
    function _setUpTwinWith(TapeMeta memory m, string memory hookArtifact) internal {
        _clearRun();
        _setUpWorldWith(m);
        histPoolId = m.poolId;
        address[] memory routers = new address[](2);
        routers[0] = address(bg);
        routers[1] = address(st);
        hookAddr = address(_hookFlags() ^ (uint160(0x4444 + worldNonce) << 144));
        worldNonce++;
        deployCodeTo(hookArtifact, _hookArgs(m, routers), hookAddr);
        vm.label(hookAddr, "Hook");
        hookName = hookArtifact;
        hookIsBaseline = keccak256(bytes(hookArtifact)) == keccak256("FixedFeeHook.sol:FixedFeeHook");
        // HOOK_SPEC "Twin pool key": same currencies and tick spacing, fee = DYNAMIC_FEE_FLAG, hooks = hook
        key = PoolKey({
            currency0: m.key.currency0,
            currency1: m.key.currency1,
            fee: 0x800000,
            tickSpacing: m.key.tickSpacing,
            hooks: IHooks(hookAddr)
        });
        poolId = key.toId();
        twin = true;
    }

    /// @notice Swap parameters chosen by calibration, in swap order (ADR-003 #20).
    function _twinParams(uint256 index) internal returns (bool zf, int256 amt, uint160 limit) {
        uint256 k = twinCursor++;
        if (twinFromMemory) {
            require(calIndex[k] == index, "twin: calibration index mismatch");
            return (calZf[k], calAmt[k], calLimit[k]);
        }
        string memory line = vm.readLine(twinSwapsSource);
        require(vm.parseJsonUint(line, ".index") == index, "twin: swaps.jsonl index mismatch");
        zf = vm.parseJsonBool(line, ".zeroForOne");
        amt = vm.parseJsonInt(line, ".amountSpecified");
        limit = uint160(vm.parseJsonUint(line, ".sqrtPriceLimitX96"));
    }

    /// @notice Replay a calibrated swap on the twin pool and compare its Swap log with history (no halting).
    function _swapTwin(TapeEvent memory e, uint256 index) internal returns (uint8 code) {
        stats.swaps++;
        (bool zf, int256 amt, uint160 limit) = _twinParams(index);
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.SWAP);
        c.sp = IPoolManager.SwapParams(zf, amt, limit);
        vm.recordLogs();
        uint256 g0 = gasleft();
        try bg.exec(c) {
            uint256 used = g0 - gasleft();
            blockSwapGas += used;
            totalSwapGas += used;
            code = _compareSwapLog(e);
            uint24 fee = _lastSwapFee();
            if (fee < feeMin) feeMin = fee;
            if (fee > feeMax) feeMax = fee;
            if (feeBenchFrom != 0 && e.blockNumber >= feeBenchFrom) {
                if (fee < feeMinBench) feeMinBench = fee;
                if (fee > feeMaxBench) feeMaxBench = fee;
            }
        } catch (bytes memory err) {
            vm.getRecordedLogs();
            code = F_REVERT;
            _countRevert(err);
            _noteFail(index, e, "TWIN_SWAP", F_REVERT, err);
        }
        _countSwap(code);
        swapModes.push(code == MATCH ? M_EXACT_IN : M_FAIL); // per-swap outcome only
        if (code != MATCH) failRecs.push(FailRec(index, e.blockNumber, R_NO_MATCH, code));
    }

    uint24 internal lastSwapFeeSeen;

    function _lastSwapFee() internal view returns (uint24) {
        return lastSwapFeeSeen;
    }

    // ------------------------------------------------------------------ Phase 3 classifier

    /// @notice Simulate one swap (reverting call) and capture its result.
    function _trial(bool zeroForOne, int256 amountSpecified, uint160 limit, TapeEvent memory e)
        internal
        returns (Trial memory r)
    {
        r.ran = true;
        r.amountSpecified = amountSpecified;
        r.limit = limit;
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.SWAP);
        c.sp = IPoolManager.SwapParams(zeroForOne, amountSpecified, limit);
        try bg.simulate(c) {
            revert("simulate returned"); // unreachable: simulate always reverts
        } catch (bytes memory err) {
            if (err.length >= 4 && bytes4(err) == ReplayRouter.SimResult.selector) {
                (r.a0, r.a1, r.sqrtP, r.tick, r.liq,,) =
                    abi.decode(_stripSelector(err), (int128, int128, uint160, int24, uint128, uint24, uint24));
                r.firstDiff = _firstDiff(r, e);
            } else {
                r.reverted = true;
                r.revertSel = err.length >= 4 ? bytes4(err) : bytes4(0);
                r.firstDiff = F_REVERT;
            }
        }
    }

    function _firstDiff(Trial memory r, TapeEvent memory e) internal pure returns (uint8) {
        if (r.a0 != e.amount0) return F_AMOUNT0;
        if (r.a1 != e.amount1) return F_AMOUNT1;
        if (r.sqrtP != e.sqrtPriceX96) return F_SQRTP;
        if (r.liq != e.liquidity) return F_LIQUIDITY;
        if (r.tick != e.tick) return F_TICK;
        return MATCH;
    }

    function _stripSelector(bytes memory err) internal pure returns (bytes memory out) {
        out = new bytes(err.length - 4);
        for (uint256 i; i < out.length; ++i) out[i] = err[i + 4];
    }

    /// @notice Combined swap fee the PoolManager would charge (Pool.sol:286-307, ProtocolFeeLibrary.sol:17-46).
    function _expectedSwapFee(bool zeroForOne) internal view returns (uint24) {
        (,, uint24 pf, uint24 lp) = manager.getSlot0(poolId);
        uint256 dir = zeroForOne ? pf & 0xfff : pf >> 12;
        if (dir == 0) return lp;
        return uint24(dir + lp - (dir * lp) / 1_000_000);
    }

    /// @notice CALIBRATION_SPEC classifier with ADR-003 #18/#19. Returns MATCH or a F_* code.
    function _swapClassify(TapeEvent memory e, uint256 index) internal returns (uint8) {
        stats.swaps++;
        (uint160 p0,,,) = manager.getSlot0(poolId);
        bool zeroAmounts = e.amount0 == 0 && e.amount1 == 0;
        if (zeroAmounts && e.sqrtPriceX96 == p0) return _failSwap(e, index, R_NO_MOVE_ZERO, F_NO_INPUT);
        bool zf = zeroAmounts ? e.sqrtPriceX96 < p0 : (e.amount0 < 0 || e.amount1 > 0);
        if (_expectedSwapFee(zf) != e.fee) return _failSwap(e, index, R_FEE_STATE, F_FEE);
        uint160 lInf = zf ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        Trial[4] memory tr;
        uint8 cls = M_FAIL;
        if (zeroAmounts) {
            // ZERO_MOVE: amountSpecified = -1, limit = recorded price; zero amounts and the same end state
            tr[3] = _trial(zf, -1, e.sqrtPriceX96, e);
            if (tr[3].firstDiff == MATCH) cls = M_ZERO_MOVE;
        } else {
            int256 amtIn = zf ? int256(e.amount0) : int256(e.amount1); // <= 0
            int256 amtOut = zf ? int256(e.amount1) : int256(e.amount0); // >= 0
            if (amtIn < 0) {
                tr[0] = _trial(zf, amtIn, lInf, e);
                if (tr[0].firstDiff == MATCH) cls = M_EXACT_IN;
            }
            if (cls == M_FAIL && amtOut > 0) {
                tr[1] = _trial(zf, amtOut, lInf, e);
                if (tr[1].firstDiff == MATCH) cls = M_EXACT_OUT;
            }
            if (cls == M_FAIL) {
                bool between = zf ? (lInf < e.sqrtPriceX96 && e.sqrtPriceX96 < p0) : (p0 < e.sqrtPriceX96 && e.sqrtPriceX96 < lInf);
                if (between) {
                    // an amount that should not be exhausted; price pinned by the limit; amounts must still match
                    tr[2] = _trial(zf, 2 * amtIn - 1, e.sqrtPriceX96, e);
                    bool notExhausted = (zf ? int256(tr[2].a0) : int256(tr[2].a1)) != 2 * amtIn - 1;
                    if (tr[2].firstDiff == MATCH && tr[2].sqrtP == e.sqrtPriceX96 && notExhausted) cls = M_LIMIT;
                } else if (e.sqrtPriceX96 <= TickMath.MIN_SQRT_PRICE + 1 || e.sqrtPriceX96 >= TickMath.MAX_SQRT_PRICE - 1) {
                    for (uint256 k; k < 4; ++k) lastFailTrials[k] = tr[k];
                    return _failSwap(e, index, R_BOUNDARY, tr[0].ran ? tr[0].firstDiff : F_SQRTP);
                }
            }
        }
        if (cls == M_FAIL) {
            for (uint256 k; k < 4; ++k) lastFailTrials[k] = tr[k];
            uint8 fd = tr[0].ran ? tr[0].firstDiff : tr[1].ran ? tr[1].firstDiff : tr[2].ran ? tr[2].firstDiff : tr[3].firstDiff;
            _dumpFail(e, index, p0, tr);
            return _failSwap(e, index, R_NO_MATCH, fd);
        }
        Trial memory win = tr[cls == M_EXACT_IN ? 0 : cls == M_EXACT_OUT ? 1 : cls == M_LIMIT ? 2 : 3];
        // commit step: the winning call through exec, Swap log compared with the canonical comparator
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.SWAP);
        c.sp = IPoolManager.SwapParams(zf, win.amountSpecified, win.limit);
        vm.recordLogs();
        bg.exec(c);
        uint8 code = _compareSwapLog(e);
        if (code != MATCH) return _failSwap(e, index, R_COMMIT, code);
        stats.modeCount[cls]++;
        stats.swapMatch++;
        swapModes.push(cls);
        calIndex.push(index);
        calAmt.push(win.amountSpecified);
        calLimit.push(win.limit);
        calZf.push(zf);
        if (bytes(swapsPath).length != 0) {
            vm.writeLine(
                swapsPath,
                string.concat(
                    '{"index":"', vm.toString(index), '","mode":"', MODE_NAMES[cls], '","amountSpecified":"',
                    vm.toString(win.amountSpecified), '","sqrtPriceLimitX96":"', vm.toString(win.limit), '","zeroForOne":',
                    zf ? "true" : "false", "}"
                )
            );
        }
        return MATCH;
    }

    string[5] internal MODE_NAMES = ["FAIL", "EXACT_IN", "EXACT_OUT", "LIMIT", "ZERO_MOVE"];
    string[6] internal REASON_NAMES = ["NONE", "FEE_STATE", "NO_MOVE_ZERO", "NO_MATCH", "COMMIT", "BOUNDARY"];

    /// @notice Record a classifier FAIL and halt the replay (CALIBRATION_SPEC step 5).
    function _failSwap(TapeEvent memory e, uint256 index, uint8 reason, uint8 firstDiff) internal returns (uint8) {
        stats.modeCount[M_FAIL]++;
        stats.failReasonCount[reason]++;
        stats.swapByCode[firstDiff]++;
        stats.fail++;
        if (stats.firstFailIndex == 0) stats.firstFailIndex = index + 1;
        failRecs.push(FailRec(index, e.blockNumber, reason, firstDiff));
        swapModes.push(M_FAIL);
        stats.halted = true;
        stats.haltIndex = index;
        if (bytes(failsPath).length != 0) {
            vm.writeLine(
                failsPath,
                string.concat(
                    '{"type":"SWAP_FAIL","index":"', vm.toString(index), '","block":"', vm.toString(e.blockNumber),
                    '","reason":"', REASON_NAMES[reason], '","firstDiff":"', CODE_NAMES[firstDiff], '"}'
                )
            );
        }
        return firstDiff;
    }

    function _trialJson(string memory name, Trial memory r) internal view returns (string memory) {
        if (!r.ran) return string.concat('{"mode":"', name, '","ran":false}');
        return string.concat(
            '{"mode":"', name, '","amountSpecified":"', vm.toString(r.amountSpecified), '","limit":"', vm.toString(r.limit),
            '","reverted":', r.reverted ? "true" : "false", ',"revertSelector":"', vm.toString(r.revertSel),
            string.concat(
                '","a0":"', vm.toString(r.a0), '","a1":"', vm.toString(r.a1), '","sqrtP":"', vm.toString(r.sqrtP),
                '","liq":"', vm.toString(r.liq), '","tick":"', vm.toString(r.tick), '","firstDiff":"', CODE_NAMES[r.firstDiff], '"}'
            )
        );
    }

    /// @notice FAIL dump: pre-swap state, the recorded event and every trial with its first differing field.
    function _dumpFail(TapeEvent memory e, uint256 index, uint160 p0, Trial[4] memory tr) internal {
        if (bytes(failsPath).length == 0) return;
        string memory s = string.concat(
            '{"type":"SWAP_FAIL_DUMP","index":"', vm.toString(index), '","block":"', vm.toString(e.blockNumber),
            '","tx":"', vm.toString(e.txIndex), '","logIndex":"', vm.toString(e.logIndex), '","pre":'
        );
        s = string.concat(s, _preJson(p0), ',"recorded":', _recJson(e), ',"trials":[');
        s = string.concat(s, _trialJson("EXACT_IN", tr[0]), ",", _trialJson("EXACT_OUT", tr[1]), ",");
        s = string.concat(s, _trialJson("LIMIT", tr[2]), ",", _trialJson("ZERO_MOVE", tr[3]), "]}");
        vm.writeLine(failsPath, s);
    }

    function _preJson(uint160 p0) internal view returns (string memory s) {
        (, int24 t0, uint24 pf, uint24 lp) = manager.getSlot0(poolId);
        s = string.concat('{"sqrtP":"', vm.toString(p0), '","tick":"', vm.toString(t0), '","liquidity":"');
        s = string.concat(s, vm.toString(manager.getLiquidity(poolId)), '","protocolFee":"', vm.toString(pf), '","lpFee":"', vm.toString(lp));
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(poolId);
        s = string.concat(s, '","fg0":"', vm.toString(g0), '","fg1":"', vm.toString(g1), '"}');
    }

    function _recJson(TapeEvent memory e) internal pure returns (string memory s) {
        s = string.concat('{"a0":"', vm.toString(e.amount0), '","a1":"', vm.toString(e.amount1), '","sqrtP":"', vm.toString(e.sqrtPriceX96));
        s = string.concat(s, '","liq":"', vm.toString(e.liquidity), '","tick":"', vm.toString(e.tick), '","fee":"', vm.toString(e.fee), '"}');
    }

    function _countSwap(uint8 code) internal {
        stats.swapByCode[code]++;
        if (code == MATCH) stats.swapMatch++;
        else {
            stats.fail++;
            if (stats.firstFailIndex == 0) stats.firstFailIndex = stats.events + 1;
        }
    }

    function _compareSwapLog(TapeEvent memory e) internal returns (uint8) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory l = logs[i];
            if (l.emitter != address(manager) || l.topics[0] != IPoolManager.Swap.selector) continue;
            (int128 a0, int128 a1, uint160 p, uint128 liq, int24 t, uint24 fee) =
                abi.decode(l.data, (int128, int128, uint160, uint128, int24, uint24));
            lastSwapFeeSeen = fee;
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
        CpRec memory r = CpRec(cp.blockNumber, _cmpGlobals(cp), _cmpTicks(cp), _cmpWords(cp), _cmpPositions(cp));
        cpRecs.push(r);
        stats.bgPositionLiquidityMismatches += _cmpPositionLiquidity(cp);
        uint256 bad = r.globals + r.ticks + r.words + r.positions;
        if (bad != 0) {
            stats.checkpointMismatches++;
            stats.checkpointFieldMismatches += bad;
        }
        if (bytes(cpPath).length != 0) vm.writeLine(cpPath, _cpJson(cp, r, bad)); // every record, never capped
    }

    function _cpJson(Checkpoint memory cp, CpRec memory r, uint256 bad) internal view returns (string memory s) {
        s = string.concat(
            '{"block":"', vm.toString(cp.blockNumber), '","match":', bad == 0 ? "true" : "false", ',"globals":"',
            vm.toString(r.globals), '","ticks":"', vm.toString(r.ticks), '","words":"', vm.toString(r.words)
        );
        (uint160 p,,,) = manager.getSlot0(poolId);
        s = string.concat(s, '","positions":"', vm.toString(r.positions), '","localSqrtP":"', vm.toString(p), '","wantSqrtP":"');
        s = string.concat(
            s, vm.toString(cp.sqrtPriceX96), '","localLiq":"', vm.toString(manager.getLiquidity(poolId)), '","wantLiq":"',
            vm.toString(cp.liquidity), '"}'
        );
    }

    function _cmpGlobals(Checkpoint memory cp) internal view returns (uint256 bad) {
        (uint160 p, int24 t, uint24 pf, uint24 lp) = manager.getSlot0(poolId);
        if (p != cp.sqrtPriceX96) bad++;
        if (t != cp.tick) bad++;
        if (pf != cp.protocolFee) bad++;
        if (lp != (twin ? 0 : cp.lpFee)) bad++; // twin: DynamicFeeTest proves slot0.lpFee stays 0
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

    function _cmpPositionLiquidity(Checkpoint memory cp) internal view returns (uint256 bad) {
        for (uint256 i; i < cp.positions.length; ++i) {
            PosRec memory w = cp.positions[i];
            (uint128 l,,) =
                manager.getPositionInfo(poolId, address(bg), w.tickLower, w.tickUpper, nsSaltBg(w.owner, w.salt));
            if (l != w.liquidity) bad++;
        }
    }

    // ------------------------------------------------------------------ reporting

    function _tapeName() internal view returns (string memory) {
        string[] memory parts = vm.split(tapeDir, "/");
        return parts[parts.length - 1];
    }

    /// @notice reports/calibration/<tape>/{swaps.jsonl, fails.jsonl, checkpoints.jsonl}; naive runs use a "naive-" prefix.
    function _openFails() internal {
        failsPath = "";
        cpPath = "";
        swapsPath = "";
        if (bytes(tapeDir).length == 0) return;
        outDir = string.concat("reports/calibration/", _tapeName());
        if (noReports) return;
        vm.createDir(outDir, true);
        string memory pre = naive ? "naive-" : twin ? "twin-" : "";
        failsPath = string.concat(outDir, "/", pre, "fails.jsonl");
        cpPath = string.concat(outDir, "/", pre, "checkpoints.jsonl");
        swapsFinalPath = naive || twin ? "" : string.concat(outDir, "/swaps.jsonl");
        swapsPath = naive || twin ? "" : string.concat(outDir, "/swaps.jsonl.tmp");
        if (vm.exists(failsPath)) vm.removeFile(failsPath);
        if (vm.exists(cpPath)) vm.removeFile(cpPath);
        if (bytes(swapsPath).length != 0 && vm.exists(swapsPath)) vm.removeFile(swapsPath);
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
            '{"type":"SUMMARY","mode":"', naive ? "naive" : twin ? "twin" : "classifier", '","events":"', vm.toString(stats.events), '","swaps":"', vm.toString(stats.swaps),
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
        for (uint8 i; i < 5; ++i) s = string.concat(s, '","mode_', MODE_NAMES[i], '":"', vm.toString(stats.modeCount[i]));
        for (uint8 i = 1; i < 6; ++i) s = string.concat(s, '","failReason_', REASON_NAMES[i], '":"', vm.toString(stats.failReasonCount[i]));
        s = string.concat(s, '","halted":', stats.halted ? "true" : "false", ',"haltIndex":"', vm.toString(stats.haltIndex));
        if (twin) {
            s = string.concat(
                s, '","hook":"', hookName, '","counterfactual":', _counterfactual() ? "true" : "false",
                ',"orderFlowFixed":true,"anchored":', anchored ? "true" : "false", ',"arbTrades":"', vm.toString(arbTrades),
                '","feeMin":"', vm.toString(stats.swaps == 0 ? 0 : feeMin), '","feeMax":"', vm.toString(feeMax)
            );
        }
        s = string.concat(
            s, '","checkpoints":"', vm.toString(stats.checkpoints), '","checkpointMismatches":"',
            vm.toString(stats.checkpointMismatches), '","settleViolations":"', vm.toString(stats.settleViolations),
            '","rawHash":"', vm.toString(stats.rawHash), '"}'
        );
    }
}
