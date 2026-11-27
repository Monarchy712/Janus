# TASKS

Format (from docs/IMPLEMENTATION_PLAN.md): `- [ ] ID — owner — started — done — evidence (command + output)`

Schedule and cuts per ADR-002; see docs/DECISIONS.md.

## P0 Setup — Nov 27
- [x] P0-T1 Repository and toolchain — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge --version` → `forge Version: 1.9.0` (commit 6056c584); foundry.toml/src/test created by hand (no forge init); `forge build` → `Compiler run successful!`
- [x] P0-T2 Pin dependencies — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `git -C lib/v4-core rev-parse HEAD` → `e50237c43811bd9b526eff40f26772152a42daba`; `grep -rn "struct SwapParams" lib/v4-core/src` → `src/interfaces/IPoolManager.sol:146`; `forge test -vv` → `[PASS] test_smoke_initialize_addLiquidity_swap() (gas: 537083)` / `1 tests passed, 0 failed, 0 skipped`; NOTICE.md; ADR-001
- [ ] P0-T3 TypeScript scaffold — owner: Claude — started: 2026-11-27 — done: — evidence: `npm ci` → `added 112 packages`; `npm run lint` → no errors; `npm test` → `Test Files 1 passed (1)` / `Tests 2 passed (2)`; package-lock.json generated. OPEN: "Done when CI runs both stacks green" — .github/workflows/ci.yml written but not run (not pushed)

## Phase 0 follow-ups (ADR-004) — Nov 27
- [x] ADR-004.1 MIT MockToken replaces solmate MockERC20 — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test` → MockTokenTest `8 passed; 0 failed`, SmokeTest `[PASS] test_smoke_initialize_addLiquidity_swap()`; `9 tests passed, 0 failed, 0 skipped`
- [x] ADR-004.2 LiquidityAmounts own MIT implementation — owner: Claude — done: 2026-11-27 — evidence: `forge test --match-contract LiquidityAmountsTest` → 4 passed (differential fuzz vs the v4-core copy: liquidity-for-amounts incl. revert behaviour, amounts-for-liquidity, single-sided; round trip never exceeds amounts), 256 runs each
- [x] ADR-004.4 Adaptive log fetcher (full range, halve to 1 block, reuse largest good size) — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm test` → cli/test/logs.test.ts 6 tests pass (full-range first, halving to 1 block, known-good reuse, cap, 429 backoff); `Tests 18 passed (18)`
- [x] ADR-004.5 Swap count capped at 30,001 (">30,000") — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm test` → pool-validate.test.ts "reports '>30000' and stops counting at the cap" passes

- [x] ADR-007 Binary-search Initialize + concurrent log fetcher — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm test` → `Test Files 5 passed (5)`, `Tests 30 passed (30)`; `npm run lint` clean

## P1 Pool selection and tape — Nov 27 (T1), Nov 28 (T2/T3)
- [x] P1-T1 Pool validation and RPC probe — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm run janus -- rpc probe` → chainId 130, finalized tag served, largest pool-filtered getLogs range 1000, archive eth_call OK; `npm run janus -- pool validate` → primary and backup rejected on ADR-008 span (49,296,700 / 52,155,693 blocks); `npm run janus -- pool discover --days 30` → 9 hookless static candidates, 1 in window; chosen `0x91891dfd…b0e0` passes all checks, 7,478 swaps, 0 ProtocolFeeUpdated (ADR-005); `npm test` → `Tests 48 passed (48)`
- [x] P1-T2 Tape builder — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm run janus -- tape build --pool 0x91891dfd…b0e0` → 7,499 events (INIT 1, MODIFY 20, SWAP 7,478, DONATE 0, PFEE 0), blocks 63,992,330–65,033,626, 1,041 contiguous windows, 1,104 log calls + 6,354 header calls (all block hashes and timestamps matched), 0 duplicates, 0 timestamp-formula mismatches, tapeHash 0x475c4ef25cce71420ed55ec57353ddc2c00158cdae836551c567b189517d966c, 4 chunks, 7.4 MB (committed); `npm run janus -- tape verify` → ok, errors []; `npm test` → decoding, shuffled sort/dedupe, hash stability (U-01 TS, U-06) pass
- [x] P1-T3 Checkpoints — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm run janus -- checkpoints build --every 500` → 15 checkpoints (every 500 events + final block 65,033,626), StateView reads via Multicall3 at each block (1 call each), up to 10 ticks / 2 words / 2 positions; checkpoints.json + checkpoints/NNN.bin + index.bin; `forge test --match-contract TapeReaderTest` → `[PASS] test_checkpoint_encoding_matchesSolidityStruct()`; `npm test` → checkpoint planning tests pass

## P2 Replay infrastructure — Nov 28
- [x] P2-T1 ReplayRouter — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract ReplayRouterTest` → `[PASS] testFuzz_settlement(uint256) (runs: 256)` (U-05, asserts V-01 after every event), `[PASS] test_modify_swap_donate_settle()`, `[PASS] test_simulate_reverts_with_result_and_commits_nothing()`, `[PASS] test_onlyOwner()`; `4 passed; 0 failed`
- [x] P2-T2 TapeReader — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract TapeReaderTest` → `[PASS] test_chunk_roundtrip_byteExact()` (keccak256(abi.encode(decoded)) == TS-written tape.bin.000), `[PASS] test_chunk_fieldValues()`, `[PASS] test_meta()` (PoolKey from meta.json hashes to poolId), `[PASS] test_rejects_outOfOrder()`; `4 passed; 0 failed`. `npm test` → fixture.test.ts confirms tapes/fixture == make-fixture.ts output
- [x] P2-T3 Hookless TapeReplay with naive exact-input swaps — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: unit tests (`forge test` → `26 tests passed, 0 failed`): I-01 + U-04 on the TS fixture, self-replay I-02 (7/7 swaps, 0 checkpoint field mismatches), determinism. Full tape: `JANUS_TAPE_DIR=tapes/0x91891dfd…b0e0 forge test --match-contract NaiveReplayTest -vv` → `[PASS]` in 2.0 s; events 7,499, swaps 7,478, match 38, FAIL 7,440 (first field: amount0 17, amount1 601, sqrtPriceX96 6,822; no reverts), first FAIL event #43, MODIFY 20/0 fail, V-01 violations 0, checkpoints 15/15 mismatched (sqrtPriceX96 drift ~1e-21 relative; liquidity equal); rawHash 0x57ee408a…3803 identical on two runs. Report: reports/calibration/naive-tapes_0x91891dfd…b0e0.jsonl

## P3 Calibration — Nov 29 (GO/NO-GO end of day)
- [x] P3-T1 Classifier — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: synthetic tests first (`forge test --match-contract SelfReplayTest`): `[PASS] test_classifier_allModes()` (reference swaps EXACT_IN, EXACT_OUT, LIMIT, LIMIT out of range, ZERO_MOVE, EXACT_IN, EXACT_OUT all classified as intended; end checkpoint 0 mismatched fields), `[PASS] test_classifier_limit_notTautological()` (0.1% wrong liquidity: LIMIT trial reaches the recorded price but FAILs on amounts), `[PASS] test_classifier_perturbedEvent_firstDiff()` (amount1), `[PASS] test_classifier_feeState()` (FEE_STATE before simulation); Step 0: ADR-003 #12 closed (VERIFICATION_LEDGER re-verification), summaries uncapped, every checkpoint record written
- [x] P3-T2 Full calibration — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract CalibrateTest -vv` → `[PASS] test_calibrate_hookless_exact()`; 7,478 swaps: EXACT_IN 6,673, EXACT_OUT 805, FAIL 0; checkpoints 15/15 match (I-06); rawHash run1 = run2 = 0x2191f069…a311; ~4.2 s/run; reports/calibration/0x91891dfd…b0e0/calibration.json. GO (ADR-009)
- [ ] ~~P3-T3 Trace validation (optional)~~ — CUT (ADR-002)

## P4 Hooks — Nov 30
- [x] P4-T1 FixedFeeHook — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract DynamicFeeTest` → 6 passed (getInitialLPFee = 0; override 2500|0x400000 → event fee 2500, slot0.lpFee stays 0; no flag → 0; static pool ignores override; with protocol fee → 2700; invalid override reverts) (ADR-010); `forge test --match-contract FixedFeeHookTest` → 5 passed (U-07: deploys only at 0x08C0; 0x0880 and 0x08C1 revert HookAddressNotValid; allowlist gating → WrappedError(…NotAllowed…HookCallFailed)); `forge test --match-contract TwinTest -vv` → `[PASS] test_I07_D02_fixedFeeTwin_reproducesHookless()`: 7,478/7,478 swaps identical, 15/15 checkpoints match, twin rawHash = hookless rawHash 0x2191f069…a311, PoolId 0x014b417a… ≠ 0x91891dfd…, hook 0x4444…08c0 (I-07, D-02); synthetic twins across all classifier modes and with a protocol fee pass; full suite `forge test` → `44 tests passed, 0 failed` (run twice)
- [ ] P4-T2 CuratedRangeHook — owner: — started: — done: — evidence:

## P5 Strategies — Nov 30 (T1 + StaticRange), Dec 1 (BandRebalance)
- [x] P5-T1 IStrategy, runner and Ledger — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract StrategyTest` → `[PASS] test_regression_and_V04_neverDeploying()` (never-deploying strategy: twin rawHash = calibration 0x2191f069…a311; called once per tape block from benchFrom with the post-block state), `[PASS] test_V02_V03_staticRange()` (budget respected, idle never negative, background position liquidity 0 mismatches at 15 checkpoints); ADR-013
- [x] P5-T2 StaticRange and BandRebalance — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract StrategiesTest` → 5 passed (U-08 alignment fuzz incl. negative ticks, width check, margin/cooldown); `[PASS] test_I09_static_vs_band()` (separate ledgers, same budget, static 0 rebalances, band > 0); full suite `63 tests passed, 0 failed`

## P6 Metrics — Dec 1
- [ ] P6-T1 Raw export — owner: — started: — done: — evidence:
- [ ] P6-T2 Metrics — owner: — started: — done: — evidence:

## P7 CLI and reports — Dec 1
- [ ] P7-T1 Benchmark command (incl. JanusTest.sol, Benchmark.t.sol) — owner: — started: — done: — evidence:
- [ ] P7-T2 Tearsheet and HTML — owner: — started: — done: — evidence:

## P8 Final validation and submission — Dec 2 (Dec 3 buffer + submission only)
- [ ] P8 Final validation (incl. README) — owner: — started: — done: — evidence:
