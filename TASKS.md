# TASKS

Format (from docs/IMPLEMENTATION_PLAN.md): `- [ ] ID — owner — started — done — evidence (command + output)`

Schedule and cuts per ADR-002; see docs/DECISIONS.md.

## P0 Setup — Nov 27
- [x] P0-T1 Repository and toolchain — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge --version` → `forge Version: 1.9.0` (commit 6056c584); foundry.toml/src/test created by hand (no forge init); `forge build` → `Compiler run successful!`
- [x] P0-T2 Pin dependencies — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `git -C lib/v4-core rev-parse HEAD` → `e50237c43811bd9b526eff40f26772152a42daba`; `grep -rn "struct SwapParams" lib/v4-core/src` → `src/interfaces/IPoolManager.sol:146`; `forge test -vv` → `[PASS] test_smoke_initialize_addLiquidity_swap() (gas: 537083)` / `1 tests passed, 0 failed, 0 skipped`; NOTICE.md; ADR-001
- [ ] P0-T3 TypeScript scaffold — owner: Claude — started: 2026-11-27 — done: — evidence: `npm ci` → `added 112 packages`; `npm run lint` → no errors; `npm test` → `Test Files 1 passed (1)` / `Tests 2 passed (2)`; package-lock.json generated. OPEN: "Done when CI runs both stacks green" — .github/workflows/ci.yml written but not run (not pushed)

## Phase 0 follow-ups (ADR-004) — Nov 27
- [x] ADR-004.1 MIT MockToken replaces solmate MockERC20 — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test` → MockTokenTest `8 passed; 0 failed`, SmokeTest `[PASS] test_smoke_initialize_addLiquidity_swap()`; `9 tests passed, 0 failed, 0 skipped`
- [ ] ADR-004.2 LiquidityAmounts own MIT implementation — deferred to P5
- [ ] ADR-004.4 Adaptive log fetcher (full range, halve to 1 block, reuse largest good size) — owner: Claude — in P1-T1
- [ ] ADR-004.5 Swap count capped at 30,001 (">30,000") — owner: Claude — in P1-T1

## P1 Pool selection and tape — Nov 27 (T1), Nov 28 (T2/T3)
- [ ] P1-T1 Pool validation and RPC probe — owner: — started: — done: — evidence:
- [ ] P1-T2 Tape builder — owner: — started: — done: — evidence:
- [ ] P1-T3 Checkpoints — owner: — started: — done: — evidence:

## P2 Replay infrastructure — Nov 28
- [ ] P2-T1 ReplayRouter — owner: — started: — done: — evidence:
- [ ] P2-T2 TapeReader — owner: — started: — done: — evidence:
- [ ] P2-T3 Hookless TapeReplay with naive exact-input swaps — owner: — started: — done: — evidence:

## P3 Calibration — Nov 29 (GO/NO-GO end of day)
- [ ] P3-T1 Classifier — owner: — started: — done: — evidence:
- [ ] P3-T2 Full calibration — owner: — started: — done: — evidence:
- [ ] ~~P3-T3 Trace validation (optional)~~ — CUT (ADR-002)

## P4 Hooks — Nov 30
- [ ] P4-T1 FixedFeeHook — owner: — started: — done: — evidence:
- [ ] P4-T2 CuratedRangeHook — owner: — started: — done: — evidence:

## P5 Strategies — Nov 30 (T1 + StaticRange), Dec 1 (BandRebalance)
- [ ] P5-T1 IStrategy, runner and Ledger — owner: — started: — done: — evidence:
- [ ] P5-T2 StaticRange and BandRebalance — owner: — started: — done: — evidence:

## P6 Metrics — Dec 1
- [ ] P6-T1 Raw export — owner: — started: — done: — evidence:
- [ ] P6-T2 Metrics — owner: — started: — done: — evidence:

## P7 CLI and reports — Dec 1
- [ ] P7-T1 Benchmark command (incl. JanusTest.sol, Benchmark.t.sol) — owner: — started: — done: — evidence:
- [ ] P7-T2 Tearsheet and HTML — owner: — started: — done: — evidence:

## P8 Final validation and submission — Dec 2 (Dec 3 buffer + submission only)
- [ ] P8 Final validation (incl. README) — owner: — started: — done: — evidence:
