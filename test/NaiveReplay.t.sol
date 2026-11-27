// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TapeReplay} from "../src/TapeReplay.sol";

/// @notice P2-T3: naive hookless replay of a whole tape. FAILs are expected in Phase 2 and are reported
///         (reports/calibration/<tape>/naive-fails.jsonl, last line = SUMMARY; naive-checkpoints.jsonl), not asserted away.
///         Run: JANUS_TAPE_DIR=tapes/<poolId> forge test --match-contract NaiveReplayTest -vv
contract NaiveReplayTest is TapeReplay {
    function setUp() public {
        _setUpWorld(vm.envOr("JANUS_TAPE_DIR", string("tapes/fixture")));
        naive = true;
    }

    function test_naive_replay_report() public {
        Stats memory s = _replayAll(Mode.CALIBRATE);
        emit log_named_uint("events", s.events);
        emit log_named_uint("swaps", s.swaps);
        emit log_named_uint("swapMatch", s.swapMatch);
        emit log_named_uint("swapFail", s.fail);
        string[10] memory names = CODE_NAMES;
        for (uint8 i = 1; i < N_CODES; ++i) emit log_named_uint(string.concat("  fail first=", names[i]), s.swapByCode[i]);
        emit log_named_uint("firstFailEventIndex(1-based)", s.firstFailIndex);
        emit log_named_uint("modify", s.modify);
        emit log_named_uint("modifyFail", s.modifyFail);
        emit log_named_uint("donate", s.donate);
        emit log_named_uint("donateFail", s.donateFail);
        emit log_named_uint("pfee", s.pfee);
        emit log_named_uint("checkpoints", s.checkpoints);
        emit log_named_uint("checkpointMismatches", s.checkpointMismatches);
        emit log_named_bytes32("rawHash", s.rawHash);
        assertEq(s.initFail, 0, "I-01: Initialize reproduces PoolId and tick");
        assertEq(s.settleViolations, 0, "V-01");
    }
}
