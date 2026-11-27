**Janus:** "Test your Uniswap v4 hook against real market history before deploying it."

**Problem.** No reusable, Foundry-native workflow does all three of these:
1. Reconstruct a real v4 pool from chain history.
2. Prove the reconstruction is exact.
3. Benchmark hooks and LP strategies on that history with reproducible reports.

Existing projects each cover a piece:
- Arena uses simulated price feeds.
- hook-rehearsal replays a hook's own transactions on a fork.
- Hindsight is a hook-specific backtest written in Python.

**Users:** hook developers, active-liquidity/strategy developers, vault curators, protocol teams.

**MVP scope:**
1. CLI commands: `pool validate`, `tape build`, `tape verify`, `checkpoints build`, `calibrate`, `benchmark`, `report`.
2. Hookless calibration with zero FAIL swaps and matching checkpoints.
3. A FixedFeeHook twin whose results are identical to the hookless run.
4. CuratedRangeHook run with both StaticRange and BandRebalance.
5. A JSON tearsheet (v0.1) and static HTML report, bound to code, tape and config hashes.

**Non-goals:** SaaS, databases, arbitrary hooks, hookData, return-delta hooks, async hooks, sending any transactions, fork replay, intra-block strategies.

**Success criteria:**
- A clean clone reproduces the demo tearsheet hash.
- Calibration shows zero FAILs.
- A third-party developer can add a Janus test in about 30 lines.
