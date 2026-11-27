# Janus

**Test a Uniswap v4 hook against real market history before you deploy it.**

Janus rebuilds a real, hookless Uniswap v4 pool on a fresh local PoolManager from its on-chain events, proves the
rebuild is exact (every swap, every checkpoint, no tolerances), and then replays the same event tape against a
dynamic-fee **twin** pool carrying your hook and an LP strategy. It reports what the hook would have changed for LPs,
with every number labelled by how much it can be trusted. It is a Foundry library plus a TypeScript CLI; it never
sends a transaction.

> **Read the [Assumptions and limitations](#assumptions-and-limitations) before quoting any result.** All benchmark
> numbers are counterfactual, and on this tape they are dominated by one regime.

## Evidence

All on one real pool: Uniswap v4 **HYPE/UNI, fee 0.25%, tick spacing 25, no hook** on Unichain
(PoolId `0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0`; why this pool: `docs/DECISIONS.md`
ADR-005).

| Check | Result | Where |
|---|---|---|
| Tape | 7,499 events (1 Initialize, 20 ModifyLiquidity, 7,478 Swap), blocks 63,992,330–65,033,626, every block hash checked; tapeHash `0x475c4ef2…966c` | `tapes/0x9189…/meta.json` |
| Hookless calibration | **7,478 / 7,478 swaps reproduced exactly**: EXACT_IN 6,673, EXACT_OUT 805, LIMIT 0, ZERO_MOVE 0, FAIL 0 | `reports/calibration/0x9189…/calibration.json` |
| Checkpoints | **15 / 15 match exactly** against on-chain StateView (slot0, liquidity, fee growth, 97 tick records, 30 bitmap words, 16 positions) | same |
| Determinism | two calibration runs → raw hash `0x2191f069…a311` both times | `test/Calibrate.t.sol` |
| FixedFeeHook twin | a dynamic-fee twin with a hook charging the historical fee reproduces the hookless replay exactly: 7,478 / 7,478 swaps, 15 / 15 checkpoints, same raw hash; only PoolId, hook address, gas and the stored `slot0.lpFee` differ | `test/Twin.t.sol`, ADR-010 |
| Arbitrage accounting | for every arbitrage trade, LPs' ex-fee loss = arbitrageur's net profit + fees paid, within stated rounding (max 3 wei per token over 3,224 arbitrage blocks, 0 violations) | ADR-019 |
| Reproducible report (R-01, E-01) | two full benchmark runs give the same canonical tearsheet hash, and so does a fresh clone with only the needed submodules, no RPC and no `.env`: **`0xc7706c0c…94c8`**. The hash binds code content, not the git commit, so docs-only commits do not change it | `reports/tearsheet.json`, ADR-018, ADR-021–023 |
| Tests | `forge test --no-match-contract Benchmark` → 81 passed (82 including the CLI-driven `BenchmarkTest`); `npm test` → 67 passed | CI |

## Quickstart (from a clean clone, no RPC needed)

Requires Foundry **1.9.0** (`foundryup --install v1.9.0`), Node **≥ 22.12** and git. The tape, checkpoints and
calibration are committed, so nothing below touches the network except fetching the code. Only three submodules are
needed (forge-std, v4-core, and v4-core's solmate), fetched shallowly at their pinned commits — about **1 minute**
here, instead of 16–18 minutes for a recursive clone that also pulls OpenZeppelin (ADR-023).

```bash
git clone <repo-url> janus && cd janus
git submodule update --init --depth 1 lib/forge-std lib/v4-core
git -C lib/v4-core submodule update --init --depth 1 lib/solmate
forge build
forge test --no-match-contract Benchmark
npm ci
npm test
npm run janus -- tape verify --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0
npm run janus -- calibrate --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0
npm run janus -- benchmark --config janus.config.json
npm run janus -- report
```

After the submodules, `forge build` takes about 20 s, the Foundry tests about 15 s and the benchmark about 25 s.
Then open `reports/index.html` in a browser. `benchmark` prints the canonical tearsheet hash (`0xc7706c0c…94c8`);
run it twice, or in another clone of the same code, and the hash is the same. Only `reports/tearsheet.json` changes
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

## Reading the report

`reports/index.html` (static, no scripts, light and dark mode):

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
- **Single pool, single chain.** One hookless HYPE/UNI pool on Unichain. Tapes start at the pool's Initialize; with
  the RPC used here (1,000-block log limit, per-IP rate limit) pool selection required a history of at most ~60 days
  (ADR-008).
- **Proven only on synthetic data.** The real tape exercises EXACT_IN and EXACT_OUT swaps only. LIMIT and ZERO_MOVE
  classification, Donate and ProtocolFeeUpdated replay are proven by synthetic tests, not on chain data.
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

Not implemented: packaging as a forge-installable library (`JanusTest.sol`), a curated-only background-liquidity
counterfactual, an external reference-price CSV, and trace validation (cut in ADR-002).

## Repository

`src/` replay engine, hooks, strategies · `examples/hooks/` bring-your-own hooks · `test/` Foundry tests (calibration,
twin, matrix, benchmark entry) · `cli/` TypeScript CLI and metrics · `tapes/` committed tape · `reports/` calibration,
raw exports, results, tearsheet, HTML · `docs/` specs, decisions (ADR-000…020), developer guide, demo script.

License: MIT for Janus code; Uniswap v4-core files under BUSL-1.1 are compiled only for local tests (see `NOTICE.md`).
