// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {FixedPoint128} from "v4-core/src/libraries/FixedPoint128.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TapeReplay} from "./TapeReplay.sol";
import {ReplayRouter} from "./ReplayRouter.sol";
import {LiquidityAmounts} from "./libraries/LiquidityAmounts.sol";
import {IStrategy} from "./strategies/IStrategy.sol";
import {TapeEvent} from "./types/TapeEvent.sol";

interface ICuratedBand {
    function setBand(int24 lower, int24 upper) external;
}

/// @title StrategyRunner
/// @notice Phase 5 runner (STRATEGY_SPEC + ADR-003): strategies enter at benchFrom and are called once per tape block
///         after that block's events (V-04). The runner owns salts ("JANUS.ST.v1"), funding, sizing and the Ledger;
///         strategies only return target ranges. No inventory swaps: leftovers stay idle. Writes per-block raw
///         records (METRICS_SPEC inputs) from benchFrom to reports/raw/<tape>/<runId>.jsonl (P6-T1, ADR-011).
abstract contract StrategyRunner is TapeReplay {
    using StateLibrary for IPoolManager;

    uint8 internal constant BACKGROUND = 0;
    uint8 internal constant STRATEGY = 1;
    uint8 internal constant HOOK = 2;

    struct ActorLedger {
        uint256 deposited0;
        uint256 deposited1;
        uint256 withdrawn0; // principal returned to idle on removals
        uint256 withdrawn1;
        uint256 fees0; // fees collected into idle
        uint256 fees1;
        uint256 rebalances;
        uint256 gas; // gasleft() brackets
        uint256 rejected;
        uint256 reverts;
    }

    ActorLedger[3] internal ledger;
    IStrategy internal strategy;
    string internal strategyName;
    string internal runId;
    uint64 internal benchFrom; // 0 = default (block of the event at 50% of the tape)
    uint256 internal budgetBps = 1000; // initial strategy liquidity = 10% of active pool liquidity at benchFrom (ADR-012)
    bool internal setBandAtBench; // CuratedRangeHook: curator sets band = tick ± bandHalfWidthSpacings * spacing
    int24 internal bandHalfWidthSpacings = 20;

    bool internal benchStarted;
    uint256 internal budget0;
    uint256 internal budget1;
    uint256 internal idle0;
    uint256 internal idle1;
    int24 internal posLower;
    int24 internal posUpper;
    uint128 internal posLiq;
    bytes32 internal posSalt;
    uint256 internal posId;
    uint32 internal lastActionRejected;
    uint256 internal strategyDeploys;
    uint256 internal blocksTotal;
    uint256 internal blocksInRange;
    uint256 internal benchSwapGas;
    string internal rawPath;
    bytes32 internal rawExportHash;
    int24 internal benchBandLower;
    int24 internal benchBandUpper;

    error BudgetViolation(uint256 paid0, uint256 paid1, uint256 idle0, uint256 idle1); // V-02

    // ------------------------------------------------------------------ configuration

    function _resetRunner() internal {
        for (uint256 i; i < 3; ++i) delete ledger[i];
        benchStarted = false;
        budget0 = budget1 = idle0 = idle1 = 0;
        posLower = posUpper = 0;
        posLiq = 0;
        posSalt = 0;
        posId = 0;
        lastActionRejected = 0;
        strategyDeploys = 0;
        blocksTotal = blocksInRange = 0;
        benchSwapGas = 0;
        rawExportHash = 0;
        rawPath = "";
    }

    /// @notice Block of the tape event at 50% (ADR-003 #25 default).
    function _defaultBenchFrom() internal view returns (uint64) {
        TapeMeta memory m = _loadMeta(tapeDir);
        uint256 mid = m.total / 2;
        TapeEvent[] memory evs = _eventsChunk(mid / chunkSize);
        return evs[mid % chunkSize].blockNumber;
    }

    function _strategyPosition() internal view virtual override returns (bool, int24, int24, bytes32) {
        return (posLiq > 0, posLower, posUpper, posSalt);
    }

    function _counterfactual() internal view virtual override returns (bool) {
        return (twin && !hookIsBaseline) || strategyDeploys > 0;
    }

    // ------------------------------------------------------------------ per block

    function _endBlock(uint64 bn, uint64 ts) internal virtual override {
        if (address(strategy) == address(0) && !setBandAtBench) return;
        if (benchFrom == 0) benchFrom = _defaultBenchFrom();
        if (bn < benchFrom) return;
        benchSwapGas += blockSwapGas;
        if (!benchStarted) {
            benchStarted = true;
            _atBenchFrom(bn, ts);
        } else if (address(strategy) != address(0)) {
            IStrategy.BlockContext memory c = _ctx(bn, ts);
            uint256 g0 = gasleft();
            (bool act, IStrategy.Action memory a) = strategy.onBlock(c);
            if (act) {
                _remove();
                if (!a.exit) _add(a);
                ledger[STRATEGY].rebalances++;
                ledger[STRATEGY].gas += g0 - gasleft();
            }
        }
        _writeRaw(bn, ts);
    }

    function _atBenchFrom(uint64 bn, uint64 ts) internal {
        (, int24 tick,,) = manager.getSlot0(poolId);
        if (setBandAtBench) {
            int24 h = bandHalfWidthSpacings * key.tickSpacing;
            benchBandLower = tick - h;
            benchBandUpper = tick + h;
            ICuratedBand(hookAddr).setBand(benchBandLower, benchBandUpper); // this contract is the curator
        }
        if (address(strategy) != address(0)) {
            IStrategy.BlockContext memory c = _ctx(bn, ts);
            uint256 g0 = gasleft();
            IStrategy.Action memory a = strategy.initialize(c);
            if (!a.exit) {
                _sizeBudget(c, a);
                _add(a);
            }
            ledger[STRATEGY].gas += g0 - gasleft();
        }
        _openRaw(bn);
    }

    /// @notice Budget: the token amounts that buy budgetBps of the active pool liquidity on the initial range,
    ///         rounded up (ADR-012). Deposited once at benchFrom.
    function _sizeBudget(IStrategy.BlockContext memory c, IStrategy.Action memory a) internal {
        uint128 target = uint128((uint256(c.poolLiquidity) * budgetBps) / 10_000);
        uint160 sa = TickMath.getSqrtPriceAtTick(a.tickLower);
        uint160 sb = TickMath.getSqrtPriceAtTick(a.tickUpper);
        uint160 p = c.sqrtPriceX96;
        if (p <= sa) {
            budget0 = SqrtPriceMath.getAmount0Delta(sa, sb, target, true);
        } else if (p < sb) {
            budget0 = SqrtPriceMath.getAmount0Delta(p, sb, target, true);
            budget1 = SqrtPriceMath.getAmount1Delta(sa, p, target, true);
        } else {
            budget1 = SqrtPriceMath.getAmount1Delta(sa, sb, target, true);
        }
        idle0 = budget0;
        idle1 = budget1;
        ledger[STRATEGY].deposited0 = budget0;
        ledger[STRATEGY].deposited1 = budget1;
    }

    function _ctx(uint64 bn, uint64 ts) internal view returns (IStrategy.BlockContext memory c) {
        (uint160 p, int24 tick,,) = manager.getSlot0(poolId);
        c = IStrategy.BlockContext(
            bn, ts, p, tick, manager.getLiquidity(poolId), key.tickSpacing, posLower, posUpper, posLiq, idle0, idle1, lastActionRejected
        );
    }

    // ------------------------------------------------------------------ position management (strategy router)

    function _remove() internal {
        if (posLiq == 0) return;
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.MODIFY);
        c.mlp = IPoolManager.ModifyLiquidityParams(posLower, posUpper, -int256(uint256(posLiq)), posSalt);
        try st.exec(c) returns (BalanceDelta d, BalanceDelta f) {
            uint256 got0 = uint256(uint128(d.amount0()));
            uint256 got1 = uint256(uint128(d.amount1()));
            uint256 fee0 = uint256(uint128(f.amount0()));
            uint256 fee1 = uint256(uint128(f.amount1()));
            idle0 += got0;
            idle1 += got1;
            ledger[STRATEGY].fees0 += fee0;
            ledger[STRATEGY].fees1 += fee1;
            ledger[STRATEGY].withdrawn0 += got0 - fee0;
            ledger[STRATEGY].withdrawn1 += got1 - fee1;
            posLiq = 0;
        } catch (bytes memory err) {
            _rejected(err);
        }
    }

    function _add(IStrategy.Action memory a) internal {
        (uint160 p,,,) = manager.getSlot0(poolId);
        uint128 l = LiquidityAmounts.getLiquidityForAmounts(
            p, TickMath.getSqrtPriceAtTick(a.tickLower), TickMath.getSqrtPriceAtTick(a.tickUpper), idle0, idle1
        );
        // the pool rounds deposits up; shave a hair so the deposit never exceeds idle (V-02)
        if (l > 1) l -= l / 1e9 + 1;
        if (l == 0) return;
        bytes32 salt = nsSaltSt(address(strategy), ++posId);
        ReplayRouter.Call memory c = _call(ReplayRouter.Op.MODIFY);
        c.mlp = IPoolManager.ModifyLiquidityParams(a.tickLower, a.tickUpper, int256(uint256(l)), salt);
        try st.exec(c) returns (BalanceDelta d, BalanceDelta) {
            uint256 paid0 = d.amount0() < 0 ? uint256(uint128(-d.amount0())) : 0;
            uint256 paid1 = d.amount1() < 0 ? uint256(uint128(-d.amount1())) : 0;
            if (paid0 > idle0 || paid1 > idle1) revert BudgetViolation(paid0, paid1, idle0, idle1);
            idle0 -= paid0;
            idle1 -= paid1;
            (posLower, posUpper, posLiq, posSalt) = (a.tickLower, a.tickUpper, l, salt);
            strategyDeploys++;
        } catch (bytes memory err) {
            if (err.length >= 4 && bytes4(err) == BudgetViolation.selector) {
                assembly ("memory-safe") {
                    revert(add(err, 32), mload(err))
                }
            }
            _rejected(err);
        }
    }

    function _rejected(bytes memory err) internal {
        lastActionRejected++;
        ledger[STRATEGY].rejected++;
        ledger[STRATEGY].reverts++;
        _countRevert(err);
    }

    // ------------------------------------------------------------------ raw export (P6-T1)

    function _openRaw(uint64 bn) internal {
        if (bytes(runId).length == 0) return; // raw export only for named runs
        string memory dir = string.concat("reports/raw/", _tapeName());
        vm.createDir(dir, true);
        rawPath = string.concat(dir, "/", runId, ".jsonl");
        if (vm.exists(rawPath)) vm.removeFile(rawPath);
        string memory h = string.concat(
            '{"type":"header","schema":"janus.raw/0.1","tape":"', _tapeName(), '","runId":"', runId, '","hook":"', hookName,
            '","strategy":"', strategyName, '","benchFrom":"', vm.toString(bn), '","budgetBps":"', vm.toString(budgetBps)
        );
        h = string.concat(
            h, '","budget0":"', vm.toString(budget0), '","budget1":"', vm.toString(budget1), '","bandLower":"',
            vm.toString(benchBandLower), '","bandUpper":"', vm.toString(benchBandUpper)
        );
        h = string.concat(
            h, '","labels":{"counterfactual":', _counterfactual() ? "true" : "false",
            ',"orderFlowFixed":true,"anchored":', anchored ? "true" : "false",
            ',"backgroundLiquidityExogenous":true,"referencePriceEndogenous":true}}'
        );
        _emitRaw(h);
    }

    /// @notice `s` without its last character (the closing brace of a JSON object).
    function _dropLast(string memory s) internal pure returns (string memory out) {
        bytes memory b = bytes(s);
        out = new string(b.length - 1);
        bytes memory o = bytes(out);
        for (uint256 i; i < o.length; ++i) o[i] = b[i];
    }

    /// @notice ADR-026: append the arb's protocol share per token to a finished raw line.
    function _withProtocolShare(string memory s) internal view returns (string memory) {
        return string.concat(
            _dropLast(s), ',"arbProtocolFee0":"', vm.toString(blkArbPF0), '","arbProtocolFee1":"', vm.toString(blkArbPF1), '"}'
        );
    }

    function _emitRaw(string memory line) internal {
        rawExportHash = keccak256(abi.encode(rawExportHash, line));
        if (bytes(rawPath).length != 0) vm.writeLine(rawPath, line);
    }

    function _uncollected() internal view returns (uint256 u0, uint256 u1) {
        if (posLiq == 0) return (0, 0);
        (uint256 g0, uint256 g1) = manager.getFeeGrowthInside(poolId, posLower, posUpper);
        (, uint256 l0, uint256 l1) = manager.getPositionInfo(poolId, address(st), posLower, posUpper, posSalt);
        unchecked {
            u0 = FullMath.mulDiv(g0 - l0, posLiq, FixedPoint128.Q128);
            u1 = FullMath.mulDiv(g1 - l1, posLiq, FixedPoint128.Q128);
        }
    }

    /// @notice One METRICS_SPEC record per tape block from benchFrom (+ uncollected fees, in-range flag).
    function _writeRaw(uint64 bn, uint64 ts) internal {
        (uint160 p, int24 tick,,) = manager.getSlot0(poolId);
        (uint256 a0, uint256 a1) = posLiq == 0
            ? (uint256(0), uint256(0))
            : LiquidityAmounts.getAmountsForLiquidity(
                p, TickMath.getSqrtPriceAtTick(posLower), TickMath.getSqrtPriceAtTick(posUpper), posLiq
            );
        bool inRange = posLiq > 0 && tick >= posLower && tick < posUpper;
        blocksTotal++;
        if (inRange) blocksInRange++;
        string memory s = string.concat(
            '{"bn":"', vm.toString(bn), '","ts":"', vm.toString(ts), '","sqrtP":"', vm.toString(p), '","tick":"',
            vm.toString(tick), '","poolLiq":"', vm.toString(manager.getLiquidity(poolId))
        );
        s = string.concat(
            s, '","posLower":"', vm.toString(posLower), '","posUpper":"', vm.toString(posUpper), '","posLiq":"',
            vm.toString(posLiq), '","amt0":"', vm.toString(a0), '","amt1":"', vm.toString(a1)
        );
        s = string.concat(
            s, '","idle0":"', vm.toString(idle0), '","idle1":"', vm.toString(idle1), '","fees0Cum":"',
            vm.toString(ledger[STRATEGY].fees0), '","fees1Cum":"', vm.toString(ledger[STRATEGY].fees1)
        );
        (uint256 u0, uint256 u1) = _uncollected();
        s = string.concat(
            s, '","feesUncollected0":"', vm.toString(u0), '","feesUncollected1":"', vm.toString(u1), '","inRange":',
            inRange ? "true" : "false", ',"rebalances":"', vm.toString(ledger[STRATEGY].rebalances)
        );
        s = string.concat(
            s, '","rebalanceGas":"', vm.toString(ledger[STRATEGY].gas), '","hookGasSwaps":"', vm.toString(blockSwapGas),
            '","reverts":"', vm.toString(revTotal)
        );
        s = string.concat(
            s, '","arbA0":"', vm.toString(blkArbA0), '","arbA1":"', vm.toString(blkArbA1), '","arbProfit":"',
            vm.toString(blkArbProfit), '","arbFeePips":"', vm.toString(blkArbFeePips), '","arbFeeAmount":"',
            vm.toString(blkArbFeeAmount), '","histSqrtP":"', vm.toString(histSqrtP)
        );
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(poolId);
        s = string.concat(s, '","fg0":"', vm.toString(g0), '","fg1":"', vm.toString(g1));
        s = string.concat(
            s, '","stratPreArb0":"', vm.toString(blkStratPre0), '","stratPreArb1":"', vm.toString(blkStratPre1),
            '","stratPostArb0":"', vm.toString(blkStratPost0), '","stratPostArb1":"', vm.toString(blkStratPost1)
        );
        s = string.concat(
            s, '","arbLpDH0":"', vm.toString(blkArbDH0), '","arbLpDH1":"', vm.toString(blkArbDH1), '","arbLpDF0":"',
            vm.toString(blkArbDF0), '","arbLpDF1":"', vm.toString(blkArbDF1)
        );
        s = string.concat(
            s, '","arbDust0":"', vm.toString(blkArbDust0), '","arbDust1":"', vm.toString(blkArbDust1), '","arbLpPositions":"',
            vm.toString(blkArbLpN), '"}'
        );
        // ADR-026: the arb's protocol share, on lines after the run's first ProtocolFeeUpdated (before it the protocol
        // fee is 0 and the reader defaults the fields to 0). Without one, lines take exactly the pre-ADR-026 path
        // above (same allocations, so in-harness gas readings and raw hashes are unchanged).
        if (protocolFeeTape) s = _withProtocolShare(s);
        _emitRaw(s);
    }
}
