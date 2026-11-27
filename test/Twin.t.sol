// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolId} from "v4-core/src/types/PoolId.sol";
import {TapeReplay} from "../src/TapeReplay.sol";

/// @notice P4-T1 I-07 / D-02 on the real tape: the FixedFeeHook twin (dynamic-fee key, hook at 0x08C0, fee = the
///         historical static fee) replayed with the calibrated swap modes must reproduce the hookless calibration
///         exactly. Self-contained (suites run in parallel): it first calibrates in-process without writing files,
///         then replays the twin with parameters read from reports/calibration/<tape>/swaps.jsonl (ADR-003 #20).
///         Run: JANUS_TAPE_DIR=tapes/<poolId> forge test --match-contract TwinTest -vv
contract TwinTest is TapeReplay {
    string constant DEFAULT_TAPE = "tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0"; // ADR-005

    bytes32 calHash;
    uint256 calSwaps;
    uint256 calGas;

    function setUp() public {
        string memory dir = vm.envOr("JANUS_TAPE_DIR", DEFAULT_TAPE);
        // reference: hookless calibration, in-process, no report files
        noReports = true;
        _setUpWorld(dir);
        uint256 g = gasleft();
        Stats memory c = _replayAll(Mode.CALIBRATE);
        calGas = g - gasleft();
        require(c.fail == 0 && c.checkpointMismatches == 0, "hookless calibration must pass first");
        calHash = c.rawHash;
        calSwaps = c.swaps;
        noReports = false;
        _setUpTwin(dir, "FixedFeeHook.sol:FixedFeeHook");
    }

    function test_I07_D02_fixedFeeTwin_reproducesHookless() public {
        uint256 g0 = gasleft();
        Stats memory s = _replayAll(Mode.TWIN);
        uint256 gasUsed = g0 - gasleft();

        emit log_named_uint("events", s.events);
        emit log_named_uint("swaps", s.swaps);
        emit log_named_uint("swaps identical to history", s.swapMatch);
        emit log_named_uint("swap mismatches", s.fail);
        emit log_named_uint("checkpoints compared", s.checkpoints);
        emit log_named_uint("checkpoint mismatches", s.checkpointMismatches);
        emit log_named_bytes32("twin rawHash", s.rawHash);
        emit log_named_bytes32("hookless calibration rawHash", calHash);
        emit log_named_bytes32("historical PoolId", histPoolId);
        emit log_named_bytes32("twin PoolId", PoolId.unwrap(poolId));
        emit log_named_address("hook", hookAddr);
        emit log_named_uint("hookless replay gas (local EVM, incl. classifier simulations)", calGas);
        emit log_named_uint("twin replay gas (local EVM)", gasUsed);

        assertEq(s.swaps, calSwaps);
        assertEq(s.swapMatch, s.swaps, "I-07: every Swap identical (amounts, sqrtPriceX96, liquidity, tick, fee)");
        assertEq(s.fail, 0);
        assertEq(s.modifyFail + s.donateFail + s.pfeeFail + s.initFail, 0);
        assertEq(s.checkpoints, cpBlocks.length);
        assertEq(s.checkpointMismatches, 0, "I-07: fee growth, ticks, bitmap, position fees identical");
        assertEq(s.settleViolations, 0, "V-01");
        assertEq(s.rawHash, calHash, "D-02: per-event state identical to the hookless calibration");
        assertTrue(PoolId.unwrap(poolId) != histPoolId, "D-02: PoolId differs");
        assertEq(address(key.hooks), hookAddr, "D-02: hook address differs");
        assertGt(hookAddr.code.length, 0);
    }
}
