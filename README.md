> **Just want to see the results? [Open the live report](https://monarchy712.github.io/Janus/).**

# Janus

**Test a Uniswap v4 hook against real market history before you deploy it.**

Janus rebuilds a real, hookless Uniswap v4 pool on a fresh local PoolManager from its on-chain events, proves the
rebuild is exact (every swap, every checkpoint, no tolerances), and then replays the same event tape against a
dynamic-fee **twin** pool carrying your hook and an LP strategy. It reports what the hook would have changed for LPs,
with every number labelled by how much it can be trusted. It is a Foundry library plus a TypeScript CLI; it never
sends a transaction.

> **Read the [Assumptions and limitations](#assumptions-and-limitations) before quoting any result.** All benchmark
> numbers are counterfactual, and on this tape they are dominated by one regime.

## Use Janus with Claude Code

The repo ships a [Claude Code](https://code.claude.com) project skill (`.claude/skills/janus/`). It lets you use
Janus by asking in plain language instead of learning the CLI. Clone the repo and install the prerequisites from the
[Quickstart](#quickstart-from-a-clean-clone-no-rpc-needed). Then open Claude Code in the repo root (`claude`) and ask, for example:

- "Show me how Janus proves the rebuild is exact."
- "Benchmark the StepFeeHook example against the baseline and explain the result."
- "Can Janus test my hook?" (paste or point to the `.sol` file). It checks compatibility first, derives the
  permission flags, writes the config and runs the benchmark.
- "What does REANCHORING mean in my report?"

Type `/janus` to invoke the skill explicitly. It runs only the documented commands, never sends transactions or
handles keys, never prints the RPC URL from `.env`, stops if calibration has any FAIL, and quotes every number with
its label. Expected behaviour per prompt: [docs/SKILL_TESTS.md](docs/SKILL_TESTS.md).

## Evidence

Pool 1 (the main evidence): Uniswap v4 **HYPE/UNI, fee 0.25%, tick spacing 25, no hook** on Unichain
(PoolId `0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0`; why this pool: `docs/DECISIONS.md`
ADR-005). A second pool on Base, used as a protocol-fee stress test, is
[below](#second-pool-a-protocol-fee-stress-test-on-base).

| Check | Result | Where |
|---|---|---|
| Tape | 7,499 events (1 Initialize, 20 ModifyLiquidity, 7,478 Swap), blocks 63,992,330–65,033,626, every block hash checked; tapeHash `0x475c4ef2…966c` | `tapes/0x9189…/meta.json` |
| Hookless calibration | **7,478 / 7,478 swaps reproduced exactly**: EXACT_IN 6,673, EXACT_OUT 805, LIMIT 0, ZERO_MOVE 0, FAIL 0 | `reports/calibration/0x9189…/calibration.json` |
| Checkpoints | **15 / 15 match exactly** against on-chain StateView (slot0, liquidity, fee growth, 97 tick records, 30 bitmap words, 16 positions) | same |
| Determinism | two calibration runs → raw hash `0x2191f069…a311` both times | `test/Calibrate.t.sol` |
| FixedFeeHook twin | a dynamic-fee twin with a hook charging the historical fee reproduces the hookless replay exactly: 7,478 / 7,478 swaps, 15 / 15 checkpoints, same raw hash; only PoolId, hook address, gas and the stored `slot0.lpFee` differ | `test/Twin.t.sol`, ADR-010 |
| Arbitrage accounting | for every arbitrage trade, LPs' ex-fee loss = arbitrageur's net profit + fees paid, within stated rounding (max 3 wei per token over 4,018 arbitrage blocks in 5 runs, 0 violations) | ADR-019 |
| Reproducible report (R-01, E-01) | two full benchmark runs give the same canonical tearsheet hash, and so does a fresh clone with only the needed submodules, no RPC and no `.env`: **`0x371945ee…dfed`**. The hash binds code content, not the git commit, so docs-only commits do not change it | `reports/tearsheet.json`, ADR-018, ADR-021–023 |
| Tests | `forge test --no-match-contract Benchmark` → 83 passed (84 including the CLI-driven `BenchmarkTest`); `npm test` → 93 passed | CI |

## Quickstart (from a clean clone, no RPC needed)

Requires Foundry **1.9.0** (`foundryup --install v1.9.0`), Node **≥ 22.12** and git. The tape, checkpoints and
calibration are committed, so nothing below touches the network except fetching the code. Only three submodules are
needed (forge-std, v4-core, and v4-core's solmate), fetched shallowly at their pinned commits — about **1 minute**
here, instead of 16–18 minutes for a recursive clone that also pulls OpenZeppelin (ADR-023).

```bash
git clone https://github.com/Monarchy712/Janus.git janus && cd janus
git submodule update --init --depth 1 lib/forge-std lib/v4-core
git -C lib/v4-core submodule update --init --depth 1 lib/solmate
forge build --no-lint
forge test --no-match-contract Benchmark
npm ci
npm test
npm run janus -- tape verify --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0
npm run janus -- calibrate --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0
npm run janus -- benchmark --config janus.config.json
npm run janus -- report
npm run janus -- tape verify --tape tapes/0xa06fe0abc6419e4059e56db2c78ce38ebe941af0932e52213a2a95d1bbad52ea
npm run janus -- calibrate --tape tapes/0xa06fe0abc6419e4059e56db2c78ce38ebe941af0932e52213a2a95d1bbad52ea
npm run janus -- benchmark --config janus.base.config.json
npm run janus -- report --input reports/pool2/results.json --output reports/pool2/index.html
npm run janus -- site
```

After the submodules, `forge build` takes about 20 s, the Foundry tests about 15 s and the benchmark about 25 s.
`--no-lint` only skips Foundry 1.9.0's post-build style lints (about 2,300 lines of `warning[unsafe-typecast]`,
`calls-loop` and similar on every build, not errors); the compiled output and every hash are the same with plain
`forge build`.
Then open `site/index.html` (the website, both pools; it works straight from disk) or the plain reports
`reports/index.html` (pool 1) and `reports/pool2/index.html` (pool 2) in a browser (Linux: `xdg-open site/index.html`;
macOS: `open site/index.html`). Each `benchmark` prints
its canonical tearsheet hash (pool 1 `0x371945ee…dfed`, pool 2 `0x0bb42d1c…be0b`); run it twice, or in another clone
of the same code, and the hash is the same. Only the tearsheet files change
relative to the committed files (it records the current git commit as an informational field); `results.json` and
the raw exports come out byte-identical. A full `git clone --recurse-submodules` also works, just slower.

Building a tape for another pool needs an archive RPC in `.env` (`RPC_UNICHAIN=...`, see `.env.example`); see
[docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md).

## Benchmark your own hook

No Janus code changes are needed (ADR-020):

1. Put the hook in `examples/hooks/` (it is compiled with the project). It must work without hookData, return deltas
   or token balances of its own; see the compatibility matrix below. `examples/hooks/StepFeeHook.sol` is a complete
   example: a beforeSwap-only hook (flag `0x0080`, no allowlist) charging 2,000 pips below tick 25,800 and 3,500 above.
2. Add a run to `janus.config.json`:

```json
{
  "id": "step-static",
  "hook": { "name": "StepFeeHook", "artifact": "StepFeeHook.sol:StepFeeHook", "flags": "0x0080",
    "constructorArgs": { "types": ["address", "int24", "uint24", "uint24"], "values": ["$manager", "25800", "2000", "3500"] } },
  "strategy": "StaticRange", "strategyArgs": { "width": "250" }
}
```

   `flags` are the hook permission bits (the hook is deployed at an address with exactly those bits). Constructor
   values may use `$manager`, `$curator`, `$backgroundRouter`, `$strategyRouter` and `$routers`
   (= `[background, strategy]` routers, for allowlists); Janus fills in the real addresses at deploy time.
3. Keep a FixedFeeHook run with the same strategy in the config (the baseline), then run `benchmark` and `report`.
   Your hook appears in the headline as Δ vs that baseline.

## The website

[monarchy712.github.io/Janus](https://monarchy712.github.io/Janus/) is the report for a first-time reader: what Janus
is, the calibration proof, each hook against its baseline, charts, every metric with its label, the accounting check,
limitations, a glossary and how to reproduce every hash. `npm run janus -- site` builds it into `site/` — one
self-contained page per pool (`index.html` for HYPE/UNI, `base-weth-vior.html` for WETH/VIOR) — from the committed
results only (ADR-028):

- every number is read from the results, tearsheet, calibration, tape or raw-export JSON at build time;
  `cli/test/site.test.ts` re-reads that JSON independently and checks each displayed number within its rounding;
- next to each token result, its size as a percentage of the strategy's initial capital at the entry price
  (labelled `RATIO`: a presentation ratio, not a metric);
- no external requests (no CDN, fonts or runtime fetch; tested), works from `file://` and without JavaScript
  (scripts add tooltips, legend toggles, tabs, copy buttons and the theme toggle), light and dark, 375 px and up;
- deterministic: two builds are byte-identical and CI refuses a stale `site/`.

`.github/workflows/pages.yml` rebuilds and deploys it on every push to `main` once Pages is enabled
(Settings → Pages → Source: GitHub Actions).

| | |
|---|---|
| ![Top of the report: proof cards and how to read the page](docs/img/site-desktop-light.png) | ![Results in dark mode: Δ hedged LP PnL with its decomposition](docs/img/site-results-dark.png) |
| ![Pool 2: the protocol-fee proof on real data](docs/img/site-pool2-protocol-fee.png) | ![The report on a phone](docs/img/site-phone.png) |

## Reading the report

`reports/index.html`, the plain per-pool report that `npm run janus -- report` writes (static, no scripts, light and dark mode):

- **Labels banner** — every result is `counterfactual`, `orderFlowFixed`, `anchored`, and LVR is `REANCHORING`.
- **Prices** — each twin's price against the historical price, with the liquidity-withdrawal block marked.
- **Strategy liquidity** and **cumulative fees** per run.
- **Headline** — Δ hedged LP PnL (fees − LVR proxy) vs the FixedFeeHook run with the same strategy, decomposed
  into Δ fees and Δ LVR proxy, for the full window and before/after the withdrawal.
- **Where LVR comes from** — LVR proxy split into arbitrage, historical trades and strategy steps, plus the
  arbitrage accounting identity per run.
- **Metrics tables** — every metric with its unit and label: `EXACT` (counted or measured in the local EVM),
  `ESTIMATED` (modelled), `REANCHORING` (valued against the historical pool price).

The same numbers are in `reports/results.json`; `reports/tearsheet.json` binds them to the tape hash, hook and
strategy codehashes, compiler settings, config hash and git commit.

## Results on this tape

Full benchmark window (blocks 64,167,113–65,033,626), anchored mode, strategy budget = 10% of active liquidity at
entry. UNI at the historical price; all `counterfactual`, `orderFlowFixed`, LVR = `REANCHORING`.

| Run | LP fees | LVR proxy (of which arbitrage) | Hedged LP PnL | Δ vs FixedFeeHook, same strategy | Time in range |
|---|---:|---:|---:|---:|---:|
| FixedFeeHook + StaticRange | 32.875 | 44.375 (42.119) | −11.500 | — | 83.2% |
| FixedFeeHook + BandRebalance | 12.369 | 13.466 (11.165) | −1.096 | — | 100% |
| CuratedRangeHook + StaticRange | 53.435 | 52.984 (50.110) | +0.451 | **+11.952** (pre −0.014 / post +11.965) | 85.2% |
| CuratedRangeHook + BandRebalance | 35.515 | 32.204 (28.829) | +3.311 | **+4.407** (pre +0.056 / post +4.351) | 100% |
| StepFeeHook + StaticRange | 35.514 | 46.041 (43.732) | −10.526 | **+0.974** (pre −0.492 / post +1.466) | 84.4% |

"pre" / "post" = before / after the ~91% background-liquidity withdrawal at block 64,238,616. Almost the whole
difference comes from after it (see limitations). CuratedRangeHook's higher fees lower the arbitrageur's *net* profit
but widen the no-arbitrage band, so LPs' gross ex-fee loss (the LVR proxy) rises; most of it comes back as fees
(ADR-019).

## Second pool: a protocol-fee stress test on Base

Uniswap v4 **WETH/VIOR, fee 0.01%, tick spacing 1, no hook** on Base (PoolId
`0xa06fe0abc6419e4059e56db2c78ce38ebe941af0932e52213a2a95d1bbad52ea`; ADR-025). It is the only pool initialized in
the Base discovery window (2,592,000 blocks, nominally 60 days; ≈6 days at the observed block time, ADR-029) that
meets every rule **and** has swaps under a real, non-zero protocol fee
(`0x019019` = 25 pips each direction, set at event 25).

**Read it as a stress test, not a representative market.** It is a freshly launched memecoin pair (VIOR is not a
well-known token), all liquidity is one single-sided LP position added at launch, and the price falls ~93% over the
tape. It is here because it is the only pool in reach that exercises protocol-fee replay on real data; the replay
results below (exact calibration, exact twin) are the point, and the LP-strategy numbers say little about other pools.

| Check | Result |
|---|---|
| Tape | 2,712 events (1 Initialize, 1 ModifyLiquidity, 2,709 Swap, 1 ProtocolFeeUpdated), blocks 62,635,829–63,113,253; tapeHash `0x8d91e327…61b9`; verified offline and against the Base RPC |
| Hookless calibration | **2,709 / 2,709 exact** (EXACT_IN 2,709, FAIL 0), 6 / 6 checkpoints incl. `protocolFee`, raw hash `0xbec8aef1…99f1`, two runs identical |
| Protocol-fee replay | **2,686 swaps executed under the protocol fee** (1,469 zeroForOne, 1,217 oneForZero); every Swap `fee` field = 125 = 25 + 100 − ⌊25·100/1e6⌋ (combined fee, `Pool.sol:307`) |
| FixedFeeHook twin | 2,709 / 2,709 identical incl. the combined fee, 6 / 6 checkpoints, same raw hash |
| Benchmark | parameters derived by code from pre-benchmark swaps (`npm run janus -- params`, ADR-027): k = 2, EWMA_ref 143,588,817, width 1,537, margin 1,117; each run twice, byte-identical; canonical hash `0x0bb42d1c…be0b` (`reports/pool2/tearsheet.json`) |

Blocks 62,853,800–63,113,253, anchored, budget 10% of active liquidity (≈0.226 WETH + 2.42M VIOR). VIOR at the
historical price; arbitrage fees split between LPs and the protocol (ADR-026).

| Run | LP fees | LVR proxy (of which arbitrage) | Hedged LP PnL | Δ vs FixedFeeHook | In range | Arb fees to LPs / protocol | Identity violations |
|---|---:|---:|---:|---:|---:|---:|---:|
| FixedFeeHook + StaticRange | 9,630 | 1,309,670 (9,671) | −1,300,040 | — | 34.5% | 8,530 / 2,132 | 0 |
| FixedFeeHook + BandRebalance | 2,912 | 387,031 (1,615) | −384,119 | — | 100% | 2,190 / 548 | 0 |
| CuratedRangeHook + StaticRange | 2,264 | 1,311,687 (9,845) | −1,309,422 | **−9,382** | 34.5% | 2,725 / 2,289 | 0 |
| CuratedRangeHook + BandRebalance | 632 | 385,719 (1,608) | −385,087 | **−968** | 100% | 631 / 627 | 0 |

Here the LVR proxy is almost entirely the falling launch price (historical trades), and after the benchmark start
the volatility EWMA sits below its pre-benchmark median, so CuratedRangeHook mostly charges its minimum (20 pips) and
earns less than the fixed 100.

**Cross-pool finding.** The same CuratedRangeHook rules, applied to each pool's own pre-benchmark data, **helped LPs on
pool 1** (+11.952 UNI with StaticRange, +4.407 with BandRebalance, almost all after the withdrawal) and **hurt them on
pool 2** (−9,382 and −968 VIOR). A volatility fee calibrated on the past pays off only if volatility after entry stays
near what it was before; on pool 2 it fell, so the hook charged its minimum. Neither result generalises on its own.

Reproduce: `npm run janus -- calibrate --tape tapes/0xa06fe0ab…52ea`, then
`npm run janus -- benchmark --config janus.base.config.json` and
`npm run janus -- report --input reports/pool2/results.json --output reports/pool2/index.html`.

## Architecture

```mermaid
flowchart LR
  subgraph TS["TypeScript CLI (viem, read-only RPC)"]
    V["pool validate / discover"] --> TB["tape build"]
    TB --> CP["checkpoints build"]
  end
  TB --> TAPE[("tapes/&lt;poolId&gt;: tape.jsonl, tape.bin.NNN, meta.json")]
  CP --> CK[("checkpoints/NNN.bin")]
  subgraph SOL["Foundry replay (local EVM, fresh PoolManager)"]
    CAL["CALIBRATE: hookless, swap classifier"] --> SW[("swaps.jsonl")]
    TW["TWIN: dynamic-fee key + hook, anchoring arbitrageur, strategy runner"]
  end
  TAPE --> CAL
  CK --> CAL
  SW --> TW
  TAPE --> TW
  TW --> RAW[("reports/raw/&lt;tape&gt;/&lt;run&gt;.jsonl")]
  subgraph OUT["TypeScript metrics (bigint)"]
    M["benchmark: metrics, headline, tearsheet"] --> R["report: index.html"]
  end
  RAW --> M
```

Per tape block the replay applies the historical events in (block, tx, log) order, compares checkpoints, runs the
anchoring arbitrageur, then calls the strategy once — strategies never see future data.

## Assumptions and limitations

- **orderFlowFixed.** Traders replay their historical sizes whatever fee the hook charges. Fee-raising hooks are
  therefore overstated: in reality some flow would leave.
- **Anchored residual arbitrageur.** After each block's historical events, a modelled arbitrageur swaps the twin back
  to the edge of the no-arbitrage band around the historical end-of-block pool price. Its trades are not historical;
  turning it off (`"anchored": false`) gives orderFlowFixed-only runs.
- **LVR is a proxy.** It is measured against the historical *pool* price on this tape (label `REANCHORING`), not a
  CEX price; no external reference price is used. The arbitrageur's profit is a diagnostic and is never added to LVR.
- **One regime dominates.** At block 64,238,616 the dominant LP withdrew ~91% of the pool's liquidity; afterwards the
  benchmark strategy (sized at 10% of active liquidity at entry) is most of the pool. Results are reported for the
  full window and both segments; before the withdrawal the hooks differ by less than 0.5 UNI.
- **BandRebalance idle capital.** Strategies never swap inventory; BandRebalance drifts into one-sided idle balances
  (48–59% of its value idle on average).
- **Gas is not priced in tokens.** Gas is reported in local-EVM gas units (relative to the FixedFeeHook baseline);
  `gasPriceWei` in the config is an assumption used only for `rebalanceCostWei`.
- **Two pools, two chains.** HYPE/UNI on Unichain and WETH/VIOR on Base (`--chain`, ADR-024). Tapes start at the
  pool's Initialize; both RPCs limit history (Unichain: 1,000-block logs; Base: archive only for ~60 days, 50,000-block
  logs), so pools must be younger than 5,200,000 blocks on Unichain (~60 days) and 2,592,000 blocks on Base (≈6 days
  at the observed block time, ADR-029) (ADR-008). Pool 2 is a thin launch pool with a non-well-known token.
- **Protocol-fee replay is proven on real data** (pool 2: 2,686 swaps under a directional protocol fee, exact). The
  real tapes exercise EXACT_IN and EXACT_OUT only (LIMIT 0, ZERO_MOVE 0 in both histograms); LIMIT and ZERO_MOVE
  classification and Donate replay are still proven only by synthetic tests.
- **Base block time.** Pool 2's block timestamps show ~0.2 s per block, not the 2 s assumed in `cli/lib/chains.ts`, so
  its tape covers ~1.1 days (not ~11) and Base durations converted to blocks (the 60-day discovery window, 300-block
  cooldowns) are ~10× shorter in time than stated. No replay or benchmark result depends on it (ADR-029).
- **Two parameter rules are new for pool 2 (ADR-027).** k is rounded to an integer because the hook takes an integer:
  pool 2's raw value is 1.65, so k = 2, a coarse step (each tick of EWMA moves the fee by 2 pips on a 100-pip base).
  The BandRebalance width has a data-derived floor, max(10·tickSpacing, pre-benchmark p99 excursion within the
  cooldown), because 10·tickSpacing gives a 10-tick range on pool 2 and a negative margin; on pool 1 the old rule
  still binds, so pool 1's parameters are unchanged.
- **The tearsheet hash binds code content** (source, test, config and tape trees plus the submodule pins), not the git
  commit: docs-only commits keep it, any code or config change — committed or not — changes it (ADR-022).
- **Hook compatibility:**

| Hook feature | Status |
|---|---|
| beforeSwap fee override on a dynamic-fee pool | supported, tested (FixedFeeHook, CuratedRangeHook, StepFeeHook) |
| afterSwap reading pool state | supported, tested (CuratedRangeHook) |
| beforeAddLiquidity router allowlist | supported, tested (allowlist gets the background and strategy routers) |
| no beforeAddLiquidity / no allowlist | supported, tested (StepFeeHook) |
| optional `currentFee()` view | used by the arbitrageur if present; otherwise the last swap's fee |
| beforeInitialize / afterInitialize, remove-liquidity and donate hooks | not tested |
| return deltas (`*ReturnDelta` flags) | not supported |
| hookData, signatures, tx.origin logic | not supported (Janus passes empty hookData) |
| hooks holding tokens, async settlement, calls to external protocols | not supported |
| imports from v4-periphery (`BaseHook`) or OpenZeppelin | does not compile as-is: only `v4-core/`, `solmate/` and `forge-std/` are remapped (ADR-023); port the hook to implement the `IHooks` functions directly, like `examples/hooks/StepFeeHook.sol` |

Not implemented: packaging as a forge-installable library (`JanusTest.sol`), a curated-only background-liquidity
counterfactual, an external reference-price CSV, and trace validation (cut in ADR-002).

## Repository

`src/` replay engine, hooks, strategies · `examples/hooks/` bring-your-own hooks · `test/` Foundry tests (calibration,
twin, matrix, benchmark entry) · `cli/` TypeScript CLI and metrics · `tapes/` committed tapes (both pools and the
synthetic fixture) · `reports/` calibration,
raw exports, results, tearsheet, HTML · `site/` the website (ADR-028) · `docs/` specs, decisions (ADR-000…029),
developer guide, demo script, screenshots (`docs/img/`).

License: MIT for Janus code; Uniswap v4-core files under BUSL-1.1 are compiled only for local tests (see `NOTICE.md`).
