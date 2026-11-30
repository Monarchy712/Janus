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
  - #12: Before filtering ProtocolFeeUpdated by args {id}, grep its declaration in lib/v4-core (v4.0.0) and confirm id is indexed. Re-verify Findings 10, 12 and 13 against lib/ at v4.0.0, not main. **Closed 2026-11-27:** `id` is indexed (`IProtocolFees.sol:23`); Findings 10, 11, 12, 13, 15, 16 re-verified at v4.0.0 with file:line in docs/VERIFICATION_LEDGER.md "Re-verification at the pin". No discrepancies.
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

## ADR-005 Pool selection: HYPE/UNI 0.25% (`0x91891dfd…b0e0`)
- **Date:** 2026-11-27
- **Status:** Accepted under the Part C rule (chosen by Claude without approval as instructed; for user review)
- **Context:** Part C rule — pick the FIRST pool that satisfies all of: Initialize found; PoolId recomputes; hooks == 0; ERC20/ERC20; static fee; 2,000–30,000 swaps since Initialize; zero ProtocolFeeUpdated (preferred) or a documented count; and (ADR-008) Initialize within 5,200,000 blocks of finalized. Order: primary, backup, then discovery candidates ranked by (1) well-known standard tokens, (2) swap count.
- **Decision:** `0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0`.
  - PoolKey: currency0 `0x15d0e0c55a3e7ee67152ad7e89acf164253ff68d` (HYPE, 18 decimals), currency1 `0x8f187aa05619a017077f5308904739877ce9ea21` (UNI, name "Uniswap", 18 decimals), fee 2500, tickSpacing 25, hooks `0x0000000000000000000000000000000000000000`.
  - Initialize: block 63,992,330, tx `0x64122f3b5f38f5f7c03abed6453ffe4e4a1abbef655dda715641afe00fe13c7e` (txIndex 1, logIndex 0), sqrtPriceX96 288117179952201802684661939526, tick 25822. Found by binary search in 27 archive calls (26 StateView, 1 extsload).
  - PoolId recomputes: yes. History span: 1,040,766 blocks (~12.0 days) ≤ 5,200,000.
  - Swaps since Initialize: **7,478** (exact, uncapped). ProtocolFeeUpdated: **0** (complete count).
  - Finalized block at validation: 65,033,096 (`finalized` tag). Swap count: 1,127 eth_getLogs calls, 66 rate-limit backoffs, concurrency 4→2→1.
  - Full output: `reports/validation/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0.json`.
- **Rejected earlier candidates:**
  - Primary `0xbd0f3a7cf4cf5f48ebe850474c8c0012fa5fe893ab811a8b8743a52b83aa8939` (WBTC/USDC, fee 3000, tickSpacing 60): all key checks pass (Initialize block 15,735,331, tx `0x90fca6a99a147bcc52718b3af825d01937c08ea211e7c54cc91594783e0efb59`, PoolId recomputes, hooks 0), but **history span 49,296,700 blocks (~571 days) > 5,200,000 (ADR-008)**. Swaps not counted.
  - Backup `0x77ea9d2be50eb3e82b62db928a1bcc573064dd2a14f5026847e755518c8659c9` (USDC/USD₮0, fee 100, tickSpacing 1): all key checks pass (Initialize block 12,876,338, tx `0x719223dec1c0ca89f085146a305f980ca73aa1a3fe83d5e465de51ece411f15a`), but **history span 52,155,693 blocks (~604 days) > 5,200,000 (ADR-008)**. Swaps not counted.
  - `0x53b06f1b…5b24`: excluded by instruction (different WBTC/USDC pool).
  - Discovery, newest 30 days (blocks 62,440,031–65,032,031; 31 Initialize events, 9 hookless static-fee ERC20/ERC20; 5,237 calls, 151 rate-limit backoffs; `reports/discovery.json`):

| PoolId | Initialize block | fee / tickSpacing | currency0 / currency1 | swaps | outcome |
|---|---|---|---|---|---|
| `0xcf635797579703fa5c0dd567af0f8f90183e0e24950003cbec5a90415c624b2b` | 62556612 | 75 / 1 | `0x078d782b760474a361dda0af3839290b0ef57ad6` / `0x2615a94df961278dcbc41fb0a54fec5f10a693ae` | 206 | rejected: 206 swaps (outside 2,000–30,000) |
| `0x10dfd07055a1620854eafdfdc487c081f90dd1745065c6fcdb8dc0ae16714d94` | 62638864 | 75 / 1 | `0x8f187aa05619a017077f5308904739877ce9ea21` / `0xbde8a5331e8ac4831cf8ea9e42e229219eafab97` | 4 | rejected: 4 swaps (outside 2,000–30,000) |
| `0x6e96e1eb9ba5db6f8ebef1c8b09dd78791ac7a28b21c047b7b06d542109fd2e8` | 62946360 | 75 / 1 | `0x078d782b760474a361dda0af3839290b0ef57ad6` / `0x999999990237e901c537bbd768e09562be02efa5` | 292 | rejected: 292 swaps (outside 2,000–30,000) |
| `0xff3651858c0ffce9b73b2b6fe59405d3fc7564822cd79c8f1270aa45146c7dde` | 62967484 | 5000 / 50 | `0x0555e30da8f98308edb960aa94c0db47230d2b9c` / `0x15d0e0c55a3e7ee67152ad7e89acf164253ff68d` | 379 | rejected: 379 swaps (outside 2,000–30,000) |
| `0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0` | 63992330 | 2500 / 25 | `0x15d0e0c55a3e7ee67152ad7e89acf164253ff68d` / `0x8f187aa05619a017077f5308904739877ce9ea21` | 7478 | CHOSEN |
| `0x161537a41d0e8f756d0c9f8954b24c95f710dadddaaaf2ca387041575e8132fb` | 64146486 | 2000 / 20 | `0x078d782b760474a361dda0af3839290b0ef57ad6` / `0x8f187aa05619a017077f5308904739877ce9ea21` | 778 | rejected: 778 swaps (outside 2,000–30,000) |
| `0xdaffafbf901558b9609ea8ccc2286780a9df8f749a1fc3fba601e04a8074e2e6` | 64235728 | 2000 / 20 | `0x89f7c0870794103744c8042630cc1c846a858e57` / `0x8f187aa05619a017077f5308904739877ce9ea21` | 2 | rejected: 2 swaps (outside 2,000–30,000) |
| `0x9651fac25feb0b12ccb05e6a0dbdd9cb2dd264b01ddd8fe7d5419d7eb4a8a8ba` | 64807730 | 800000 / 8000 | `0x078d782b760474a361dda0af3839290b0ef57ad6` / `0x14d9143becc348920b68d123687045db49a016c6` | 0 | rejected: 0 swaps (outside 2,000–30,000) |
| `0x522d3aa38bea5f73173ca0242e4ba1e60bd92ca40cd8e8ce965e0f9483ef8550` | 64807952 | 880000 / 8800 | `0x078d782b760474a361dda0af3839290b0ef57ad6` / `0xa06b10db9f390990364a3984c04fadf1c13691b5` | 0 | rejected: 0 swaps (outside 2,000–30,000) |

- **Why this one:** it is the only pool from primary, backup and the 30-day discovery that meets every Part C criterion, so the 60-day extension was not needed. Its token tier is 0: `UNI` is a well-known symbol but its address is not in the independently verified list (`cli/commands/pool-discover.ts` `VERIFIED_TOKENS`), and `HYPE` is not a well-known symbol. Tier only orders candidates; it is not a pass/fail criterion.
- **Evidence (file@commit):** the validation and discovery JSON files above.
- **Consequences / risks:** 18/18-decimal pair, so amounts are large integers (fits int128). Tick spacing 25 and fee 2500 differ from the blueprint's WBTC/USDC assumptions; nothing in the replay depends on them. HYPE is a token whose provenance on Unichain is unverified; for replay the tokens are mocks at the original addresses, so token behaviour (fees on transfer, rebasing) does not affect PoolManager state — but if the real token is non-standard, historical amounts could still reflect it only through the pool's own accounting, which the replay reproduces. A user who prefers well-known tokens can run the 60-day discovery (ADR-007) for more candidates.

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

## ADR-009 Phase 3 go/no-go: GO
- **Date:** 2026-11-27 (deadline was end of Nov 29)
- **Status:** Accepted — GO
- **Context:** CALIBRATION_SPEC pass criteria, no tolerances: every Swap classifies (no FAIL); every other event replays; every checkpoint matches exactly; two runs give the same raw hash. Tape `tapes/0x91891dfd…b0e0` (ADR-005), tapeHash `0x475c4ef25cce71420ed55ec57353ddc2c00158cdae836551c567b189517d966c`.
- **Decision:** GO. Evidence (`JANUS_TAPE_DIR` default → `forge test --match-contract CalibrateTest -vv`, `[PASS] test_calibrate_hookless_exact()`):
  - events 7,499; swaps 7,478: **EXACT_IN 6,673, EXACT_OUT 805, LIMIT 0, ZERO_MOVE 0, FAIL 0**; MODIFY 20 with 0 failures; V-01 violations 0.
  - checkpoints: **15/15 compared, 0 mismatches** in every category (slot0 + liquidity + fee growth globals; 97 tick records; 30 bitmap words; 16 position records); fee growth is non-zero, so the comparison is not vacuous (the Phase 2 naive replay of the same tape mismatched at all 15).
  - raw hash run 1 = run 2 = `0x2191f0698042d455822bdeed88b431e8ad8139c8cd64247c6c9fc38ea8e8a311` (covers per-event outcome, slot0, liquidity and fee-growth globals).
  - runtime ~4.2 s per run (9.56B gas for both runs; 210 MB max RSS).
  - The Phase 2 hypothesis holds: naive FAIL #43 is EXACT_OUT (`amountSpecified` = +288150543932342040, zeroForOne).
  - Outputs: `reports/calibration/0x91891dfd…b0e0/{calibration.json, swaps.jsonl (7,478 lines, TWIN input), checkpoints.jsonl, fails.jsonl}`.
  - Tests I-03, I-06, D-01 green; the classifier's synthetic tests (P3-T1) cover LIMIT and ZERO_MOVE, which this tape does not exercise.
- **Evidence (file@commit):** the files above at the commit that adds this ADR.
- **Consequences:** Continue with P4-T1. The MVP-C / prefix fallback (ADR-002) is not needed. The real tape exercises only EXACT_IN/EXACT_OUT; LIMIT/ZERO_MOVE, DONATE and PFEE are covered only synthetically.

## ADR-010 FixedFeeHook twin: dynamic-fee semantics and the stored LP fee
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** P4-T1 requires proving how a dynamic-fee PoolKey behaves before building the FixedFeeHook twin (Finding 16, HOOK_SPEC "Twin pool key", D-02 "only PoolId, hook address and gas may differ").
- **Decision / findings** (`test/unit/DynamicFee.t.sol`, probe hook with only BEFORE_SWAP at flag address 0x0080; all `[PASS]`):
  - `getInitialLPFee(0x800000) = 0`: a dynamic pool's `slot0.lpFee` is 0 after `initialize` (`LPFeeLibrary.sol:51-56`, `PoolManager.sol:127`).
  - beforeSwap returning `2500 | 0x400000`: the Swap event `fee` is **2500** (flag stripped) and `slot0.lpFee` stays **0** — the override is per swap and never stored.
  - Without the override flag the returned value is ignored and the stored fee (0) is charged; on a static-fee pool the hook's fee word is not parsed (`Hooks.sol:262`) and the static fee (3000) is charged; an override > 1,000,000 reverts.
  - With protocol fee 200 pips (zeroForOne) and override 2500 the event carries the combined fee **2700** (`Pool.sol:307`, `ProtocolFeeLibrary.sol:38-46`).
  - Consequence: in a FixedFeeHook twin every Swap event, fee growth and position fee is identical to the hookless pool, but the stored `slot0.lpFee` is 0 instead of the historical static fee. TWIN checkpoint comparison therefore expects `lpFee == 0` exactly (no field is skipped). This is a storage-only difference in addition to PoolId, hook address and gas.
  - The twin's routers are deployed first and passed into the hook constructor (ADR-003 #22); the hook is placed with `deployCodeTo` at `0x08C0 ^ (0x4444 << 144)`; the twin key is (currency0, currency1, 0x800000, tickSpacing, hook).
  - Parallel test suites: `TwinTest` calibrates in-process (no report files) before the twin run, and calibration rewrites `swaps.jsonl` only when its content changes, so suites running concurrently never read a truncated file.
- **Evidence (file@commit):** `test/unit/DynamicFee.t.sol`, `test/unit/FixedFeeHook.t.sol`, `test/Twin.t.sol`, `test/unit/SelfReplay.t.sol` (`test_I07_D02_*`).
- **Consequences:** D-02 holds with the documented `slot0.lpFee` difference. The headline comparison (METRICS_SPEC) is unaffected: it uses swap outputs, fee growth and gas, not the stored LP fee.

## ADR-011 Determinism rule for hashed and compared outputs
- **Date:** 2026-11-27
- **Status:** Accepted (user decision, 2026-11-27)
- **Decision:** Anything hashed or compared for reproducibility (raw hashes, calibration results, raw exports, future tearsheets) excludes wall-clock runtime, run timestamps and machine-specific paths. Runtime goes to a separate, non-hashed, gitignored file (`*-runtime.json`). Documents name the tape by its directory name (`_tapeName()`), never the full `JANUS_TAPE_DIR` path. Block timestamps from the tape are historical data, not run time, and may be hashed.
- **Evidence:** `test/Calibrate.t.sol` builds `calibration.json` separately from each of two runs and asserts byte equality (`[PASS] test_calibrate_hookless_exact()`); two separate invocations wrote byte-identical files (sha256 `b23ca94f…0f17`); `calibration-runtime.json` is ignored (`reports/**/*-runtime.json`). Raw hash unchanged: `0x2191f069…a311`.
- **Consequences:** Raw exports (P6-T1) follow the same rule.

## ADR-012 CuratedRangeHook parameters, band and run labels (P4-T2)
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** HOOK_SPEC + the user's P4-T2 instructions for the ADR-005 pool (HYPE/UNI, historical fee 2500, tickSpacing 25). Measured on the tape (7,478 swaps): per-swap |Δtick| median 0, p90 5, p99 14, max 238; EWMA(α=10%) p90 5.0, p99 13.5.
- **Decision:**
  - `baseFee 2500` (historical), `minFee 500`, `maxFee 10000`.
  - `alphaBps = 1000` (α = 10%): a ~10-swap memory that reacts within a burst of trades but is not moved much by one outlier.
  - `k = 200` pips per tick of EWMA: the p90 EWMA (5 ticks) adds 1,000 pips (fee 3,500) and the p99 (13.5) about 2,700 (fee ~5,200); the 10,000 cap binds above ~37.5 ticks.
  - Because `fee = base + k·EWMA ≥ base`, `minFee` (500) can never bind with `base = 2500` on this pool; it is kept as specified and tested with `base < min` in `test_I08_clampsAtMaxAndMin`.
  - Band: `setBand(lower, upper)` is curator-only. The harness (the curator) sets it once at `benchFrom` to the current tick ± 20 × tickSpacing (± 500 ticks). `RebalanceSuggested` is emitted in afterSwap when the tick leaves it.
  - Allowlist: "grandfathered" only — background and strategy routers are allowlisted at construction (routers deployed first, ADR-003 #22). The curated-only counterfactual is not implemented.
  - The hook's only external reads are PoolManager slot0 via `StateLibrary`/`extsload`; no hookData, no return deltas.
  - **Divergent TWIN mode:** a non-baseline hook diverges from history by design. TWIN runs never halt; they count per-swap outcomes, reverts by selector (all event kinds and strategy actions) and the fee range actually charged.
  - **Run labels:** every run whose hook is not the baseline FixedFeeHook, or that has deployed strategy liquidity, is `counterfactual: true`. Every TWIN run carries `orderFlowFixed: true` (traders replay historical sizes regardless of the hook's fee, which overstates fee-raising hooks). Both appear in raw-export headers and TWIN summaries, and must appear in the tearsheet and README.
  - Each new world deploys the hook in a fresh address namespace (`0x4444 + worldNonce`), so consecutive runs never inherit hook storage (EWMA, band).
- **Evidence:** `test/unit/CuratedRangeHook.t.sol` (7 passed: I-08 fuzz 256 runs, clamps, EWMA update, NotAllowed wrapped in HookCallFailed, band exit, curator/manager access).
- **Consequences:** CuratedRangeHook results are counterfactual; fee-raising effects are overstated by `orderFlowFixed`.

## ADR-013 Strategy runner: entry, budget, configuration
- **Date:** 2026-11-27
- **Status:** Accepted
- **Decision:**
  - `benchFrom` default: the block of the tape event at index ⌊total/2⌋ (ADR-003 #25). For the ADR-005 tape: event 3,749 → block **64,167,113**.
  - Budget rule: at `benchFrom` the runner deposits exactly the token amounts (rounded up, `SqrtPriceMath.getAmount{0,1}Delta`) that buy `budgetBps` (default **1,000 = 10%**) of the pool's active liquidity on the strategy's initial range at the current price; configurable via `budgetBps`. For the ADR-005 tape: active liquidity 1.461e23 → strategy liquidity **1.4607e22**; budget0 = **54.366019553603942294 HYPE** (54366019553603942294 wei), budget1 = **666.363455880310591754 UNI** (666363455880310591754 wei).
  - Redeploy: remove the old position (principal + fees to idle), then add `L = LiquidityAmounts.getLiquidityForAmounts(price, range, idle0, idle1)` shaved by `L/1e9 + 1` so the rounded-up deposit never exceeds idle (V-02, enforced with `BudgetViolation`). Leftovers stay idle; no inventory swaps.
  - Strategy salts `keccak256("JANUS.ST.v1", strategy, positionId)` on the separate strategy router, allowlisted in both hooks.
  - Ledger actors BACKGROUND, STRATEGY, HOOK; gas by `gasleft()` brackets; rejected actions increment `lastActionRejected`.
  - Strategy config for this pool: width `w = 250` (10 × tickSpacing) for both strategies, range `[m − 250, m + 275)` around the aligned tick `m`; BandRebalance `margin = 150`, `cooldown = 300` blocks. With `margin = 50` BandRebalance never rebalanced on this tape (see below).
  - BandRebalance also redeploys when it holds no position (e.g. after a rejected action); otherwise as STRATEGY_SPEC.
- **Finding (counterfactual dynamics):** at block 64,238,616 the dominant background LP withdrew 1.461e23 liquidity (~91% of the pool). From then on the 10%-sized strategy position is ~97% of active liquidity; history's fixed order sizes, which swung the thin historical pool up to tick 26,399, barely move the twin's price (it stays near 25,800). This is the `orderFlowFixed` limitation at its most visible: real arbitrageurs would have traded far more against a deep LP. Results after that block are not representative of market behaviour.
- **Evidence:** `test/Strategy.t.sol` (regression + V-04, V-02/V-03, I-09), `test/unit/Strategies.t.sol` (U-08).

## ADR-014 P6-T1 raw export and the 2×2 matrix (sanity, not metrics)
- **Date:** 2026-11-27
- **Status:** Accepted
- **Decision:** Raw per-block records (METRICS_SPEC inputs plus `feesUncollected0/1` and `inRange`) are written from `benchFrom` to `reports/raw/<tape>/<runId>.jsonl`, preceded by a header with run labels (`counterfactual`, `orderFlowFixed`, `backgroundLiquidityExogenous`, `referencePriceEndogenous`). Records contain no runtime and no addresses (ADR-011). `rawExportHash` chains every written line. Each cell also writes `<runId>.summary.json` (deterministic sanity numbers).
- **Evidence** (`forge test --match-contract MatrixTest -vv`, each cell run twice, raw hash, raw file and summary identical; 4 passed):

| runId | hook fee charged (whole run / since benchFrom) | rebalances | deploys | fees collected (HYPE / UNI) | uncollected at end (HYPE / UNI) | blocks in range | reverts | rawExportHash |
|---|---|---|---|---|---|---|---|---|
| fixed-static | 2500–2500 / 2500–2500 | 0 | 1 | 0 / 0 | 0.17681 / 2.65364 | 3,339 / 3,339 | 0 | `0x04b86f06…a51c` |
| fixed-band | 2500–2500 / 2500–2500 | 2 | 3 | 0.07131 / 0.60767 | 0.08953 / 1.50567 | 3,339 / 3,339 | 0 | `0xf6c88fcc…6f70` |
| curated-static | 2500–4538 / 2500–3020 | 0 | 1 | 0 / 0 | 0.17986 / 2.72667 | 3,339 / 3,339 | 0 | `0xf63b7116…a7f6` |
| curated-band | 2500–4538 / 2500–3040 | 2 | 3 | 0.07282 / 0.64504 | 0.09089 / 1.51585 | 3,339 / 3,339 | 0 | `0x8d674f13…19ca` |

  benchFrom 64,167,113 in all runs; budgets: FixedFee 54.36602 HYPE / 666.36346 UNI, Curated 54.38778 HYPE / 666.07763 UNI (the curated pool state at benchFrom already differs). FixedFee twins match history for the 3,743 swaps before benchFrom and diverge after it (strategy liquidity); CuratedRange twins diverge from the second swap (fee ≠ 2500).
- **Consequences / caveats:** every strategy stays in range for all 3,339 blocks because the twin price is pinned after the 91% background withdrawal at block 64,238,616 (ADR-013 finding); CuratedRange's fee is low after benchFrom (≤ 3,040) for the same reason (little twin price movement → small EWMA). These numbers are sanity checks of the machinery, not economic conclusions.

## ADR-015 Anchored mode: residual re-anchoring arbitrageur
- **Date:** 2026-11-27
- **Status:** Accepted (user decision; implemented, fallback not needed)
- **Context:** ADR-013 finding: after the ~91% background withdrawal at block 64,238,616 the strategy is ~97% of active liquidity and fixed historical trade sizes barely move the twin price (pinned near 25,800 while history reached 26,399). Real arbitrageurs would keep the pool near the market.
- **Decision:**
  - Per block: historical events → checkpoint comparison → **arbitrage step** → strategy `onBlock`.
  - Reference price: the tape's historical end-of-block price = `sqrtPriceX96` of the last recorded Swap in that block (or Initialize), carried forward when a block has no swap.
  - If the twin price is outside the no-arbitrage band `[P_hist·(1−f), P_hist/(1−f)]` — in sqrt-price space `[s·√(1−f), s/√(1−f)]` with `√(1−f)` from an integer square root in Q96 — swap it back to the **nearest band edge**: exact input, amount `2^100` (never exhausted), the edge as `sqrtPriceLimitX96`. Inside the band nothing happens.
  - `f` = the fee the hook would charge now: the hook's optional `currentFee()` view (CuratedRangeHook has it; added to FixedFeeHook), else the fee of the most recent twin Swap. Reasoning: an arbitrageur trades only while its marginal price after fee beats the reference, and that is exactly the band edge for the fee it will pay. Protocol fees are not included (this pool has none).
  - Arbitrage swaps use a separate **ARB router** (Ledger actor ARB), pass through the hook like any swap (the EWMA sees them), and are **not** counted as historical swaps.
  - Recorded per block (raw export): `arbA0`, `arbA1` (caller deltas; negative = paid by the arbitrageur), `arbProfit` = value of the deltas at the historical price in token1 units, `arbFeePips`, `arbFeeAmount` (= input × f / 1e6, input-token units), `histSqrtP`.
  - Anchored is the **default for benchmark runs** (`anchoredRun = true` in the harness). Non-anchored runs stay available and are labelled `anchored: false` (orderFlowFixed-only). Raw headers carry `anchored`.
- **Evidence:**
  - `forge test --match-contract AnchorTest` → 6 passed: below-band and above-band deviations end **exactly** at the band edge; no trade inside the band or when not anchored; profit equals an independent hand formula on the actual deltas; fixtures (P=4: a0=−10, a1=+50 → 10; P=1: a0=+100, a1=−90 → 10; P=4: a0=−3, a1=+11 → −1); band factors exact at f = 19% (√0.81 = 0.9).
  - `forge test --match-contract AnchoredTest` → FixedFeeHook, no strategy, anchored: **0 arbitrage trades**, raw hash = calibration `0x2191f069…a311`; same non-anchored.
  - Full suite `75 tests passed, 0 failed`; TwinTest still 7,478/7,478 identical.
  - Determinism: see the anchored matrix (ADR-017).
- **Consequences:** The twin tracks the historical price within the fee band, so strategies see market-like prices after the withdrawal. The arbitrageur's trades are endogenous to the twin, so LVR-type metrics stay labelled REANCHORING. Arb profit is a diagnostic and is never added to LVR.

## ADR-016 Two-sided CuratedRangeHook fee and data-derived BandRebalance margin
- **Date:** 2026-11-27
- **Status:** Accepted (supersedes the fee formula and `k` in ADR-012 and the margin in ADR-013)
- **Decision:**
  - Fee: `clamp(baseFee + k·(EWMA − EWMA_ref), minFee, maxFee) | OVERRIDE_FEE_FLAG` (signed arithmetic). `EWMA_ref` is a constructor parameter.
  - `EWMA_ref = 355,669` (1e6-scaled ticks = 0.356 ticks): the **median** of the hook's own integer EWMA (α = 10%) over the 3,742 tape swaps **before benchFrom** (block 64,167,113) — no look-ahead into the benchmark window. Pre-bench EWMA distribution: p10 133,254; p25 207,969; median 355,669; p75 587,390; p90 1,127,692. (ADR-012's "median 0" was a formatting bug in the analysis script; the integer EWMA is never 0 pre-bench.)
  - `k = 9,000` pips per tick: `(base − min)/(median − p10) = 2,000/0.2224 ≈ 8,992`, rounded. A market as calm as the pre-bench p10 pays `minFee` (500), the median pays `baseFee` (2,500), the p90 about 9,450, and the cap (10,000) binds above EWMA ≈ 1.19 ticks. `minFee` is now reachable; a cold start (EWMA 0) also charges `minFee`.
  - BandRebalance `margin = 235`: the pre-bench p75 of the maximum |tick change| within 300 blocks (the cooldown) after each swap is **15 ticks** (p50 6, p90 29, p99 80). With half-width `w = 250`, `margin = w − 15 = 235` puts the trigger edge at the p75 excursion. Chosen from pre-bench data, not from benchmark results.
- **Evidence:** `forge test --match-contract CuratedRangeHookTest` → 8 passed (I-08 fuzz 256 runs with fuzzed `EWMA_ref`; `test_I08_minFeeReachable_twoSided`: cold start charges 500; EWMA = ref charges base; clamps).

## ADR-017 Anchored 2×2 matrix and a gas-metering determinism fix
- **Date:** 2026-11-27
- **Status:** Accepted
- **Finding and fix:** In-process repeated runs differed only in the **last block's cumulative `rebalanceGas`** (72,500,827 vs 72,460,802; every other field of all 3,340 lines identical). Every block's end-of-block work ran inside a per-chunk external self-call (fresh memory) except the last, which ran from `_finish` in the test function's own frame — whose memory had grown during run 1, so memory-expansion gas inside the bracket differed. The last block's arbitrage + strategy step now runs in its own external self-call (`endLastBlock`). After the fix the two runs' raw files are byte-identical.
- **Evidence** (`forge test --match-contract MatrixTest -vv`, anchored, each cell twice, raw hash + raw file + summary identical; 4 passed; full suite `76 tests passed, 0 failed`):

| runId | fee charged (whole / since bench) | rebalances | fees collected (HYPE / UNI) | uncollected at end | in range | reverts | arb trades | arb volume (HYPE / UNI) | arb profit (UNI) | idle at end (HYPE / UNI) |
|---|---|---|---|---|---|---|---|---|---|---|
| fixed-static | 2500 / 2500 | 0 | 0 / 0 | 1.1886 / 17.206 | 2,779/3,339 | 0 | 865 | 887.84 / 11,768.7 | 14.117 | 0 / 0 |
| fixed-band | 2500 / 2500 | 165 | 0.4006 / 7.074 | 0 / 0 | 3,339/3,339 | 0 | 1,163 | 284.37 / 3,787.8 | 3.178 | 0 / 1,347.297 |
| curated-static | 500–10,000 / 500–10,000 | 0 | 0 / 0 | 1.6913 / 31.216 | 2,846/3,339 | 0 | 529 | 522.50 / 6,925.0 | 5.085 | 0 / 0 |
| curated-band | 500–10,000 / 500–10,000 | 105 | 1.0489 / 21.346 | 0.0137 / 0.130 | 3,339/3,339 | 0 | 667 | 293.38 / 3,902.7 | 2.283 | 0 / 1,196.370 |

- **Observations:** anchoring un-pins the price (StaticRange is now out of range in 560 of 3,339 blocks); BandRebalance without inventory swaps drifts to an almost all-UNI idle inventory as the price rises, so its position becomes tiny; the arbitrageur trades in roughly a quarter to a third of blocks.

## ADR-018 Metrics, benchmark, tearsheet and report (P6-T2, P7-T1, P7-T2)
- **Date:** 2026-11-27
- **Status:** Accepted
- **Decision:**
  - Metrics (`cli/metrics`, bigint, 1e18 fixed point) follow METRICS_SPEC with the historical tape price (end-of-block `histSqrtP`) as the only reference (REANCHORING). Fees are valued block by block; ex-fee wealth subtracts fees collected into idle; LVR proxy = Σ x_{k−1}·ΔP − ΔW_ex-fee; markouts use the position's inventory change in blocks without a rebalance, valued h chain blocks later; missed fees = position liquidity × Δ global fee growth / 2¹²⁸ over out-of-range blocks (an upper-bound proxy for a centred range). Arb profit is reported only as `diag_arbProfit` and never added to LVR.
  - Segments: full window `[benchFrom, toBlock]`, preWithdrawal `[benchFrom, 64,238,615]`, postWithdrawal `[64,238,616, toBlock]` (`withdrawalBlock` in `janus.config.json`; ADR-013 finding). Full = pre + post for additive metrics.
  - Headline: Δ hedged LP PnL (fees − LVR proxy, token1) vs the FixedFeeHook run with the same strategy, decomposed into ΔFees, ΔLVR proxy, ΔGas (swap gas, local EVM), ΔRebalance cost (gas) and ΔRevert rate. Gas is reported in gas units and not converted into token1: no ETH/UNI price is available without an external source (ADR-002 cut the reference CSV); `rebalanceCostWei` uses the labelled config `gasPriceWei` (1,000,000 wei, an assumption).
  - Benchmark: `npm run janus -- benchmark` spawns `forge test --match-contract BenchmarkTest --match-test test_benchmark_run` once per run (explicit args, no shell, `RPC_UNICHAIN` removed from the child env), passing the run through `JANUS_RUN_JSON`; each run is a fresh forge process, so gas and hook addresses are reproducible.
  - Tearsheet: `reports/tearsheet.json`, validated with Ajv (draft 2020-12) against `schemas/tearsheet-v0.1.json` (exit code 5 on failure). Canonical hash = keccak256 of the JSON with sorted keys, numbers as strings, no whitespace, excluding `hashes` and every `createdAt` (ADR-011: no runtime, no machine paths). Bound: tape hash, hook/strategy **deployed runtime codehashes**, `buildInfoHash` = keccak256 of the forge artifact's `rawMetadata` (compiler version, optimizer, EVM version, relative source paths and hashes — reproducible across clones, ADR-003 #30), compiler settings, config hash (canonical hash of `janus.config.json`), tool version, git commit, forge version, calibration fidelity.
  - Report: `npm run janus -- report` → `reports/index.html`, one static file, inline SVG, CSS-variable light/dark themes, no scripts; labels (counterfactual, orderFlowFixed, anchored, REANCHORING) in a banner at the top.
- **Evidence:** `npm test` → `Tests 58 passed (58)` (U-09 incl. the METRICS_SPEC worked example; U-10 canonical-hash sensitivity; schema accept/reject). R-01: two full `npm run janus -- benchmark` runs at commit `d35c37c` → identical canonical tearsheet hash **`0x91e7102b5b94dabf466f27e912b79306a270710c62af6440dc943aa11e169948`**; `tearsheet.json` and `results.json` byte-identical. `forge test` → `77 tests passed, 0 failed`.
- **Consequences:** The canonical hash binds the git commit, so it changes with every commit even when results do not; R-01 compares runs at one commit.

## ADR-019 Metrics validation: LVR decomposition and the arbitrage accounting identity
- **Date:** 2026-11-28
- **Status:** Accepted — identity holds; no bug found; headline unchanged
- **Method:**
  - Every block the runner records the strategy position's amounts after the block's historical events and before arbitrage (`stratPreArb`), and after arbitrage before the strategy step (`stratPostArb`). The LVR proxy equals −Σ_k (Δx·P_k + Δy) over the strategy's ex-fee holdings, so it splits exactly by stage: **historical trades** (prev → pre-arb), **arbitrage** (pre → post), **strategy steps** (post → end of block). `lvrDecompositionResidual` = LVR proxy − sum of the three (integer rounding only).
  - For every arbitrage trade the replay measures, over **all** LPs (every background position + the strategy), ex-fee holdings H (Σ `getAmountsForLiquidity`, floored per position) and owed fees F (Σ L·Δfg_inside/2¹²⁸, floored per position) immediately before and after. Per token: `dust = a + ΔH + ΔF`, where `a` is the arbitrageur's delta. Rounding sources, stated precisely: position amounts floored at two evaluations (≤ 2 wei per position), owed fees floored (≤ 1 per position), the pool rounds amountIn up and amountOut down and floors fee growth (≤ 3 per swap step), with ≤ 2n+1 steps → **|dust| ≤ 9n + 3 wei**. Valued at the historical price: **LP ex-fee loss = arb net profit + fees paid**, with fees paid = value of `ΔF − dust` (LP fees + pool-retained rounding); the valuation floors √P twice per term (< ⌈s/2⁹⁶⌉ + 1 wei per term).
- **Evidence:**
  - `forge test --match-contract AnchorTest` → 9 passed incl. `test_identity_belowBand_onePosition`, `test_identity_aboveBand_onePosition`, `test_identity_manyPositions_tickCrossings` (5 positions, several initialized ticks crossed).
  - `npm test` → 59 passed incl. decomposition fixtures (worked example all historical; an arbitrage trade attributed to `lvrFromArbitrage`; residual 0).
  - Real tape, every arbitrage block of every run (`arbIdentity`): fixed-static 865 blocks, fixed-band 1,163, curated-static 529, curated-band 667 — **0 violations, max |dust| 3 wei, max valued residual 1 wei per block**.

| run | LP ex-fee loss (all LPs) = arb gross | arb net profit | fees paid by arb | strategy LVR proxy = historical + arbitrage + steps | strategy fees |
|---|---|---|---|---|---|
| fixed-static | 43.513 | 14.117 | 29.396 | 44.375 = 2.256 + 42.119 + 0.000 | 32.875 |
| fixed-band | 12.644 | 3.178 | 9.465 | 13.466 = 2.301 + 11.165 + 0.000 | 12.369 |
| curated-static | 52.119 | 5.085 | 47.034 | 52.984 = 2.874 + 50.110 + 0.000 | 53.435 |
| curated-band | 31.300 | 2.283 | 29.017 | 32.204 = 3.375 + 28.829 + 0.000 | 35.515 |

  (UNI at the historical price, full benchmark window; decomposition residuals 29–97 wei.)
- **Explanation (curated-static vs fixed-static):** the arbitrageur's *net* profit is not LVR. LVR is the LPs' *gross* ex-fee loss = net profit + the fees the arbitrageur pays. CuratedRangeHook's higher fees widen the no-arbitrage band `[P(1−f), P/(1−f)]`, so the twin drifts further before each correction and each repricing move is larger: gross extraction rises from 43.51 to 52.12 UNI (+8.61 for all LPs; +7.99 in the strategy's arbitrage component), but the arbitrageur pays 47.03 instead of 29.40 UNI in fees, so its net profit falls from 14.12 to 5.08. The strategy's fees rise by 20.56 UNI, more than its extra LVR (+8.61), hence Δ hedged PnL +11.95. Over 90% of every strategy's LVR proxy comes from the arbitrage step; historical trades contribute 2.3–3.4 UNI.
- **Consequences:** the decomposition and the identity report are in `results.json`, the tearsheet (`arbAccountingIdentity` per run; `lvrFrom*` metrics) and the HTML report. The benchmark fails loudly if any arbitrage block breaks the identity.

## ADR-020 Bring your own hook: generic configured hooks
- **Date:** 2026-11-28
- **Status:** Accepted
- **Decision:**
  - A hook is configured entirely in `janus.config.json`: `hook: { name, artifact ("File.sol:Contract"), flags (permission bits), constructorArgs: { types, values }, setBandAtBench? }`. `name: "FixedFeeHook"` marks the baseline; every other hook is compared with the FixedFeeHook run that has the same strategy.
  - Constructor values may use placeholders `$manager`, `$curator` (the harness), `$backgroundRouter`, `$strategyRouter`, `$routers` (= [background, strategy]). The CLI ABI-encodes the args with viem, substituting `address(uint160(uint256(keccak256("janus.placeholder.<name>"))))`; after the world's routers exist the harness (`StrategyHarness._fillPlaceholders`) replaces those words with the real addresses (ADR-003 #22). Values pinned in both languages (`cli/test/hookargs.test.ts`, `test/unit/Placeholder.t.sol`).
  - The hook is deployed with `deployCodeTo` at `flags ^ (0x4444 << 144)`; hooks without beforeAddLiquidity (no allowlist) work unchanged. Hooks without a `currentFee()` view use the last twin swap's fee for the anchoring band (ADR-015 fallback).
  - `foundry.toml` sets `script = "examples"` so hooks under `examples/` compile with the project (Janus has no scripts, ADR-003 #35). FixedFeeHook and CuratedRangeHook now run through the same generic path.
  - `MatrixTest` writes `matrix-*` run ids, so `forge test` never overwrites the benchmark's raw exports (previously both wrote `fixed-static.jsonl` etc., and the files then differed from `results.json` in gas fields — the two test contracts meter the runner's code differently). The benchmark now recomputes each raw file's `keccak256(abi.encode(prev, line))` chain and fails unless it equals the hash recorded by the forge run.
- **Evidence:**
  - `examples/hooks/StepFeeHook.sol`: fee 2,000 below tick 25,800, 3,500 at or above; flag 0x0080 (beforeSwap only). Config only (`step-static` in `janus.config.json`); no hook-specific changes to `src/` or `test/`.
  - `npm run janus -- benchmark` twice → identical canonical tearsheet hash `0x30d247038a960e29c28714c8453002e37f0ecbacc4f83b11d5faac2a7b277e63`, byte-identical tearsheets; step-static rawExportHash `0x5727da02…dd4b` both times; all five raw files verify against their forge-recorded hashes.
  - step-static vs fixed-static (full window): Δ hedged LP PnL **+0.974 UNI** (ΔFees +2.640, ΔLVR proxy +1.666); arb identity: 794 arbitrage blocks, 0 violations.
  - The FixedFeeHook/CuratedRangeHook headlines are unchanged on the generic path (+11.952, +4.407).
  - `forge test` → 82 passed; `npm test` → 62 passed.

## ADR-021 E-01 clean-clone check
- **Date:** 2026-11-28
- **Status:** Accepted — passes
- **Method:** `git clone --recurse-submodules <repo> /tmp/janus-clean` at commit `a040c85`, no `.env`, `RPC_UNICHAIN` unset; the README quickstart verbatim: `forge build`, `forge test --no-match-contract Benchmark`, `npm ci`, `npm test`, `tape verify`, `calibrate`, `benchmark`, `report`.
- **Evidence:** clone 18 min (nested OpenZeppelin history), every submodule at its pin (`forge-std` v1.14.0 `1801b054`, `v4-core` v4.0.0 `e50237c4`); `forge build` 21.6 s; `forge test` → `81 tests passed, 0 failed`; `npm test` → `62 passed`; `tape verify` ok (7,499 events); `calibrate` → FAIL 0, EXACT_IN 6,673, EXACT_OUT 805, 0 checkpoint mismatches, raw hash `0x2191f069…a311`, committed calibration files unchanged; `benchmark` → canonical tearsheet hash `0x8fd16ce7ac7373543be306c97d6c29767b0827afa6a9440d1a85e52a73ef8b80`, **identical** to the main repository at the same commit; `results.json` and all raw exports byte-identical; only `tearsheet.json` differs from the committed copy (its `gitCommit`). CI (`.github/workflows/ci.yml`) checks out submodules recursively, needs no RPC, and now also runs the offline `tape verify`.
- **Consequences:** README states the clone time, the 81/82 test count and that only `tearsheet.json` changes on a re-run.

## ADR-022 Canonical tearsheet hash binds code content, not the git commit
- **Date:** 2026-11-28
- **Status:** Accepted (supersedes the git-commit binding in ADR-018)
- **Decision:** `tool.codeBinding` holds the git object id (tree or blob) of each code path **as it is on disk** — `src/`, `cli/`, `test/`, `examples/`, `schemas/`, `foundry.toml`, `remappings.txt`, `package.json`, `package-lock.json`, `janus.config.json` and the tape directory — computed through a temporary git index (HEAD + working tree, respecting `.gitignore`; the real index is never touched), plus the commit recorded and checked out for each submodule (`lib/forge-std`, `lib/v4-core`). `tool.gitCommit` stays in the tearsheet as an informational field and is excluded from the canonical hash, like `createdAt`. Docs-only commits therefore leave the hash unchanged; any code, config or tape change (committed or not) changes it.
- **Evidence:** `npm test` → `cli/test/codebinding.test.ts` (temporary repo: docs-only commit → same binding; committed code change → different; uncommitted new file → different, real index untouched) and `cli/test/tearsheet.test.ts` (gitCommit does not change the hash; codeBinding does). On this repository: baseline `0x587d70b7…5737`; after a temporary README-only commit `0x587d70b7…5737` (unchanged); after a one-line code edit in `cli/` `0x8494d65e…3f3c`; reverted `0x587d70b7…5737`. R-01: two full benchmark runs → identical hash, byte-identical tearsheet and results.

## ADR-023 Build reproducibility across clone methods: no auto-detected remappings
- **Date:** 2026-11-28
- **Status:** Accepted
- **Context:** Measuring faster clones (README quickstart) showed that a build with only the needed submodules produced a different canonical hash than a full recursive clone. Cause: forge auto-detects remappings from whatever nested libraries are checked out (`erc4626-tests/`, `openzeppelin-contracts/`, context remappings for `ds-test`). These go into the compiler metadata (`settings.remappings`), and the metadata hash is part of every contract's bytecode, so hook and strategy codehashes — and the tearsheet — depended on the clone method.
- **Decision:** `auto_detect_remappings = false` in `foundry.toml`; the build uses exactly `remappings.txt` (`v4-core/`, `solmate/`, `forge-std/`). No dependency pin changed. The build needs only `lib/forge-std`, `lib/v4-core` and `lib/v4-core/lib/solmate` (v4-core's `ProtocolFees` inherits solmate's `Owned`); OpenZeppelin and v4-core's nested forge-std are not used.
- **Evidence:** with the setting, a full recursive clone and a tree with only those three submodules give the identical canonical hash (`0xc7706c0c…94c8` at that point), identical `results.json` and identical raw exports; `forge test` → 81 passed in both; calibration hash `0x2191f069…a311` unchanged; FixedFeeHook twin 7,478/7,478; anchored baseline 0 arbitrage trades; identity 0 violations in all runs; headlines unchanged.
- **Clone timings** (this machine, superproject cloned from a local path in 0.1 s; submodules from GitHub):
  - (a) `git clone --recurse-submodules --shallow-submodules`: **980 s**, including one GitHub connection timeout and retry; still fetches v4-core's whole nested tree (OpenZeppelin, nested forge-std, solmate and their submodules); builds and passes.
  - (b) plain clone, then `git submodule update --init --depth 1 lib/forge-std lib/v4-core` (56.8 s) and `git -C lib/v4-core submodule update --init --depth 1 lib/solmate` (4.1 s): **≈ 61 s**; builds, passes all tests, same canonical hash. GitHub serves the pinned commits at depth 1.
  - The earlier full `git clone --recurse-submodules` took 18 min (ADR-021). Chosen: (b), in the README quickstart.

## ADR-024 Multi-chain configuration (Unichain, Base)
- **Date:** 2026-11-28
- **Status:** Accepted
- **Context:** A second pool on Base, which has real ProtocolFeeUpdated events (Proposal 100, Finding 21), needs the CLI to stop assuming Unichain.
- **Decision:**
  - `cli/lib/chains.ts`: a `chains` map `{unichain, base}` with chainId, PoolManager, StateView, Multicall3, block time (s), RPC env var name, timestamp formula, viem chain. `ADDRESSES` in `abi.ts` is derived from it.
  - Addresses: Unichain as before (Finding 18). Base PoolManager `0x498581ff…2b2b` is in the ledger (Finding 18). Base StateView `0xa3c0c9b6…7a71` is **not** in the ledger; it was supplied by the user and is accepted only after `rpc probe --chain base` shows code at it and `StateView.poolManager()` returns the Base PoolManager (`ImmutableState.poolManager`). If that fails, the extsload fallback is required. Multicall3 `0xcA11…CA11` on both (viem `chains/unichain` blockCreated 0, `chains/base` blockCreated 5022).
  - Every RPC command takes `--chain` (default `unichain`); the URL comes from the chain's env var (`RPC_UNICHAIN`, `RPC_BASE`), registered as a secret. Commands fail when the RPC's chainId differs from `--chain` (validate, discover, tape build, checkpoints, `tape verify --rpc`).
  - Block counts from durations use the chain's block time: discovery window `days·86,400/blockTime`, finality fallback 12 h (Unichain 43,200, Base 21,600), ADR-008 span (Unichain keeps 5,200,000; Base 60 days = 2,592,000).
  - Timestamps: `log.blockTimestamp` stays the source of truth. The linear cross-check is per chain; Base has no verified formula, so it is skipped and `meta.json` records `formulaCrossCheck: "skipped: no known timestamp formula for base (ADR-024)", formulaMismatches: null`. Non-Unichain validation files and tapes carry `chain`.
  - Forge child processes (calibrate, benchmark) drop every chain's RPC env var.
  - `pool discover --require-protocol-fee`: fetches all ProtocolFeeUpdated logs in the window (topic0 only; they are rare), keeps candidates with a non-zero update, counts their swaps in batched OR passes and, walking logs in (block, logIndex) order, counts swaps whose direction had a non-zero 12-bit protocol fee (amount0 < 0 → zeroForOne → low 12 bits; else high 12 bits). Ranking: token tier, then that count. `closest` lists rejected protocol-fee pools with reasons.
  - Tapes keep the existing layout `tapes/<poolId>` (PoolIds differ across chains); `meta.json` has `chainId` and, for non-Unichain tapes, `chain`.
- **Evidence:** `npm test` → `cli/test/chains.test.ts` (chain map and block arithmetic; chainId mismatch rejected; a Base tape on the mock chain: span 2,592,000, cross-check skipped and recorded, `tape verify --rpc` against the wrong chain fails; direction-aware protocol-fee exposure; protocol-fee discovery ranking). Pool 1 regression: `calibrate` → FAIL 0, 15/15 checkpoints, raw hash `0x2191f069…a311`; TwinTest 7,478 identical, twin raw hash = calibration; AnchoredTest 2 passed (0 arb trades); benchmark twice → byte-identical tearsheet, identity 0 violations / max dust 3 in all five runs, every rawExportHash unchanged. The canonical tearsheet hash changed from `0xc7706c0c…94c8` to `0x2418cb57…7123` **only** because `tool.codeBinding.paths.cli` changed (ADR-022: the hash binds code).
- **Amendment (2026-11-28, endpoint constraint):** the Base endpoint (PublicNode) serves archive state only for roughly the last 60 days ("Archive requests require a personal token") and caps `eth_getLogs` at 50,000 blocks. Chains gain `archiveWindowOnly` and `maxLogRange`. For Base, every RPC call goes through `windowGuard` (`cli/lib/window.ts`): any `eth_getLogs`, `eth_call`, `eth_getCode` or `eth_getBlockByNumber` below the window start (finalized − 2,592,000, resolved once per run) throws before reaching the provider, and a personal-token refusal becomes `ArchiveTokenError` naming the call (exit 3, never retried by the fetchers). `pool validate` first reads `sqrtPriceX96` at the window start; non-zero means the pool is older than the window and it is rejected under ADR-008 without searching further back; otherwise the Initialize binary search runs only inside the window. Discovery and the probe clamp their lowest block to the window start. The adaptive fetcher's first range is the provider maximum (50,000) and it halves on refusal. Evidence: `cli/test/window.test.ts` (5 tests); `rpc probe --chain base` → range 50,000, archive OK at the window start.

## ADR-026 Protocol fees in anchored mode: combined-fee band and protocol share in the identity
- **Date:** 2026-11-28
- **Status:** Accepted (user decision; amends ADR-015 and ADR-019)
- **Context:** ADR-015's band used the hook's LP fee only ("this pool has none"), and ADR-019's identity had no protocol term. A pool with a protocol fee (pool 2 on Base) needs both. Source facts: docs/VERIFICATION_LEDGER.md PF-1..PF-4.
- **Decision:**
  - **Band:** the edge uses the fee the arbitrageur actually pays: `dir + lp − dir·lp/1e6` (`Pool.sol:307`), `dir` = the 12-bit protocol fee in the trade's direction (`ProtocolFeeLibrary.sol:17-23`). Because `lo ≤ P ≤ hi`, a twin above the historical price can only break the upper edge (the arb sells token0: zeroForOne, low 12 bits) and one at or below it only the lower edge (oneForZero, high 12 bits), so the direction's combined fee is chosen first and one band is computed. `pf = 0` gives the LP fee, exactly as before. `arbFeePips`/`arbFeeAmount` are the combined fee and `input × combined / 1e6`.
  - **Identity:** the protocol's share `ΔP` per token is read exactly as the change of `PoolManager.protocolFeesAccrued(currency)` (`IProtocolFees.sol:28`) across the arb swap. Per token: `a + ΔH + ΔF + ΔP = dust`, `|dust| ≤ 9n + 3`. Valued: LP ex-fee loss = arb net profit + fees paid to LPs (`ΔF − dust`) + fees paid to the protocol (`ΔP`). The tearsheet's `arbAccountingIdentity` gains `arbProtocolFeesPaid`; the report's identity table shows "fees to LPs" and "fees to protocol".
  - **Raw export:** lines carry `arbProtocolFee0/1` only after the run's first replayed ProtocolFeeUpdated (`protocolFeeTape`); before it the protocol fee is 0 and the reader defaults the fields to 0. `protocolFeesAccrued` is read only then, so runs without protocol fees touch no extra storage.
  - **Gas neutrality for pool 1:** the band adjustment is written inline in `_anchor`. A helper function (and calling `_band` twice) changed the optimizer's output and shifted pool 1's in-harness `rebalanceGas` by 4 gas (518,499 → 518,495); a struct field added to `TapeMeta` did not matter. Found by bisection (HEAD sources: identical; state variables only: identical; each hunk alone: only the band hunk differed; the inline form: identical).
  - **Limitation:** for a hook without `currentFee()`, the fallback LP fee is the last twin swap's emitted fee, which is already combined under a protocol fee. FixedFeeHook and CuratedRangeHook have `currentFee()`.
- **Evidence:** `forge test --match-contract AnchorTest` → 11 passed, incl. `test_protocolFee_aboveBand_endsOnCombinedFeeEdge` (pf = 250<<12 | 1000, combined 3,997: lands exactly on the combined-fee edge, which is wider than the LP-fee edge; ΔP0 = `protocolFeesAccrued`; identity with ΔP; ΔP ≤ input·pf/1e6 and within 2n+2 of it) and `test_protocolFee_belowBand_endsOnCombinedFeeEdge` (combined 3,250). `npm test` → 78 passed (`arbIdentity` with a protocol share: residual 0; without the term it is off by exactly the share). Pool 1: calibrate FAIL 0, raw hash `0x2191f069…a311`; TwinTest 7,478 identical; AnchoredTest 2 passed; `forge test --no-match-contract Benchmark` → 83 passed; benchmark twice → byte-identical tearsheet; **all five raw exports byte-identical to v0.1.0-uhi11** (same rawExportHash, same metrics); identity 0 violations, max dust 3, protocol fees 0. Canonical hash `0xc182aa3c…2076` (code changed; new `arbProtocolFeesPaid` field).

## ADR-025 Pool 2: WETH/VIOR 0.01% on Base (`0xa06fe0ab…52ea`), with a real protocol fee
- **Date:** 2026-11-28
- **Status:** Accepted
- **Context:** Protocol-fee replay was proven only on synthetic data. Base has real ProtocolFeeUpdated events (Proposal 100, Finding 21).
- **Discovery** (`pool discover --chain base --days 60 --require-protocol-fee` → `reports/discovery-base.json`; window blocks 60,513,486–63,105,486): 20,766 Initialize events; 1,335 hookless static-fee ERC20/ERC20 pools; 1,937 ProtocolFeeUpdated logs, 1,134 for those pools, all non-zero; **one** pool meets every rule (2,000–30,000 swaps and swaps under a non-zero protocol fee). The closest misses fail the swap minimum (1,204, 731, 779, … swaps). No well-known pair qualifies.
- **Decision:** pool 2 = `0xa06fe0abc6419e4059e56db2c78ce38ebe941af0932e52213a2a95d1bbad52ea`: WETH (`0x4200…0006`, OP-stack predeploy, 18 dec) / VIOR (`0x5dff95dd…ab1a`, 18 dec, symbol from the token), fee 100 (0.01%), tickSpacing 1, hooks 0.
- **Validation** (`pool validate --chain base` → `reports/validation/0xa06fe0ab…52ea.json`, all checks pass): not initialized at the window start 60,519,575 (sqrtPriceX96 = 0); Initialize at block 62,635,829 (tx `0xdca22147…7de0`, log 70) found by 23 StateView probes inside the window; PoolId recomputes; span 475,746 blocks (~11 days at the assumed 2 s per block; ~1.1 days by block timestamps, see ADR-029) ≤ 2,592,000; 2,709 swaps (independent count = discovery); 1 ProtocolFeeUpdated.
- **Tape** (`tape build --chain base` → `tapes/0xa06fe0ab…52ea/`): blocks 62,635,829–63,113,253; 2,712 events (INIT 1, MODIFY 1, SWAP 2,709, DONATE 0, PFEE 1); tapeHash `0x8d91e327530508d2ad77bc11aec5387477a40960227852eeaa29877306a561b9`; 11 getLogs calls (50,000-block windows), 2,503 header checks, all block hashes match; timestamps from `log.blockTimestamp`, formula cross-check skipped (ADR-024). `tape verify` ok offline and `--rpc --chain base` ok.
- **Checkpoints** (`checkpoints build --chain base`): 6 (every 500 events + the last block), all within the window; protocolFee 102,425 (`0x019019` = 25 pips each direction) and lpFee 100 at each.
- **Pool facts (from the tape, not assumed):** a single LP position, single-sided `[−887,272, 184,216)` added in the Initialize transaction (a token-launch shape); the protocol fee is set at event 25 (block 62,636,290), so 23 swaps run at protocol fee 0 and 2,686 under 25 pips; the price falls from tick 184,216 to 157,933 over the tape.
- **Caveats:** VIOR is not a well-known token (tier 0); one LP and a falling launch price make this an unusual pool for LP-strategy conclusions. It is chosen because it is the only pool that exercises protocol-fee replay on real data within the endpoint's archive window; benchmark results on it are labelled the same way as pool 1's.

## ADR-027 Pool-2 benchmark: parameters derived by code, generic benchmark outputs
- **Date:** 2026-11-28
- **Status:** Accepted
- **Decision:**
  - **Derivation as code** (`cli/lib/params.ts`, `npm run janus -- params --tape <dir> [--emit-config <path>]`). The ADR-013/016 rules, made exact by reproducing pool 1's committed numbers from its tape:
    - benchFrom = the block of tape event ⌊total/2⌋;
    - the EWMA series is CuratedRangeHook's own integer state after **every** swap with block < benchFrom (the first swap seeds `lastTick` and leaves the EWMA at 0);
    - percentile q = sorted[⌊q·(n−1)⌋];
    - baseFee = the pool fee, minFee = baseFee/5, maxFee = 4·baseFee (pool 1's 500/2,500/10,000), EWMA_ref = median;
    - k = (baseFee − minFee)·1e6/(median − p10), rounded to 2 significant figures, then to an integer (the hook's k is an integer), at least 1;
    - excursion = max |Δtick| over swaps in (b, b + 300] after each pre-bench swap; cooldown 300 blocks;
    - **width = max(10·tickSpacing, p99 excursion rounded up to the spacing)** — new: ADR-013's 10·tickSpacing alone gives 10 ticks on pool 2, where the p75 excursion is 420 ticks and `margin = w − p75` would be negative; on pool 1 the 10·spacing floor binds (p99 80 < 250), so pool 1 is unchanged;
    - margin = width − p75 excursion.
    On pool 1 this reproduces every committed value: EWMA p10/p25/median/p75/p90 = 133,254/207,969/355,669/587,390/1,127,692, k 9,000 (raw 8,992.2), excursion p50/p75/p90/p99 = 6/15/29/80, width 250, margin 235, and the exact hook and strategy arguments of `janus.config.json` (`cli/test/params.test.ts`).
  - **Pool 2** (`reports/params/0xa06fe0ab…52ea.json`): benchFrom 62,853,800 (event 1,356); 1,352 pre-bench swaps; EWMA p10 95,011,578, median 143,588,817, p90 208,394,079; baseFee 100, minFee 20, maxFee 400, **k = 2** (raw 1.6469), α 1,000, EWMA_ref 143,588,817; excursion p50/p75/p90/p99 = 155/420/932/1,537; **width 1,537, margin 1,117**, cooldown 300 blocks (10 min on Base vs 5 min on Unichain; the rule is in blocks). `janus.base.config.json` is generated by `params --emit-config` and checked against the derivation in a test.
  - **Generic benchmark:** `withdrawalBlock: null` → only the `full` segment (pool 2 has one LP and no withdrawal); `outputs` names the results/tearsheet files (pool 2: `reports/pool2/`; default unchanged); unit labels and the report use the tape's token symbols; a config other than `janus.config.json` is bound into `tool.codeBinding`; `JANUS_RUN_JSON` carries `tape` and `BenchmarkTest` replays it (`StrategyHarness.benchTape`, `vm.keyExistsJson` at `lib/forge-std/src/Vm.sol:982`). gasPriceWei stays 1,000,000 (only `rebalanceCostWei`, labelled ESTIMATED). The CuratedRangeHook band at benchFrom is the harness's ±20·tickSpacing (it only emits `RebalanceSuggested`).
- **Evidence:** pool 1 after these changes: all five raw exports byte-identical to v0.1.0-uhi11, `results.json` identical. Pool 2: `benchmark --config janus.base.config.json` twice → byte-identical tearsheet, results and raw exports; canonical hash `0x2e37bd3bb35218894338638d9c8993e9d2877f3275adcb0ab341348163c33420`; identity 0 violations in all four runs (max dust 3); protocol share reported (`arbProtocolFeesPaid`; fixed-static: exactly 20% of the arb's fees = 25/125 pips). `npm test` → 83 passed; `forge test --no-match-contract Benchmark` → 83 passed.


## ADR-028 Static report website (`janus site`) and GitHub Pages
- **Date:** 2026-12-01
- **Status:** Accepted
- **Context:** The submission needs a report a first-time visitor (a hackathon judge) can read without any other doc, published on GitHub Pages, covering both calibrated pools on `main`. Constraints from the request: present existing data only (no new metrics, no hand-typed numbers), fully static and offline, deterministic, readable without JavaScript, light/dark, 375 px to wide desktop, accessible, under ~2 MB per page.
- **Decision:**
  - **One page per pool**, not one page with a switcher: `site/index.html` (pool 1, the main case) and `site/<chain>-<token0>-<token1>.html` (pool 2, `base-weth-vior.html`, the stress test). The pool switcher is a pair of plain links, so it works without JavaScript; a single page would have to show both pools' 13 sections stacked when scripts are off. Each page is complete on its own (≈0.5 MB and ≈0.4 MB); the cross-pool summary and the reproduce section appear on both.
  - **Data provenance.** `cli/site/data.ts` reads only committed JSON: `results.json`, `tearsheet.json`, the tape's `meta.json`, `tape.jsonl` and `checkpoints.json`, the calibration outputs (`calibration.json`, `fails.jsonl`, `twin-fails.jsonl`, `checkpoints.jsonl`) and the raw per-block exports. Derived for presentation only, and labelled: chart series thinned to ≤ 360 evenly spaced blocks per run; running sums for the cumulative charts (fees valued per block as `lpFeesValue`, arbitrage trades, the arbitrageur's token0 leg at the historical price, arbitrageur profit) whose end values equal the JSON metrics (asserted by the loader's sanity check and the tests); the pool-2 protocol-fee count (swaps whose directional protocol fee is non-zero, and whose recorded fee equals `dir + lp − dir·lp/1e6`, `ProtocolFeeLibrary.sol:17-23,38-45`, `Pool.sol:307`); the price change over the tape (Initialize vs last swap `sqrtPriceX96`); the strategy's share of active liquidity around the withdrawal block (baseline raw export).
  - **Presentation ratio.** Next to every token1-valued result: value ÷ the strategy's initial capital, `budget0·P_entry/1e18 + budget1`, where `P_entry` is the historical price at `benchFrom` from the raw export's entry record (the reference price the metrics use). Deltas use the baseline run's capital. Raw per-token amounts (fees collected per token, idle balances, the decomposition residual) are not converted. Labelled `RATIO` on the page ("not a metric, not a return").
  - **Verdict sentences are templates** over the JSON signs and sizes: "earned X more/less (hedged) … almost all of it after the withdrawal" only when the post-withdrawal delta has the full window's sign, is ≥ 90% of it and the pre-withdrawal delta is ≤ 10%; otherwise both segments are stated.
  - **Encoding.** Colour = hook (FixedFeeHook slate, CuratedRangeHook orange, StepFeeHook violet), dash = strategy (solid StaticRange, dashed BandRebalance), marker shape = hook, the same in every chart and legend; never colour alone. Numbers are formatted with bigint (no floats, no locale APIs).
  - **Offline and deterministic.** CSS and JS inline, system fonts, an inline `data:` favicon, chart data inline as JSON; no CDN, font, external script/style/image or runtime fetch. No clocks or randomness; the committed `site/` must equal a fresh build.
  - **Progressive enhancement.** Without JavaScript every section, table, segment panel and static SVG chart (with a text summary and a "How to read this chart" caption) is visible. The script adds the theme toggle (system → light → dark, remembered in `localStorage` inside try/catch), copy buttons, segment tabs, chart hover/keyboard tooltips with an `aria-live` readout, legend toggles and table-of-contents highlighting.
  - **Publishing.** `.github/workflows/pages.yml` on push to `main`: `npm ci`, `npm run janus -- site`, `git diff --exit-code -- site/`, then `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, `actions/deploy-pages@v5` (latest major tags from `git ls-remote`, 2026-12-01). No RPC, secrets or Foundry needed. Pages must be enabled by the repository owner (Source: GitHub Actions). `janus report` is unchanged.
- **Evidence:** `cli/test/site.test.ts` (10 tests): byte-identical builds and equality with the committed `site/`; no external resource (with a checker that is itself tested on eight kinds of external load); < 2 MB per page; one h1 and no skipped heading level; no hidden panels, six static charts with summaries per page; every `data-check` number (> 1,000 across both pages, including every metric, headline, identity value and their `RATIO`s) re-resolved from the JSON by an independent reader and compared within the displayed rounding; a mutation test showing a wrong last digit fails; the protocol-fee proof on pool 2 only; Uniscan links for pool 1 and BaseScan links for pool 2.
- **Consequences:** `cli/` changed, so both canonical tearsheet hashes change (ADR-022: the hash binds code content); no result, raw export or metric changes. Adding a pool means adding it to `DEFAULT_POOLS` in `cli/site/data.ts`.

## ADR-029 Base block time observed on the tape is ~0.2 s, not 2 s
- **Date:** 2026-12-01
- **Status:** Accepted (documentation correction; no code or config change)
- **Context:** Building the site's "history span" from block timestamps (source of truth, ADR-024) gave 1.06 days for pool 2, while ADR-025 states "span 475,746 blocks (~11 days)".
- **Finding:** pool 2's tape runs from block 62,635,829 (timestamp 1,795,717,541) to its last event at block 63,095,172 (timestamp 1,795,809,410): 459,343 blocks in 91,869 s, ≈ 0.2 s per block. ADR-025's "~11 days" divided the block span by `chains.base.blockTimeSec = 2`, which does not match these timestamps.
- **Decision:** the site reports durations from block timestamps only. ADR-025's "~11 days" should read "~1.1 days by block timestamps". `chains.ts` is not changed in this release: `blockTimeSec` only converts durations into block counts for the discovery window, the finality fallback and the ADR-008 span limit (for Base: 2,592,000 blocks, which at 0.2 s is ≈ 6 days rather than 60), and changing it would change engine configuration, which is out of scope for the website task. Strategy cooldowns are in blocks (300), so on Base they are ≈ 1 minute, not 10.
- **Consequences:** open item for after the submission: measure Base's block time from headers and update `chains.base.blockTimeSec` with an ADR. No replay, calibration or benchmark result depends on it.
