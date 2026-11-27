// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StrategyHarness} from "./StrategyHarness.sol";
import {IStrategy} from "../src/strategies/IStrategy.sol";
import {StaticRange} from "../src/strategies/StaticRange.sol";
import {BandRebalance} from "../src/strategies/BandRebalance.sol";

/// @notice P7-T1: one benchmark run, configured by the CLI through JANUS_RUN_JSON (docs/DEVELOPER_GUIDE.md).
///         `npm run janus -- benchmark` spawns `forge test --match-contract BenchmarkTest` once per run.
///         Without JANUS_RUN_JSON this test does nothing (CI runs `--no-match-contract Benchmark`).
contract BenchmarkTest is StrategyHarness {
    function test_benchmark_run() public {
        string memory j = vm.envOr("JANUS_RUN_JSON", string(""));
        if (bytes(j).length == 0) return;
        string memory id = vm.parseJsonString(j, ".id");
        string memory strat = vm.parseJsonString(j, ".strategy");
        // ADR-020: any hook, from config — artifact, flag bits, constructor args (placeholders filled at deploy)
        string memory artifact = vm.parseJsonString(j, ".hook.artifact");
        uint160 flags = uint160(vm.parseJsonUint(j, ".hook.flags"));
        bytes memory args = vm.parseJsonBytes(j, ".hook.argsHex");
        bool setBand = vm.parseJsonBool(j, ".hook.setBandAtBench");
        anchoredRun = vm.parseJsonBool(j, ".anchored");
        budgetBps = vm.parseJsonUint(j, ".budgetBps");
        benchFrom = uint64(vm.parseJsonUint(j, ".benchFrom")); // 0 = default (event at 50% of the tape)
        if (vm.keyExistsJson(j, ".tape")) benchTape = vm.parseJsonString(j, ".tape"); // ADR-027 (Vm.sol:982)
        int24 w = int24(vm.parseJsonInt(j, ".strategyArgs.width"));
        IStrategy s;
        if (keccak256(bytes(strat)) == keccak256("StaticRange")) {
            s = new StaticRange(w);
        } else if (keccak256(bytes(strat)) == keccak256("BandRebalance")) {
            s = new BandRebalance(
                w, int24(vm.parseJsonInt(j, ".strategyArgs.margin")), uint64(vm.parseJsonUint(j, ".strategyArgs.cooldown"))
            );
        } else {
            revert("unknown strategy");
        }
        Stats memory st_ = _runGeneric(artifact, flags, args, setBand, s, strat, id);
        assertEq(st_.settleViolations, 0, "V-01");
        assertEq(st_.bgPositionLiquidityMismatches, 0, "V-03");

        // binding facts for the tearsheet (no runtime, no machine paths)
        string memory out = string.concat(
            '{"runId":"', id, '","hookAddress":"', vm.toString(hookAddr), '","hookRuntimeCodehash":"',
            vm.toString(hookAddr.codehash), '","strategyRuntimeCodehash":"', vm.toString(address(s).codehash)
        );
        out = string.concat(
            out, '","benchFrom":"', vm.toString(benchFrom), '","budget0":"', vm.toString(budget0), '","budget1":"',
            vm.toString(budget1), '","rawExportHash":"', vm.toString(rawExportHash), '","swaps":"', vm.toString(st_.swaps)
        );
        out = string.concat(
            out, '","arbTrades":"', vm.toString(arbTrades), '","counterfactual":', _counterfactual() ? "true" : "false",
            ',"anchored":', anchored ? "true" : "false", "}"
        );
        vm.writeFile(string.concat("reports/raw/", _tapeName(), "/", id, ".run.json"), out);
    }
}
