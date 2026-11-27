// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StrategyHarness} from "./StrategyHarness.sol";
import {IStrategy} from "../src/strategies/IStrategy.sol";

/// @notice ADR-015 regression on the real tape: the FixedFeeHook twin with no strategy never deviates from history,
///         so anchored mode must make zero arbitrage trades and reproduce the calibration hash exactly.
contract AnchoredTest is StrategyHarness {
    function test_regression_fixedFee_noStrategy_anchored() public {
        anchoredRun = true;
        Stats memory s = _run(false, IStrategy(address(0)), "none", "");
        assertEq(arbTrades, 0, "no arbitrage when the twin equals history");
        assertEq(s.swapMatch, s.swaps);
        assertEq(s.checkpointMismatches, 0);
        assertEq(s.rawHash, _calibrationHash(), "identical to the hookless calibration");
    }

    function test_regression_fixedFee_noStrategy_notAnchored() public {
        anchoredRun = false;
        Stats memory s = _run(false, IStrategy(address(0)), "none", "");
        assertEq(s.rawHash, _calibrationHash());
    }
}
