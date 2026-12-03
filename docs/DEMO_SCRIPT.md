# Demo script (3 minutes)

Prepare beforehand (not shown live): the website open in a browser — <https://monarchy712.github.io/Janus/>, or
`site/index.html` straight from disk after `npm run janus -- site` — and a terminal in the repo root, pre-warmed with
the checklist below. Every command below finishes in seconds (calibrate ≈ 9 s, benchmark ≈ 25 s); no RPC and no
`.env` are needed. Section numbers refer to the website's table of contents.

## Before you record

Measured on 2026-12-01 in a fresh clone with no `.env` and no RPC variables: clone ≈ 18 s, submodules ≈ 31 s,
`npm ci` ≈ 3 s, cold `forge build` ≈ 22 s (solc 0.8.26 already installed), calibrate ≈ 9 s, benchmark ≈ 25 s (pool 2:
≈ 4 s and ≈ 11 s). Do all of this off camera, so nothing compiles or installs while recording:

```bash
git clone https://github.com/Monarchy712/Janus.git ~/janus-demo && cd ~/janus-demo
git submodule update --init --depth 1 lib/forge-std lib/v4-core
git -C lib/v4-core submodule update --init --depth 1 lib/solmate
npm ci --no-fund --no-audit
forge build --no-lint
npm run janus -- calibrate --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0
npm run janus -- benchmark --config janus.config.json
npm run janus -- site
git checkout -- reports site
git status --short
```

- The last command must print nothing. `benchmark` rewrites only the informational `gitCommit` in
  `reports/tearsheet.json`; `git checkout -- reports site` restores it. Run that again after recording.
- Record from this separate clone, not your working copy: the demo then cannot touch your files, and no `.env` exists
  there to show by accident. Clone under your home directory, not `/tmp`: Ubuntu's default Firefox is a snap with its
  own private `/tmp`, so `file://` pages under `/tmp` may not open (`google-chrome site/index.html` works from anywhere).
- Use `forge build --no-lint` on camera, if at all. Plain `forge build` prints about 2,300 lines of forge-lint warnings
  (`unsafe-typecast`, `calls-loop`, …), even when nothing recompiles. They are style lints, not errors, and the hashes
  are the same either way.
- If you tried the skill's "own hook" flow in this clone, clean it up first (`.claude/skills/janus/SKILL.md`, "Clean
  up after a test"): a leftover file in `examples/hooks/` changes the benchmark's canonical hash.
- Optional: `npm run -s janus -- …` hides npm's two-line `> janus@0.1.0 janus` banner. Each live command also prints
  JSON log lines on stderr (`calibrate.forge`, one `benchmark.forge` per run); that is expected.
- Each command now ends with a one-line conclusion on stderr, only when it runs in a terminal (not when piped, in CI or
  in tests; stdout is unchanged). Point at it on camera, for example
  `✔ Calibration passed: 7,478 of 7,478 swaps reproduced exactly, 15/15 checkpoints match.` and
  `✔ Benchmark done: CuratedRangeHook +11.95 UNI hedged vs FixedFeeHook, both StaticRange (estimate, REANCHORING).`
- The explorer links on the site (Uniscan, BaseScan) can show a Cloudflare "Just a moment…" check the first time.
  Click one before recording, or avoid clicking them on camera.

## Script

| Time | Step | Show | Point at | Say (one line) |
|---|---|---|---|---|
| 0:00 | 1. The problem | site header | the tagline, the two pool cards (main case, stress test) | "Hook authors ship without knowing how their hook would have done on real flow — simulators use made-up prices, and fork replays can't swap the hook in." |
| 0:15 | 2. What Janus is | 02 Start here, 03 How Janus works | the three proof cards (7,478 / 7,478 swaps, 15 / 15 checkpoints, 1 hash from 2 runs); the 4-step flow | "Janus downloads a real pool's whole history, rebuilds the pool on a fresh local Uniswap v4, proves the rebuild exact, then replays the same history with your hook." |
| 0:35 | 3. The proof | 05 Calibration proof; optionally `npm run janus -- calibrate --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0` | mode histogram (EXACT_IN 6,673, EXACT_OUT 805, FAIL 0), "Show all 15 checkpoints", the FixedFeeHook equivalence callout | "Every swap and every on-chain checkpoint matches with no tolerance, and a twin running FixedFeeHook ends on the same hash — so any difference later comes from the hook, not the harness." |
| 1:00 | 4. The result | 07 Results, CuratedRangeHook + StaticRange card | +11.952 UNI (+0.87% of initial capital), the decomposition bars, then the "Before withdrawal" / "After withdrawal" tabs (−0.014 vs +11.965) and the whale-withdrawal callout | "The volatility fee earns more in fees than it adds in LVR — but almost all of it comes after the dominant LP withdrew, so we always show both regimes." |
| 1:30 | 5. Read the charts | 08 Charts | hover the price chart (twins on the real price band), toggle runs in the fees legend, the arbitrage panels | "Same colour per hook, same line style per strategy, everywhere; every total in the captions equals a metric in the table." |
| 1:50 | 6. Same hook, two markets | 02 "Same hook, two markets" table; switch to pool 2 and open 05 | +11.952 UNI on pool 1 vs −9,382 VIOR on pool 2; on pool 2, the protocol-fee proof (2,686 swaps under the protocol fee, every fee field = 125 pips) | "The same hook helps on one pool and hurts on another — that is why you test against real history. And pool 2 proves protocol-fee replay on real data." |
| 2:20 | 7. Bring your own hook and reproduce | 14 Try your own hook, then 13 Reproduce and verify; optionally `npm run janus -- benchmark --config janus.config.json` (about 25 s) | the StepFeeHook config block; the copyable commands and expected hashes | "A new hook is one Solidity file and one config entry, and anyone can rebuild every number here and get the same hash: 0x4e3e…59e0 for pool 1." |
| 2:45 | 8. Limitations | 11 Assumptions and limitations | the first four items | "Order flow is fixed, an arbitrageur re-anchors the price, and LVR is measured against the real pool's price — counterfactuals with labels, not forecasts." |

The full benchmark prints the canonical hashes recorded in the tearsheets — pool 1
`0x4e3e97e87cb27ee34cc742f3579684598e072dd7eb1ac8cf1a6c033f449a59e0` (`reports/tearsheet.json`), pool 2
`0x4ebe2ecef87679e818613246acc8819f2d8abd55f79136f3a2170ac64db17cbf` (`reports/pool2/tearsheet.json`,
`--config janus.base.config.json`) — and the hash binds the code, so it does not depend on the commit or the machine.

## Screenshots

In `docs/img/` (headless Chrome, from the committed `site/`):

1. `site-desktop-light.png` — header, pool switcher, proof cards, "How to read this page in 30 seconds".
2. `site-results-dark.png` — Results in dark mode: the whale-withdrawal callout and the CuratedRangeHook card.
3. `site-pool2-protocol-fee.png` — pool 2's protocol-fee proof.
4. `site-phone.png` — the top of the page at 390 px.
