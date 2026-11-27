// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StrategyRunner} from "../src/StrategyRunner.sol";
import {IStrategy} from "../src/strategies/IStrategy.sol";

/// @notice Shared harness for strategy and matrix runs on the ADR-005 tape.
abstract contract StrategyHarness is StrategyRunner {
    string constant TAPE = "tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0";
    string internal benchTape; // ADR-027: tape for _runGeneric (set by BenchmarkTest from JANUS_RUN_JSON); empty = TAPE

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

    // ADR-020 generic configured hooks: artifact, flag bits and ABI-encoded constructor args with placeholders
    bool internal genericHook;
    uint160 internal cfgFlags;
    bytes internal cfgArgs;

    function _hookFlags() internal view override returns (uint160) {
        return genericHook ? cfgFlags : 0x08C0;
    }

    function _hookArgs(TapeMeta memory m, address[] memory routers) internal view override returns (bytes memory) {
        if (genericHook) return _fillPlaceholders(cfgArgs, routers);
        if (useCurated) return abi.encode(manager, address(this), crBase, crMin, crMax, crK, crAlpha, crRef, routers);
        return abi.encode(manager, m.key.fee, routers);
    }

    /// @notice Placeholder addresses used by the CLI when it ABI-encodes constructor args from janus.config.json:
    ///         address(uint160(uint256(keccak256("janus.placeholder.<name>")))). Replaced word by word with the real
    ///         addresses once the world's routers exist (ADR-003 #22).
    function _placeholder(string memory name) internal pure returns (uint256) {
        return uint256(uint160(uint256(keccak256(bytes(string.concat("janus.placeholder.", name))))));
    }

    function _fillPlaceholders(bytes memory a, address[] memory routers) internal view returns (bytes memory out) {
        out = a;
        uint256 pm = _placeholder("manager");
        uint256 cu = _placeholder("curator");
        uint256 bgp = _placeholder("backgroundRouter");
        uint256 stp = _placeholder("strategyRouter");
        for (uint256 off = 0; off + 32 <= out.length; off += 32) {
            uint256 w;
            assembly ("memory-safe") {
                w := mload(add(add(out, 32), off))
            }
            uint256 r = w;
            if (w == pm) r = uint256(uint160(address(manager)));
            else if (w == cu) r = uint256(uint160(address(this)));
            else if (w == bgp) r = uint256(uint160(routers[0]));
            else if (w == stp) r = uint256(uint160(routers[1]));
            if (r != w) {
                assembly ("memory-safe") {
                    mstore(add(add(out, 32), off), r)
                }
            }
        }
    }

    /// @notice One TWIN run of any configured hook (ADR-020).
    function _runGeneric(
        string memory artifact,
        uint160 flags,
        bytes memory argsTemplate,
        bool setBand,
        IStrategy strat,
        string memory sName,
        string memory rid
    ) internal returns (Stats memory s) {
        genericHook = true;
        cfgFlags = flags;
        cfgArgs = argsTemplate;
        _resetRunner();
        strategy = strat;
        strategyName = sName;
        runId = rid;
        setBandAtBench = setBand;
        noReports = true;
        _setUpTwin(bytes(benchTape).length == 0 ? TAPE : benchTape, artifact); // ADR-027: any tape via the CLI
        if (benchFrom == 0) benchFrom = _defaultBenchFrom();
        feeBenchFrom = benchFrom;
        anchored = anchoredRun;
        s = _replayAll(Mode.TWIN);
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
