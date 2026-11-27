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
- [x] P4-T2 CuratedRangeHook — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract CuratedRangeHookTest` → 7 passed (I-08 fuzz 256 runs: fee = currentFee() and within [min,max]; clamps; EWMA from post-swap tick; non-allowlisted add → WrappedError(…NotAllowed…HookCallFailed); RebalanceSuggested on band exit; curator-only setBand/setAllowed); divergent TWIN on the real tape (MatrixTest curated-*): no halts, 0 reverts, fee charged 2500–4538; labels counterfactual + orderFlowFixed (ADR-012)

## P5 Strategies — Nov 30 (T1 + StaticRange), Dec 1 (BandRebalance)
- [x] P5-T1 IStrategy, runner and Ledger — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract StrategyTest` → `[PASS] test_regression_and_V04_neverDeploying()` (never-deploying strategy: twin rawHash = calibration 0x2191f069…a311; called once per tape block from benchFrom with the post-block state), `[PASS] test_V02_V03_staticRange()` (budget respected, idle never negative, background position liquidity 0 mismatches at 15 checkpoints); ADR-013
- [x] P5-T2 StaticRange and BandRebalance — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract StrategiesTest` → 5 passed (U-08 alignment fuzz incl. negative ticks, width check, margin/cooldown); `[PASS] test_I09_static_vs_band()` (separate ledgers, same budget, static 0 rebalances, band > 0); full suite `63 tests passed, 0 failed`

## Anchored mode and adjustments (ADR-015..017) — Nov 27
- [x] ADR-015 Anchored mode — owner: Claude — done: 2026-11-27 — evidence: `forge test --match-contract AnchorTest` → 6 passed (band-edge landing, inside-band no trade, hand-computed profit); `forge test --match-contract AnchoredTest` → FixedFeeHook no-strategy anchored: 0 arb trades, raw hash = calibration 0x2191f069…a311
- [x] ADR-016 Two-sided CuratedRange fee (EWMA_ref 355,669, k 9,000) and BandRebalance margin 235 from pre-bench stats — owner: Claude — done: 2026-11-27 — evidence: `forge test --match-contract CuratedRangeHookTest` → 8 passed incl. minFee reachable
- [x] ADR-017 Anchored 2×2 matrix deterministic — owner: Claude — done: 2026-11-27 — evidence: `forge test --match-contract MatrixTest` → 4 passed (each cell twice, identical); full suite `76 tests passed, 0 failed`

## P6 Metrics — Dec 1
- [x] P6-T1 Raw export — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `forge test --match-contract MatrixTest -vv` → 4 passed; each of fixed-static, fixed-band, curated-static, curated-band run twice with identical rawExportHash, raw file and summary; reports/raw/0x91891dfd…b0e0/<runId>.jsonl (3,339 records from benchFrom + header) and .summary.json; full suite `67 tests passed, 0 failed` (ADR-014). Metrics aggregation (P6-T2) not started
- [x] P6-T2 Metrics — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm test` → cli/test/metrics.test.ts (U-09: METRICS_SPEC worked example LVR 1.6 / fees 2.0 / hedged 0.4, IL, net PnL; fees per block, time in range, missed fees, idle share, markouts; headline decomposition) pass; full/pre/post-withdrawal segments; every metric labelled (ADR-018)

## P7 CLI and reports — Dec 1
- [x] P7-T1 Benchmark command (Benchmark.t.sol; JanusTest.sol not built — packaging cut by ADR-002) — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: `npm run janus -- benchmark --config janus.config.json` → 4 forge runs, reports/results.json, exit 0 in 16 s
- [x] P7-T2 Tearsheet and HTML — owner: Claude — started: 2026-11-27 — done: 2026-11-27 — evidence: tearsheet validated with Ajv; `npm test` U-10 + schema tests pass; R-01: two full benchmark runs → identical canonical hash 0x91e7102b…9948 (tearsheet.json and results.json byte-identical); `npm run janus -- report` → reports/index.html (inline SVG, light/dark, labels banner), checked in the browser pane

## Final engineering run — Nov 28
- [x] ADR-019 Metrics validation (LVR decomposition + arbitrage accounting identity) — owner: Claude — done: 2026-11-28 — evidence: `forge test --match-contract AnchorTest` → 9 passed (3 identity tests); `npm test` → 59 passed; real tape: 3,224 arbitrage blocks, 0 identity violations, max dust 3 wei; `forge test` → 80 passed

- [x] ADR-020 Bring-your-own-hook (StepFeeHook via config only) — owner: Claude — done: 2026-11-28 — evidence: benchmark twice → canonical hash 0x30d24703…7e63 identical; step-static Δ hedged +0.974 UNI; `forge test` → 82 passed; `npm test` → 62 passed

- [x] Docs match reality (README, DEVELOPER_GUIDE, `calibrate` command added, CLI/doc audit, CI tape verify) — owner: Claude — done: 2026-11-28 — evidence: every `npm run janus --` command in README/DEVELOPER_GUIDE exists (`--help` audit); `tape verify` ok; `calibrate` → 7,478 swaps, FAIL 0, 15/15 checkpoints, calibration.json byte-identical

- [x] E-01 Clean clone (ADR-021) — owner: Claude — done: 2026-11-28 — evidence: /tmp/janus-clean at a040c85, no RPC/.env: forge test 81 passed, npm test 62 passed, calibrate FAIL 0, benchmark canonical hash 0x8fd16ce7…8b80 = main repo; results and raw exports byte-identical

- [x] Demo script (docs/DEMO_SCRIPT.md) — owner: Claude — done: 2026-11-28 — evidence: every live command run from the repo root (tape verify, calibrate, TwinTest -vv, benchmark --skip-forge, sed/head on config and example)

- [x] ADR-022 code-content binding + ADR-023 clone-independent build + fast clone — owner: Claude — done: 2026-11-28 — evidence: docs-only commit keeps the hash, code change changes it; full clone and minimal-submodule clone → same canonical hash 0xc7706c0c…94c8; R-01 byte-identical; option (b) clone ≈61 s vs 980 s for (a)

## Second pool (Base, protocol fees) — branch feature/second-pool
- [x] ADR-024 Multi-chain support — owner: Claude — done: 2026-11-28 — evidence: `npm test` → 72 passed (cli/test/chains.test.ts 6 new); pool 1: calibrate FAIL 0 / raw hash 0x2191f069…a311, TwinTest 7,478 identical, AnchoredTest 0 arb trades, identity 0 violations ×5, R-01 byte-identical; canonical hash 0x2418cb57…7123 (cli code changed, ADR-022)
- [x] Base RPC probe (PublicNode) — owner: Claude — done: 2026-11-28 — evidence: `rpc probe --chain base` → chainId 8453, finalized 63,105,486, StateView confirmed, archive extsload OK at window start 60,515,440, largest pool-filtered getLogs range 50,000 (100,000: "exceed maximum block range: 50000"); reports/rpc-probe-base.json. Earlier public endpoint refused all getLogs (ledger B-4). Window guard: cli/lib/window.ts, `npm test` 77 passed
- [x] Protocol-fee mechanics at the pin — owner: Claude — done: 2026-11-28 — evidence: docs/VERIFICATION_LEDGER.md PF-1..PF-4 (Pool.sol:105-106, ProtocolFees.sol:35-41, Pool.sol:286-307/385-397/439, ProtocolFeeLibrary.sol:17-45, PoolManager.sol:236-248); no path changes protocolFee without ProtocolFeeUpdated
- [x] Discovery on Base — owner: Claude — done: 2026-11-28 — evidence: reports/discovery-base.json: 20,766 Initialize, 1,335 hookless static ERC20 pools, 1,134 with a non-zero protocol fee, 1 qualifying (WETH/VIOR 0.01%, 2,709 swaps, 2,686 under pf)
- [x] Pool 2 validate / ADR-025 / tape / checkpoints — owner: Claude — done: 2026-11-28 — evidence: validation pass (window pre-check, 23 probes); tape 2,712 events, tapeHash 0x8d91e327…61b9, verify ok offline and --rpc; 6 checkpoints (pf 102,425)
- [ ] Pool 2 calibration
- [ ] Pool 2 FixedFeeHook twin
- [x] ADR-026 combined-fee band + protocol share in the identity — owner: Claude — done: 2026-11-28 — evidence: AnchorTest 11 passed (2 new, directional pf); npm test 78 passed; pool 1 raw exports byte-identical to v0.1.0-uhi11, calibration 0x2191f069…a311, twin 7,478, anchored 0 arb trades, identity 0 violations; canonical 0xc182aa3c…2076
- [ ] Pool 2 benchmark (derived parameters)
- [ ] Docs, fast clone check, merge, v0.2.0-uhi11

## P8 Final validation and submission — Dec 2 (Dec 3 buffer + submission only)
- [ ] P8 Final validation (incl. README) — owner: — started: — done: — evidence:
