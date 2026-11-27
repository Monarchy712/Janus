// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolId} from "v4-core/src/types/PoolId.sol";
import {TapeReplay} from "../src/TapeReplay.sol";

/// @notice P3-T2: full hookless calibration of a tape with the CALIBRATION_SPEC classifier.
///         Pass criteria (no tolerances): 0 FAIL swaps, every other event replays, every checkpoint matches,
///         and two runs give the same raw hash. Writes reports/calibration/<tape>/calibration.json.
///         Run: JANUS_TAPE_DIR=tapes/<poolId> forge test --match-contract CalibrateTest -vv
contract CalibrateTest is TapeReplay {
    string constant DEFAULT_TAPE = "tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0"; // ADR-005

    function setUp() public {
        _setUpWorld(vm.envOr("JANUS_TAPE_DIR", DEFAULT_TAPE));
    }

    function test_calibrate_hookless_exact() public {
        uint256 t0 = vm.unixTime();
        Stats memory s1 = _replayAll(Mode.CALIBRATE);
        string memory doc1 = _calibrationDoc(s1);
        uint256 t1 = vm.unixTime();
        _resetWorld();
        Stats memory s2 = _replayAll(Mode.CALIBRATE);
        string memory doc2 = _calibrationDoc(s2);
        uint256 t2 = vm.unixTime();
        // Step 0 determinism: the hashed document is identical across runs; runtime lives in a separate file
        assertEq(keccak256(bytes(doc1)), keccak256(bytes(doc2)), "calibration.json content differs between runs");
        vm.writeFile(string.concat(outDir, "/calibration.json"), doc2);
        vm.writeFile(
            string.concat(outDir, "/calibration-runtime.json"),
            string.concat('{"runtimeMsRun1":"', vm.toString(t1 - t0), '","runtimeMsRun2":"', vm.toString(t2 - t1), '"}')
        );

        emit log_named_uint("events", s2.events);
        emit log_named_uint("swaps", s2.swaps);
        emit log_named_uint("EXACT_IN", s2.modeCount[M_EXACT_IN]);
        emit log_named_uint("EXACT_OUT", s2.modeCount[M_EXACT_OUT]);
        emit log_named_uint("LIMIT", s2.modeCount[M_LIMIT]);
        emit log_named_uint("ZERO_MOVE", s2.modeCount[M_ZERO_MOVE]);
        emit log_named_uint("FAIL", s2.modeCount[M_FAIL]);
        emit log_named_uint("checkpoints compared", s2.checkpoints);
        emit log_named_uint("checkpoint mismatches", s2.checkpointMismatches);
        emit log_named_bytes32("rawHash run 1", s1.rawHash);
        emit log_named_bytes32("rawHash run 2", s2.rawHash);
        emit log_named_uint("run 1 ms", t1 - t0);
        emit log_named_uint("run 2 ms", t2 - t1);

        assertEq(s2.fail, 0, "FAIL swaps");
        assertEq(s2.modifyFail + s2.donateFail + s2.pfeeFail + s2.initFail, 0, "non-swap events replay");
        assertEq(s2.checkpointMismatches, 0, "checkpoint mismatch");
        assertEq(s2.checkpoints, cpBlocks.length, "every checkpoint compared");
        assertEq(s2.settleViolations, 0, "V-01");
        assertEq(s1.rawHash, s2.rawHash, "deterministic");
    }

    /// ADR-003 #21. Only run-independent content: no wall-clock time, no machine paths (tape name, not tape dir).
    function _calibrationDoc(Stats memory s) internal view returns (string memory j) {
        j = string.concat(
            '{"schema":"janus.calibration/0.2","tape":"', _tapeName(), '","poolId":"', vm.toString(PoolId.unwrap(poolId)),
            '","events":"', vm.toString(s.events), '","swaps":"', vm.toString(s.swaps), '","modeHistogram":{'
        );
        for (uint8 i; i < 5; ++i) {
            j = string.concat(j, i == 0 ? "" : ",", '"', MODE_NAMES[i], '":"', vm.toString(s.modeCount[i]), '"');
        }
        j = string.concat(j, '},"failReasons":{');
        for (uint8 i = 1; i < 6; ++i) {
            j = string.concat(j, i == 1 ? "" : ",", '"', REASON_NAMES[i], '":"', vm.toString(s.failReasonCount[i]), '"');
        }
        j = string.concat(j, '},"fails":[');
        for (uint256 i; i < failRecs.length; ++i) {
            FailRec memory f = failRecs[i];
            j = string.concat(
                j, i == 0 ? "" : ",", '{"index":"', vm.toString(f.index), '","block":"', vm.toString(f.blockNumber),
                '","reason":"', REASON_NAMES[f.reason], '","firstDiff":"', CODE_NAMES[f.firstDiff], '"}'
            );
        }
        j = string.concat(j, '],"halted":', s.halted ? "true" : "false", ',"nonSwapFailures":"');
        j = string.concat(j, vm.toString(s.modifyFail + s.donateFail + s.pfeeFail + s.initFail), '","checkpoints":[');
        for (uint256 i; i < cpRecs.length; ++i) {
            CpRec memory c = cpRecs[i];
            uint256 bad = c.globals + c.ticks + c.words + c.positions;
            j = string.concat(
                j, i == 0 ? "" : ",", '{"block":"', vm.toString(c.blockNumber), '","match":', bad == 0 ? "true" : "false",
                ',"mismatchedFields":"', vm.toString(bad), '"}'
            );
        }
        j = string.concat(
            j, '],"checkpointsInTape":"', vm.toString(cpBlocks.length), '","checkpointsCompared":"', vm.toString(s.checkpoints),
            '","checkpointMismatches":"', vm.toString(s.checkpointMismatches), '","settleViolations":"', vm.toString(s.settleViolations)
        );
        j = string.concat(j, '","rawHash":"', vm.toString(s.rawHash), '","runsCompared":"2"}');
    }
}
