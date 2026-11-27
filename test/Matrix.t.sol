// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StrategyHarness} from "./StrategyHarness.sol";
import {IStrategy} from "../src/strategies/IStrategy.sol";
import {StaticRange} from "../src/strategies/StaticRange.sol";
import {BandRebalance} from "../src/strategies/BandRebalance.sol";

/// @notice P6-T1: {FixedFeeHook, CuratedRangeHook} x {StaticRange, BandRebalance} on the ADR-005 tape.
///         Each cell runs twice; both the raw-export hash and the written file must be identical (ADR-011).
///         Writes reports/raw/<tape>/matrix-<cell>.jsonl and .summary.json (sanity numbers, not metrics); run ids are
///         prefixed so `forge test` never overwrites the benchmark's raw exports (ADR-020).
contract MatrixTest is StrategyHarness {
    string constant RAW_DIR = "reports/raw/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0/";

    function _strat(bool band) internal returns (IStrategy) {
        return band ? IStrategy(address(new BandRebalance(WIDTH, BAND_MARGIN, BAND_COOLDOWN))) : IStrategy(address(new StaticRange(WIDTH)));
    }

    function _cell(bool curated, bool band, string memory rid) internal {
        string memory sName = band ? "BandRebalance" : "StaticRange";
        _run(curated, _strat(band), sName, rid);
        bytes32 h1 = rawExportHash;
        bytes32 f1 = keccak256(bytes(vm.readFile(string.concat(RAW_DIR, rid, ".jsonl"))));
        string memory sum1 = _summary(curated, sName);
        Stats memory s = _run(curated, _strat(band), sName, rid);
        bytes32 h2 = rawExportHash;
        bytes32 f2 = keccak256(bytes(vm.readFile(string.concat(RAW_DIR, rid, ".jsonl"))));
        string memory sum2 = _summary(curated, sName);
        assertEq(h1, h2, "raw export hash identical across runs");
        assertEq(f1, f2, "raw file identical across runs");
        assertEq(keccak256(bytes(sum1)), keccak256(bytes(sum2)), "summary identical across runs");
        vm.writeFile(string.concat(RAW_DIR, rid, ".summary.json"), sum2);

        emit log_string(sum2);
        assertEq(s.settleViolations, 0, "V-01");
        assertEq(s.bgPositionLiquidityMismatches, 0, "V-03 background liquidity untouched");
        assertGt(strategyDeploys, 0);
        assertTrue(_counterfactual());
        if (!curated) assertEq(feeMin, 2500);
        if (!curated) assertEq(feeMax, 2500);
        assertTrue(anchored, "benchmark default is anchored");
        if (curated) assertGe(feeMin, CR_MIN);
        if (curated) assertLe(feeMax, CR_MAX);
    }

    function _reverts() internal view returns (string memory j) {
        j = "{";
        for (uint256 i; i < revSel.length; ++i) {
            j = string.concat(j, i == 0 ? "" : ",", '"', vm.toString(revSel[i]), '":"', vm.toString(revCount[revSel[i]]), '"');
        }
        j = string.concat(j, "}");
    }

    /// Deterministic sanity numbers (no runtime, no addresses).
    function _summary(bool curated, string memory sName) internal view returns (string memory j) {
        (uint256 u0, uint256 u1) = _uncollected();
        ActorLedger memory L = ledger[STRATEGY];
        j = string.concat(
            '{"runId":"', runId, '","hook":"', curated ? "CuratedRangeHook" : "FixedFeeHook", '","strategy":"', sName,
            '","benchFrom":"', vm.toString(benchFrom), '","budget0":"', vm.toString(budget0), '","budget1":"', vm.toString(budget1)
        );
        j = string.concat(
            j, '","feesCollected0":"', vm.toString(L.fees0), '","feesCollected1":"', vm.toString(L.fees1),
            '","feesUncollectedAtEnd0":"', vm.toString(u0), '","feesUncollectedAtEnd1":"', vm.toString(u1)
        );
        j = string.concat(
            j, '","rebalances":"', vm.toString(L.rebalances), '","rejected":"', vm.toString(L.rejected), '","deploys":"',
            vm.toString(strategyDeploys), '","blocksInRange":"', vm.toString(blocksInRange), '","blocksTotal":"', vm.toString(blocksTotal)
        );
        j = string.concat(
            j, '","swaps":"', vm.toString(stats.swaps), '","swapsIdenticalToHistory":"', vm.toString(stats.swapMatch),
            '","revertsBySelector":', _reverts(), ',"hookFeeMin":"', vm.toString(feeMin), '","hookFeeMax":"', vm.toString(feeMax)
        );
        j = string.concat(
            j, '","hookFeeMinSinceBench":"', vm.toString(feeMinBench), '","hookFeeMaxSinceBench":"', vm.toString(feeMaxBench),
            '","strategyGas":"', vm.toString(L.gas), '","swapGasSinceBench":"', vm.toString(benchSwapGas)
        );
        j = string.concat(
            j, '","idle0End":"', vm.toString(idle0), '","idle1End":"', vm.toString(idle1), '","arbTrades":"', vm.toString(arbTrades),
            '","arbVolume0":"', vm.toString(arbVol0), '","arbVolume1":"', vm.toString(arbVol1)
        );
        j = string.concat(
            j, '","arbProfitToken1":"', vm.toString(arbProfit), '","arbFee0":"', vm.toString(arbFee0), '","arbFee1":"',
            vm.toString(arbFee1), '","rawExportHash":"', vm.toString(rawExportHash), '","counterfactual":',
            _counterfactual() ? "true" : "false", ',"orderFlowFixed":true,"anchored":', anchored ? "true" : "false", "}"
        );
    }

    function test_matrix_fixedFee_static() public {
        _cell(false, false, "matrix-fixed-static");
    }

    function test_matrix_fixedFee_band() public {
        _cell(false, true, "matrix-fixed-band");
    }

    function test_matrix_curated_static() public {
        _cell(true, false, "matrix-curated-static");
    }

    function test_matrix_curated_band() public {
        _cell(true, true, "matrix-curated-band");
    }
}
