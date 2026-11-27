// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StrategyHarness} from "./StrategyHarness.sol";
import {IStrategy} from "../src/strategies/IStrategy.sol";
import {StaticRange} from "../src/strategies/StaticRange.sol";
import {BandRebalance} from "../src/strategies/BandRebalance.sol";
import {TapeEvent, TapeKind} from "../src/types/TapeEvent.sol";

/// @notice Never deploys; records what it is shown (V-04 and the no-op regression).
contract Recorder is IStrategy {
    uint64[] public bns;
    uint160[] public prices;

    function initialize(BlockContext calldata c) external returns (Action memory a) {
        bns.push(c.blockNumber);
        prices.push(c.sqrtPriceX96);
        a.exit = true;
    }

    function onBlock(BlockContext calldata c) external returns (bool, Action memory a) {
        bns.push(c.blockNumber);
        prices.push(c.sqrtPriceX96);
        return (false, a);
    }

    function n() external view returns (uint256) {
        return bns.length;
    }
}

/// @notice Phase 5 tests on the real tape with the FixedFeeHook twin (P5-T1, P5-T2).
contract StrategyTest is StrategyHarness {
    /// Regression: a strategy that never deploys leaves the twin identical to the no-strategy run (= calibration).
    /// V-04: it is called once per tape block from benchFrom, after that block's events.
    function test_regression_and_V04_neverDeploying() public {
        Recorder r = new Recorder();
        Stats memory s = _run(false, r, "Recorder", "");
        assertEq(s.swapMatch, s.swaps, "twin still identical to history");
        assertEq(s.checkpointMismatches, 0);
        assertEq(s.rawHash, _calibrationHash(), "identical to the hookless calibration (no-strategy run)");
        assertEq(strategyDeploys, 0);
        assertFalse(_counterfactual());

        // V-04: expected = every tape block >= benchFrom, with the sqrtPrice after the block's last swap
        uint256 k;
        uint64 lastBn;
        uint160 lastP;
        bool haveP;
        for (uint256 ci; ci < chunkCount; ++ci) {
            TapeEvent[] memory evs = _eventsChunk(ci);
            for (uint256 j; j < evs.length; ++j) {
                TapeEvent memory e = evs[j];
                if (e.blockNumber != lastBn && lastBn >= benchFrom && lastBn != 0) {
                    assertEq(r.bns(k), lastBn, "called for each block, in order");
                    if (haveP) assertEq(r.prices(k), lastP, "sees the state after the block's last swap");
                    k++;
                }
                if (e.blockNumber != lastBn) haveP = false;
                lastBn = e.blockNumber;
                if (e.kind == TapeKind.SWAP) (lastP, haveP) = (e.sqrtPriceX96, true);
            }
        }
        assertEq(r.bns(k), lastBn, "last block");
        assertEq(r.n(), k + 1, "exactly one call per block from benchFrom");
        assertGe(r.bns(0), benchFrom);
    }

    /// V-02 budget respected / idle never negative; V-03 background liquidity untouched by the strategy.
    function test_V02_V03_staticRange() public {
        Stats memory s = _run(false, new StaticRange(WIDTH), "StaticRange", "");
        assertGt(strategyDeploys, 0, "deployed");
        assertTrue(_counterfactual());
        ActorLedger memory L = ledger[STRATEGY];
        assertEq(L.deposited0, budget0);
        assertEq(L.deposited1, budget1);
        assertGt(budget0 + budget1, 0);
        // V-02: every deposit was checked against idle (BudgetViolation would have reverted the run)
        assertLe(idle0, budget0 + L.fees0 + L.withdrawn0);
        assertLe(idle1, budget1 + L.fees1 + L.withdrawn1);
        // V-03: every background position's liquidity equals the on-chain checkpoint
        assertEq(s.bgPositionLiquidityMismatches, 0, "V-03");
        assertEq(s.checkpoints, cpBlocks.length);
        assertEq(L.rebalances, 0, "static never rebalances");
        assertEq(s.modifyFail, 0, "background modifies unaffected");
    }

    /// I-09: StaticRange and BandRebalance runs keep separate ledgers; rebalance counts differ as designed.
    function test_I09_static_vs_band() public {
        _run(false, new StaticRange(WIDTH), "StaticRange", "");
        ActorLedger memory a = ledger[STRATEGY];
        (uint256 b0, uint256 b1) = (budget0, budget1);
        uint256 inRangeA = blocksInRange;
        _run(false, new BandRebalance(WIDTH, BAND_MARGIN, BAND_COOLDOWN), "BandRebalance", "");
        ActorLedger memory b = ledger[STRATEGY];
        assertEq(budget0, b0, "same entry state, same budget");
        assertEq(budget1, b1);
        assertEq(a.rebalances, 0);
        assertGt(b.rebalances, 0, "band rebalances");
        assertTrue(a.fees0 != b.fees0 || a.fees1 != b.fees1 || inRangeA != blocksInRange, "independent ledgers");
        assertEq(ledger[BACKGROUND].reverts, 0);
    }
}
