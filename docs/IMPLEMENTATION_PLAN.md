**Critical path:** P0 → P1-T1 → P1-T2 → P2 → P3 (go/no-go on Nov 29) → P4-T1 → P5 → P6 → P7 → P8.

| Phase | Dates |
|---|---|
| P0 Setup | Nov 27 |
| P1 Pool selection and tape | Nov 27 (P1-T1); Nov 28 (P1-T2/T3, a few checkpoints) |
| P2 Replay infrastructure | Nov 28 |
| P3 Calibration | Nov 29 (GO/NO-GO at end of Nov 29) |
| P4 Hooks | Nov 30 |
| P5 Strategies | Nov 30 (P5-T1 + StaticRange); Dec 1 (BandRebalance) |
| P6 Metrics | Dec 1 |
| P7 CLI and reports | Dec 1 (JSON tearsheet, simple HTML) |
| P8 Final validation and submission | Dec 2 (README, demo video, clean-clone run); Dec 3 buffer and submission only (deadline 11:59 pm PST, Dec 3) |

Schedule and cuts revised by ADR-002; spec clarifications in ADR-003 (docs/DECISIONS.md).

Each task below gives the objective, files, implementation, commands, tests, acceptance, failure cases, debugging and definition of done. Unless stated, the prerequisite is the previous task, the dependency is the pinned stack, and no existing files are modified.

**P0-T1 Repository and toolchain**
- Files: config files, CLAUDE.md, TASKS.md, DECISIONS.md.
- Steps: `foundryup --install v1.9.0`, then create foundry.toml, src/ and test/ by hand (no `forge init`, ADR-003 #31).
- Check: `forge --version`; a placeholder test passes.
- Done when `forge build` is green.
- If it fails: wrong forge version; check `which forge`.
- Record the toolchain version in ADR-001, together with the pins (ADR-003 #32).

**P0-T2 Pin dependencies**
- Run `forge install foundry-rs/forge-std@v1.14.0 Uniswap/v4-core@v4.0.0`.
- Record `git -C lib/v4-core rev-parse HEAD` (expect `e50237c4…`) and the vendored solmate commit.
- Create remappings.txt and NOTICE.md. NOTICE.md quotes the BUSL "Parameters" block verbatim and links the full licence file; per-file SPDX headers are listed from grep (ADR-003 #33).
- Write `test/unit/Smoke.t.sol`: deploy PoolManager, initialise a mock pool, add liquidity once and swap once using `src/test/PoolSwapTest.sol`.
- If `IPoolManager.SwapParams` is missing, the pin is wrong. Check with `grep -rn "struct SwapParams" lib/v4-core/src`.
- Done: ADR-001 records the pins.

**P0-T3 TypeScript scaffold**
- Files: package.json, tsconfig, `cli/index.ts`, vitest config, CI workflow.
- Check: `npm ci && npm test`.
- Done when CI runs both stacks green.

**P1-T1 Pool validation and RPC probe**
- Probe the RPC for archive `eth_call` at the Initialize block, the maximum `eth_getLogs` range, and debug support.
- Tests: U-02 plus a unit test against a mock transport.
- Output: `validation.json`.
- Candidates (ADR-002): primary `0xbd0f3a7cf4cf5f48ebe850474c8c0012fa5fe893ab811a8b8743a52b83aa8939`, backup `0x77ea9d2be50eb3e82b62db928a1bcc573064dd2a14f5026847e755518c8659c9`. Not a candidate: `0x53b06f1bb8b622cc4b7dbd9bc9f4a34788034bc48702cd2af4135b48444d5b24`.
- Acceptance: every check passes for candidate 1, or else candidate 2, with a total swap count since Initialize between 2,000 and 30,000 (preferred). If both exceed the range, add a discovery mode (recent Initialize events, hooks == 0, ERC20/ERC20, static fee; count swaps per pool) and propose candidates. Never choose a pool without showing its validation output.
- If it fails: usually range caps or a non-zero hooks address. Print the raw Initialize log.
- Done: an ADR records the chosen pool.

**P1-T2 Tape builder**
- Implement range halving, backoff, caching, the range ledger, block-hash checks and binary chunks.
- Tests: U-01, U-06, and sort/dedupe on shuffled fixtures.
- Acceptance: `tape verify` reproduces the hash and event counts.
- Done: a sample tape is committed.

**P1-T3 Checkpoints**
- Acceptance: StateView reads succeed at 3 historical blocks, or the command exits with code 3 and a clear message.

**P2-T1 ReplayRouter**
- Tests: U-05, V-01.
- Common failures: CurrencyNotSettled (wrong sync order) and ManagerLocked. Debug with `-vvvv`.

**P2-T2 TapeReader**
- Test: a fixture encoded in TypeScript decodes identically in Solidity.
- Common failure: tuple field order mismatch.

**P2-T3 Hookless TapeReplay with naive exact-input swaps**
- Tests: I-01, I-02, U-04.
- Done when the sample tape replays end to end, with FAILs reported (not yet fixed).

**P3-T1 Classifier**
- Write tests with synthetic swaps of each class, generated locally from known parameters.

**P3-T2 Full calibration**
- Acceptance: I-03, I-06, D-01 and R-01 all green.
- Debugging: dump the first FAIL's pre-swap state, compare it with StateView at the previous block, and bisect between checkpoints.
- **Go/no-go decision at end of day, Nov 29.**

**P3-T3 Trace validation (optional):** test T-01. CUT (ADR-002).

**P4-T1 FixedFeeHook**
- First write a test that proves how `getInitialLPFee` and the event `fee` field behave on a dynamic-fee key.
- Tests: U-07, I-07, D-02.
- Common failures: HookAddressNotValid, InvalidHookResponse.

**P4-T2 CuratedRangeHook**
- Tests: I-08, plus gating tests (a rejected add reverts with HookCallFailed wrapping NotAllowed).

**P5-T1 IStrategy, runner and Ledger:** tests V-02 to V-04. The invariant suite is cut (ADR-002); V-01 and V-02 stay as plain assertions.

**P5-T2 StaticRange and BandRebalance:** tests U-08, I-09.

**P6-T1 Raw export:** `vm.writeLine` output plus a schema test.

**P6-T2 Metrics:** test U-09 and labels on every metric. The reference-price CSV loader is cut (ADR-002): the reference is the historical pool price from the tape, LVR-type metrics are labelled REANCHORING, and markout horizons are in blocks.

**P7-T1 Benchmark command:** run forge via `child_process.spawn('forge', [...], {env})` and write `results.json`. Includes `src/JanusTest.sol` and `test/Benchmark.t.sol` (ADR-003).

**P7-T2 Tearsheet and HTML:** validate with Ajv, compute the canonical hash, render inline SVG, then pass R-01.

**P8 Final validation:** E-01, P-01 to P-03 (P-04, the 10k-swap test, is cut by ADR-002), README, demo video, Tally submission.

**Fallback if calibration is NO-GO (ADR-002, Nov 29).** Do not switch frameworks. Ship the real-pool calibration report showing exactly which swaps fail and why, and run the benchmark on the calibrated prefix of the tape (all events before the first FAIL), clearly labelled.

**~~Fallback "MVP C"~~ — CUT by ADR-002; kept for reference only.**
- Build an Arena `HistoricalFeed` that replays the recorded `sqrtPriceX96` path from our tape.
- Arena's arbitrageur trades against the hooked pool, using our hooks unchanged and the strategies ported to Arena's `Strategy` trait.
- Reuse the metrics and tearsheet code, labelled `referencePriceEndogenous: true` and `orderFlow: "synthetic-arbitrage"`.
- What we know about Arena's internals comes only from its README, so spend the first 2 hours of the fallback verifying it.

**What to cut first if time runs short, in order:** (items 1–4 are already cut by ADR-002)
1. Anchored mode (never part of the MVP).
2. Trace validation.
3. The 10k-swap performance test.
4. HTML polish.
5. BandRebalance's cooldown.
6. The EWMA fee in CuratedRangeHook (fall back to a fixed fee).
7. The second strategy.

**Templates.**
- TASKS.md: `- [ ] ID — owner — started — done — evidence (command + output)`.
- DECISIONS.md: `## ADR-NNN Title — Date — Status — Context — Decision — Evidence (file@commit) — Consequences`.
