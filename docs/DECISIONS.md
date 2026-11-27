# DECISIONS

Format (from docs/IMPLEMENTATION_PLAN.md): `## ADR-NNN Title — Date — Status — Context — Decision — Evidence (file@commit) — Consequences`

## ADR-000 Project renamed from HookTape to Janus
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** The blueprint (docs/research/JANUS_BLUEPRINT.md) was written under the name "HookTape". The project is now called "Janus".
- **Decision:** Project renamed from HookTape to Janus; mapping as above. The mapping applied to every document split from the blueprint:
  - HookTape → Janus
  - hooktape → janus (CLI name, package name, repo name, config file name, remapping)
  - hooktape.tape/0.1 → janus.tape/0.1
  - hooktape.tearsheet/0.1 → janus.tearsheet/0.1
  - HOOKTAPE_TAPE_DIR → JANUS_TAPE_DIR
  - HOOKTAPE_RUN_JSON → JANUS_RUN_JSON
  - HookTapeTest → JanusTest
  - HT.BG.v1 → JANUS.BG.v1
  - HT.ST.v1 → JANUS.ST.v1

  "tape" is kept as a technical term (tape.jsonl, TapeReader, TapeReplay, "tape build").
- **Evidence (file@commit):** docs/research/JANUS_BLUEPRINT.md (unchanged, still uses the old name); docs committed at `8b177a1`.
- **Consequences:** docs/research/ keeps the old name and is excluded from the rename check. The background and strategy salt namespaces (`bytes32("JANUS.BG.v1")`, `bytes32("JANUS.ST.v1")`) produce different `nsSalt` values from the blueprint's originals; nothing has been computed with the old values.

## ADR-001 Toolchain versions and dependency pins
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** P0-T1/P0-T2/P0-T3. The pinned versions came from research (Finding 23), not from the local environment, so each was checked upstream before installing. ADR-003 #32: one ADR for toolchain and pins.
- **Decision:**
  - Foundry `v1.9.0` (forge commit `6056c5845d34205a83cf7108042adb137325c9df`, build 2026-11-02), installed with `foundryup --install v1.9.0`. The machine previously had forge 1.7.1; it remains under `~/.foundry/versions/` (`foundryup --use v1.7.1` reverts). CI pins `foundry-rs/foundry-toolchain@v1` with `version: v1.9.0`.
  - Solidity `0.8.26`, `evm_version = "cancun"`, `via_ir = false`, optimizer 200 runs (blueprint foundry.toml spec, fs_permissions per ADR-003 #34). v4-core builds with these settings.
  - `Uniswap/v4-core` tag `v4.0.0` = `e50237c43811bd9b526eff40f26772152a42daba` (Finding 1's commit is now confirmed). Vendored solmate `4b47a19038b798b4a33d9749d25e570443520647`.
  - `foundry-rs/forge-std` tag `v1.14.0` = `1801b0541f4fda118a10798fd3486bb7051c5dd6`.
  - npm (exact, lockfile `package-lock.json`): viem `2.57.20`, commander `15.1.0`, ajv `8.20.0`, typescript `5.9.3`, tsx `4.23.15`, vitest `5.1.2`, @types/node `22.20.7`.
  - Node: `engines` is `>=22.12.0` (commander 15.1.0 and vitest 5.1.2 declare `>=22.12.0`). CI uses Node 22; local development used Node v24.10.0, npm 11.6.1.
- **Evidence (file@commit):** `git -C lib/v4-core rev-parse HEAD` → `e50237c43811bd9b526eff40f26772152a42daba`; `grep -rn "struct SwapParams" lib/v4-core/src` → `lib/v4-core/src/interfaces/IPoolManager.sol:146` (and `src/libraries/Pool.sol:269`); `foundry.lock`; `forge --version` → `1.9.0`. Not yet committed (base `8b177a1`).
- **Consequences:**
  - `forge install` staged the submodules at their default-branch commits while checking out the tags; they were re-staged with `git add lib/v4-core lib/forge-std` so the index records the pinned commits.
  - Facts found at the pin that update the docs: the BUSL Change License is "MIT License" (`lib/v4-core/licenses/BUSL_LICENSE`, resolving Finding 22's conflict for this version); 8 files in `lib/v4-core/src` are BUSL-1.1, not the 3 TECH_STACK lists (see NOTICE.md); `ProtocolFeeUpdated(PoolId indexed id, uint24 protocolFee)` at `lib/v4-core/src/interfaces/IProtocolFees.sol:23` (first half of ADR-003 #12).
  - Licence facts for later phases: solmate `MockERC20.sol` is AGPL-3.0-only; `lib/v4-core/test/utils/LiquidityAmounts.sol` is UNLICENSED (STRATEGY_SPEC assumed an MIT copy).

## ADR-002 Rescope to 6 days
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** Today is Nov 27. The final deadline is Dec 3, 11:59pm PST. The original schedule (P0 on Nov 17, go/no-go on Nov 23) no longer fits. This ADR overrides the docs where they disagree.
- **Decision:**
  - New schedule:
    - Nov 27: Phase 0, then P1-T1 (pool validation)
    - Nov 28: P1-T2/T3 (tape + a few checkpoints), P2 (router, reader, naive replay)
    - Nov 29: P3 calibration. GO/NO-GO at end of Nov 29.
    - Nov 30: P4 (FixedFeeHook, CuratedRangeHook) + StaticRange
    - Dec 1: BandRebalance, metrics, JSON tearsheet, simple HTML
    - Dec 2: README, demo video, clean-clone run
    - Dec 3: buffer and submission only
  - Cut from the MVP: anchored mode, trace validation (T-01), external reference-price CSV, the 10k-swap performance test, the invariant test suite (keep V-01 and V-02 as plain assertions), the Arena fallback (MVP C), packaging as a forge-installable library, HTML polish.
  - Reference price: use the recorded historical pool price path from the tape. Label LVR-type metrics REANCHORING ("LVR proxy vs historical pool price", not true LVR). Markout horizons are in blocks, against the same reference.
  - Fallback if calibration fails on Nov 29: do not switch frameworks. Ship the real-pool calibration report showing exactly which swaps fail and why, and run the benchmark on the calibrated prefix of the tape (all events before the first FAIL), clearly labelled.
  - Pool selection: the full history from Initialize must be replayable. Prefer a pool whose total swap count since Initialize is between 2,000 and 30,000.
    - Primary: `0xbd0f3a7cf4cf5f48ebe850474c8c0012fa5fe893ab811a8b8743a52b83aa8939`
    - Backup: `0x77ea9d2be50eb3e82b62db928a1bcc573064dd2a14f5026847e755518c8659c9`
    - NOT a candidate (different pool, same pair): `0x53b06f1bb8b622cc4b7dbd9bc9f4a34788034bc48702cd2af4135b48444d5b24`
    - If both candidates exceed the range, add a discovery mode to pool validation: scan recent Initialize events (hooks == 0, ERC20/ERC20, static fee), count swaps per pool, and propose candidates. Never choose a pool without showing its validation output to the user.
- **Evidence (file@commit):** user decision, 2026-11-27; docs at `8b177a1`.
- **Consequences:** docs/IMPLEMENTATION_PLAN.md and TASKS.md are updated to match. Where any other doc disagrees with this ADR, this ADR wins.

## ADR-003 Spec clarifications
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** The contradiction list produced after the blueprint split (numbers below refer to it). This ADR overrides the docs where they disagree.
- **Decision:**
  - #7: The nine code-spec sections stay in docs/research/JANUS_BLUEPRINT.md as reference specs. Read them there when implementing, applying the rename mapping (ADR-000). Do not copy them into docs/.
  - #10: INIT and PFEE tape lines use sender = zero address.
  - #11: Solidity reads the PoolKey from meta.json (small file, vm.parseJson). tape.bin holds events only.
  - #12: Before filtering ProtocolFeeUpdated by args {id}, grep its declaration in lib/v4-core (v4.0.0) and confirm id is indexed. Re-verify Findings 10, 12 and 13 against lib/ at v4.0.0, not main.
  - #13: Skip the main-vs-v4.0.0 diff unless calibration fails. If needed, clone main into /tmp, never into lib/.
  - #14: "One unlock per event" applies to MODIFY, SWAP and DONATE only.
  - #15: One shared log fetcher with adaptive range halving for both validation and tape build. Default step 2,000 blocks.
  - #16: "tape verify" is offline (hash, ordering, counts). RPC re-checks only with an explicit --rpc flag.
  - #17: Reject fee == 0x800000 and fee > 1,000,000.
  - #18: The fee field is checked at the commit step, from the recorded Swap log. Before simulating, check that slot0 lpFee/protocolFee are consistent with the recorded fee; a mismatch is FAIL(FEE_STATE).
  - #19: Run EXACT_OUT only if EXACT_IN fails. Drop AMBIGUOUS_IN_OUT.
  - #20: Calibration writes reports/calibration/swaps.jsonl (per swap: index, mode, amountSpecified, sqrtPriceLimitX96). TWIN mode reads it.
  - #21: Add _resetWorld and _writeCalibrationReport to TapeReplay.
  - #22: The harness deploys the routers first, then passes their addresses into the hook constructor args.
  - #23: One hook per world. Each benchmark run is its own test.
  - #24: One strategy per run. Ledger actors are BACKGROUND, STRATEGY and HOOK. I-09 compares two runs.
  - #25: The twin always replays from Initialize. The strategy enters, and metrics start, at benchFrom (default: the block at 50% of the tape).
  - #26: Strategies revert if the range width is not a multiple of tickSpacing. Default width = 10 × tickSpacing.
  - #27: Each candidate run's baseline is the FixedFeeHook run with the same strategy.
  - #28: Superseded by ADR-002 (block-based markouts against the historical pool price).
  - #30: If build-info is not reproducible across clones, bind solc version + optimizer settings + runtime codehash instead, and note it in the tearsheet.
  - #31: Do not run forge init. Create foundry.toml, src/ and test/ by hand.
  - #32: ADR-001 covers toolchain versions and dependency pins together.
  - #33: NOTICE.md quotes the BUSL "Parameters" block verbatim and links the full licence file. List per-file SPDX headers from grep, not from TECH_STACK.
  - #34: fs_permissions: read ./tapes, read ./out, read-write ./reports. Drop ./data.
  - #35: Implement everything in cli/. No scripts/ directory.
  - #36: Use "npm run janus -- <command>" in all docs and instructions.
  - #4, #5, #6: Anchored mode and the Arena fallback are cut. JanusTest.sol and Benchmark.t.sol belong to P7-T1. README belongs to P8.
- **Evidence (file@commit):** user decision, 2026-11-27; docs at `8b177a1`.
- **Consequences:** Docs not edited in this change (REPOSITORY_STRUCTURE's scripts/ entry, TAPE_FORMAT, CALIBRATION_SPEC, REPLAY_SPEC, STRATEGY_SPEC, METRICS_SPEC, HOOK_SPEC, the blueprint's foundry.toml spec) are superseded by this ADR where they disagree.

## ADR-004 Phase 0 follow-ups
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** Licence and tooling facts found in Phase 0 (ADR-001 Consequences), and the cost of scanning Unichain history for logs.
- **Decision:**
  1. Mock tokens: stop using solmate MockERC20 (AGPL-3.0-only). `src/mocks/MockToken.sol` (MIT): constructor(name, symbol, decimals), standard ERC20, public `mint(address, uint256)`. Unit-tested; the smoke test uses it.
  2. LiquidityAmounts: deferred to P5 (own MIT implementation, differential-tested against the v4-core copy, which is UNLICENSED).
  3. Compiler: keep `via_ir = false` and `optimizer_runs = 200`. Gas metrics are labelled "local EVM, relative to baseline". Switch to via_ir only on stack-too-deep, with a new ADR.
  4. Log fetching: the shared fetcher starts at the full requested range and halves on any range/result-size error, down to 1 block. It logs successful range sizes and reuses the largest known-good size. (Supersedes the fixed 2,000-block default in ADR-003 #15.)
  5. Swap counting during validation stops at 30,001 and reports ">30,000".
- **Evidence (file@commit):** `forge test` → `9 tests passed, 0 failed, 0 skipped` (MockTokenTest 8, SmokeTest 1).
- **Consequences:** No AGPL code is compiled into Janus tests. Items 4–5 are implemented in P1-T1 (`cli/lib/logs.ts`, `cli/commands/pool-validate.ts`).

## ADR-006 Finality fallback when the RPC rejects the `finalized` tag
- **Date:** 2026-11-27
- **Status:** Accepted (user, 2026-11-27). The current endpoint serves `finalized` (probe: `"finalizedSource": "finalized"`); the fallback is kept.
- **Context:** TAPE_FORMAT requires `toBlock` at or before the `finalized` block. The configured RPC answers `eth_getBlockByNumber("finalized")` and `("safe")` with `-32001 Unable to complete request at this time` (HTTP 503), while `latest` works (probe 2026-11-27: latest 65,030,380).
- **Decision:** `cli/lib/finality.ts` tries the `finalized` tag first; if that fails it uses `latest − 43,200` (12 h of 1-second Unichain blocks, the OP-stack sequencing-window bound) and records `finalizedSource: "latest-43200"` in every output that uses it. Tape builds also re-check every block hash against the RPC (TAPE_FORMAT integrity checks).
- **Evidence (file@commit):** `reports/rpc-probe.json` (`"finalizedSource": "latest-43200"`); `cli/test/pool-validate.test.ts` "finalizedBlock fallback (ADR-006)".
- **Consequences:** The tape ends ~12 h behind the head. If a paid RPC serves `finalized`, it is used automatically.

## ADR-007 Find Initialize by binary search, not log scanning
- **Date:** 2026-11-27
- **Status:** Accepted (user decision, 2026-11-27)
- **Context:** The RPC allows at most 1,000 blocks per pool-filtered `eth_getLogs` (probe 2026-11-27: `"largestPoolFilteredGetLogsRange": "1000"`, error text "block range greater than 1000 max"). Scanning ~65M Unichain blocks for one Initialize log would cost ~65,000 calls.
- **Decision:**
  - The Initialize block is the smallest block where the pool's `sqrtPriceX96 != 0`, found by binary search over `[0, finalized]` with archive `eth_call` (~27 probes). Read via `StateView.getSlot0` where StateView has code at that block, else `PoolManager.extsload(keccak256(poolId ‖ uint256(6)))`, taking the low 160 bits (`lib/v4-core/src/libraries/StateLibrary.sol:11,324-325` and `getSlot0`). Blocks before the PoolManager existed count as uninitialized. Monotonic because `sqrtPriceX96 >= MIN_SQRT_PRICE > 0` once initialized.
  - The Initialize log is then fetched only in that block (falling back to ±1 block) and the PoolKey/PoolId is verified as before.
  - Log downloads (`cli/lib/parallel.ts`) run with limited concurrency: start at 4 parallel requests and halve (→2→1) after repeated rate limits; the concurrency used is recorded in outputs. No completed window for 15 min raises `StallError` (stop condition).
  - Discovery scans the newest 30 days of Initialize events first, extending to 60 days only if no pool meets the Part C rule. Swaps for all discovery candidates are counted in one pass with `topics[1]` = an array of candidate PoolIds, split into batches if the provider limits topic-array size.
  - Primary/backup swap counting stops at the 30,001 cap (ADR-004 #5).
  - Before any download over 500 calls, the estimated calls, block range and concurrency are printed.
- **Evidence (file@commit):** `cli/lib/initsearch.ts`, `cli/lib/parallel.ts`; `npm test` → `Test Files 5 passed (5)`, `Tests 30 passed (30)` (initsearch.test.ts covers: exact block, initialized at the first searched block, never initialized, initialized at the last block, extsload→StateView switch, pre-PoolManager blocks).
- **Consequences:** Pool validation costs ~27 archive calls plus the swap-count download (capped). Supersedes the Initialize log scan in the blueprint's validate-pool.ts spec.
  - Implementation note (2026-11-27): the capped swap count scans windows **newest-first** (`order: "desc"`) with an on-disk window cache. A capped count only needs any 30,001 swaps in `[Initialize, finalized]`; an uncapped count is exact in either order. The first oldest-first run of the primary covered 3,500 of 65,551 windows in 22 minutes at concurrency 1 (per-IP rate limit "Your IP has exceeded its request rate limit") and was stopped. Its Initialize result (block 15,735,331, 28 archive probes) stands.

## ADR-008 History-span limit
- **Date:** 2026-11-27
- **Status:** Accepted (user decision, 2026-11-27)
- **Context:** With this RPC (1,000-block log range, per-IP rate limit, measured ~2.9 windows/s at concurrency 1 with 1,001-block windows: 2,000 windows 12:04:39→12:13:10 UTC after dropping 4→2→1), tape download time depends on the pool's age, not only its swap count.
- **Decision:** Part C gains a rule: the pool's Initialize block must be within **5,200,000 blocks (~60 days)** of the finalized block. `pool validate` checks it right after the ADR-007 binary search and **before any swap counting**; a pool that fails it is rejected with `swapCount: "not counted"`. Discovery's 30/60-day window satisfies it by construction. Before a tape build, the estimated windows and time at the measured rate are printed. Tape timestamps come from each log's `blockTimestamp`; the formula `ts = blockNumber + 1730748359` is only a cross-check, and mismatches are reported in `meta.json` (`timestamps.formulaMismatches`).
- **Evidence (file@commit):** `cli/commands/pool-validate.ts` (`MAX_HISTORY_SPAN`), `cli/test/pool-validate.test.ts` "ADR-008 history span" (rejects 5,200,001 with zero `eth_getLogs` calls; accepts exactly 5,200,000).
- **Consequences:** The primary pool is rejected on span (see ADR-005). Its stopped swap counts are discarded.
