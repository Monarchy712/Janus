// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StrategyRunner} from "../src/StrategyRunner.sol";
import {IStrategy} from "../src/strategies/IStrategy.sol";

/// @notice Shared harness for strategy and matrix runs on the ADR-005 tape.
abstract contract StrategyHarness is StrategyRunner {
    string constant TAPE = "tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0";

    // CuratedRangeHook parameters for this pool (ADR-012)
    uint24 constant CR_BASE = 2500; // historical static fee
    uint24 constant CR_MIN = 500;
    uint24 constant CR_MAX = 10_000;
    uint256 constant CR_K = 9000; // pips per tick of (EWMA − ref): maps pre-bench p10 → minFee (ADR-016)
    uint256 constant CR_ALPHA = 1000; // bps
    uint256 constant CR_REF = 355_669; // pre-benchFrom median EWMA (1e6-scaled ticks), no look-ahead (ADR-016)
    int24 constant WIDTH = 250; // 10 x tickSpacing (25)
    int24 constant BAND_MARGIN = 235; // 250 − p75 pre-bench 300-block tick excursion (15): trigger edge at the p75 excursion (ADR-016)
    uint64 constant BAND_COOLDOWN = 300; // blocks (~5 min)

    bool internal useCurated;
    // CuratedRangeHook parameters actually used (defaults = ADR-016; Benchmark overrides from JANUS_RUN_JSON)
    uint24 internal crBase = CR_BASE;
    uint24 internal crMin = CR_MIN;
    uint24 internal crMax = CR_MAX;
    uint256 internal crK = CR_K;
    uint256 internal crAlpha = CR_ALPHA;
    uint256 internal crRef = CR_REF;
    bool internal anchoredRun = true; // ADR-015: anchored is the default for benchmark runs

    function _hookArgs(TapeMeta memory m, address[] memory routers) internal view override returns (bytes memory) {
        if (useCurated) return abi.encode(manager, address(this), crBase, crMin, crMax, crK, crAlpha, crRef, routers);
        return abi.encode(manager, m.key.fee, routers);
    }

    /// @notice One TWIN run: fresh world (routers, then hook), strategy entering at benchFrom.
    function _run(bool curated, IStrategy strat, string memory sName, string memory rid) internal returns (Stats memory s) {
        useCurated = curated;
        _resetRunner();
        strategy = strat;
        strategyName = sName;
        runId = rid;
        setBandAtBench = curated;
        noReports = true; // never overwrite the committed FixedFeeHook twin reports; raw export is per runId
        _setUpTwin(TAPE, curated ? "CuratedRangeHook.sol:CuratedRangeHook" : "FixedFeeHook.sol:FixedFeeHook");
        if (benchFrom == 0) benchFrom = _defaultBenchFrom();
        feeBenchFrom = benchFrom;
        anchored = anchoredRun;
        s = _replayAll(Mode.TWIN);
    }

    function _calibrationHash() internal view returns (bytes32) {
        return vm.parseJsonBytes32(
            vm.readFile("reports/calibration/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0/calibration.json"),
            ".rawHash"
        );
    }
}
