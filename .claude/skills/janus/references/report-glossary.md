# Reading a Janus report: labels, metrics, limitations

Read this when the user asks what a number, label or section of `reports/index.html`, `site/index.html`,
`results.json` or `tearsheet.json` means. Sources: `cli/metrics/compute.ts`, `docs/METRICS_SPEC.md`,
`cli/site/page.ts` (label tooltips, glossary), README "Assumptions and limitations", ADR-010/015/019/022/026.

## Where the numbers are

| File | Content |
|---|---|
| `reports/results.json` (pool 2: `reports/pool2/results.json`) | `runs[]` with `labels`, `bindings`, `metrics.{full,preWithdrawal,postWithdrawal}`, `arbAccountingIdentity`; and `headlines[]` |
| `reports/tearsheet.json` | schema `janus.tearsheet/0.1`, the same numbers bound to tape hash, hook/strategy codehashes, compiler settings, config hash and `tool.codeBinding`; `hashes.canonicalTearsheetHash` |
| `reports/calibration/<tape>/calibration.json` | the proof: `modeHistogram`, `failReasons`, `checkpointsCompared`, `checkpointMismatches`, `rawHash` |
| `reports/index.html`, `site/index.html` | rendered views of the above |

Every metric is `{ "value": "<decimal string>", "unit": "...", "label": "..." }`. Token values are in wei of the
named token (both pool-1 tokens, HYPE and UNI, have 18 decimals; check `tapes/<id>/meta.json` → `tokens` for others).
Values in "token1 wei (UNI)" are converted at the pool's own historical price.

## Per-metric labels

| Label | Meaning in plain language | How to talk about it |
|---|---|---|
| **EXACT** | Counted or measured exactly in the local replay; no model involved (fees in each token, gas, time in range, rebalance count, reverts) | "Janus measured X" |
| **ESTIMATED** | Modelled; depends on a stated assumption such as the valuation price or the configured gas price (net PnL, IL vs HODL, markouts, missed fees, idle share, rebalance cost in wei) | "Janus estimates X, assuming …" |
| **REANCHORING** | Valued against the real pool's own historical price, not an external market price. LVR here is a **proxy** ("re-anchoring cost"), not true LVR | "a proxy, valued at the pool's own price" |
| **RATIO** | Website only. A token amount divided by the strategy's initial capital at entry. Not a metric, not a return | "for scale only" |

Never round an ESTIMATED or REANCHORING number into a claim of fact ("the hook earns 0.97 UNI more"). Say "on this
tape, under these assumptions, Δ hedged LP PnL was +0.974 UNI (REANCHORING)".

## Run labels (every run carries them)

| Label | Meaning |
|---|---|
| `counterfactual: true` | The hook was never deployed on the real pool. This is what *would* have happened in a replay, not what happened |
| `orderFlowFixed: true` | Historical traders replay their exact historical sizes whatever fee the hook charges. In reality some flow would leave a pool with higher fees, so **fee-raising hooks are overstated** |
| `anchored: true` | After each block's historical events, a modelled arbitrageur trades the twin back to the edge of the no-arbitrage band around the historical end-of-block price (ADR-015). Its trades are not historical. `false` = orderFlowFixed-only |
| `backgroundLiquidityExogenous: true` | Historical LPs add and remove exactly as they did on-chain. They don't react to the hook |
| `referencePriceEndogenous: true` | The reference price is the pool's own historical price (no CEX/oracle price), hence REANCHORING |

## Metrics (`metrics.<segment>`)

| Key | Label | Plain meaning |
|---|---|---|
| `lpFees0`, `lpFees1` | EXACT | fees earned by the benchmarked LP, per token (collected + uncollected) |
| `lpFeesValue` | REANCHORING | those fees valued in token1 at the historical price |
| `lvrProxy` | REANCHORING | LP's ex-fee loss from trading against stale prices, measured against the pool's own price |
| `lvrFromHistoricalTrades` / `lvrFromArbitrage` / `lvrFromStrategySteps` | REANCHORING | the LVR proxy split by stage: historical swaps, the anchoring arbitrageur, the strategy's own moves |
| `lvrDecompositionResidual` | EXACT | LVR proxy − sum of the three parts (integer rounding only) |
| `hedgedLpPnl` | REANCHORING | `lpFeesValue − lvrProxy`: did fees pay for the loss to arbitrage? Price direction removed |
| `netLpPnl` | ESTIMATED | final value + idle + fees − initial capital (includes price direction) |
| `ilVsHodl` | ESTIMATED | value of just holding the starting tokens − position value excluding fees |
| `markout_1b` / `_10b` / `_60b` | ESTIMATED | LP's inventory change from each block's trades, valued 1/10/60 blocks later; negative = prices moved against it |
| `timeInRangeBps` | EXACT | share of tape blocks the position was in range (10,000 = 100%) |
| `missedFeesValue` | ESTIMATED | fees a same-width range centred on the price would have earned while out of range |
| `rebalances`, `rebalanceGas` | EXACT | count and local-EVM gas of strategy rebalances |
| `rebalanceCostWei` | ESTIMATED | rebalance gas × config `gasPriceWei` (an assumption) |
| `idleShareAvgBps`, `idleEnd0/1` | ESTIMATED / EXACT | capital sitting outside the position (BandRebalance drifts one-sided; it never swaps) |
| `swapGas` | EXACT | local-EVM gas of swaps through the hook (not priced in tokens) |
| `revertsPerBlock_e6` | EXACT | reverted events per 1e6 tape blocks |
| `diag_arbProfit`, `diag_arbTradeBlocks` | REANCHORING / EXACT | diagnostics of the anchoring arbitrageur. **Never added to LVR** |

## The headline: Δ hedged LP PnL

`headlines[]`: `{ candidate, baseline, segment, deltaHedgedLpPnl, decomposition: { dFees, dLvrProxy, dGas, dRebalanceCost, dRevertRate } }`.

- `deltaHedgedLpPnl = hedgedLpPnl(candidate) − hedgedLpPnl(baseline)` = `dFees − dLvrProxy`, REANCHORING.
- The baseline is the **FixedFeeHook run with the same strategy**. FixedFeeHook charges exactly the historical fee,
  and its twin reproduces the hookless pool exactly (ADR-010), so the difference is attributable to the hook.
- **Positive** = the hook left the benchmarked LP better off on this tape, under these assumptions. **Negative** = worse.
- `dGas` is local-EVM gas relative to baseline (EXACT), not priced in tokens and not subtracted from the headline.
- Always show **every segment**. On pool 1, `preWithdrawal` vs `postWithdrawal` matters: at block 64,238,616 the
  dominant LP withdrew ~91% of liquidity, after which the strategy is most of the pool. Almost all differences come
  from after it.
- Why can fees and LVR both rise? A higher fee widens the no-arbitrage band `[P(1−f), P/(1−f)]`, so the price drifts
  further before arbitrage corrects it. The LP's gross loss (LVR proxy) rises, but the arbitrageur pays more of it
  back as fees (ADR-019).

Committed headlines (pool 1, full window, UNI): curated-static +11.952, curated-band +4.407, step-static +0.974.
Pool 2 (VIOR): curated-static −9,382, curated-band −968. The same hook rules helped on one pool and hurt on the other,
so neither result generalises.

## Arbitrage accounting identity (`arbAccountingIdentity`)

For every arbitrage trade: LPs' ex-fee loss = arbitrageur's net profit + fees paid to LPs + fees paid to the protocol,
per token within stated rounding (`|dust| ≤ 9n+3 wei`). `violations` must be "0" (the benchmark fails otherwise);
`maxAbsDustWei` is typically 3. This is a check that the accounting is consistent, not a performance metric.

## Hashes

- `rawHash` (calibration): hash of the hookless replay. The same in two runs means deterministic. The FixedFeeHook twin
  gives the same raw hash.
- `canonicalTearsheetHash`: binds results to the tape, code content (`src cli test examples schemas`, foundry/npm
  config, the benchmark config) and submodule pins (ADR-022). The same code + same tape gives the same hash, in any
  clone. Any code or config change, committed or not, changes it. Docs-only changes don't. `gitCommit` is
  informational and excluded.
  Committed: pool 1 `0x371945ee…dfed`, pool 2 `0x0bb42d1c…be0b`.

## Limitations the user must not ignore

1. **orderFlowFixed**: traders don't react to fees, so fee-raising hooks look better than they would be.
2. **Anchored arbitrageur is modelled**: its trades are not historical. LVR is a proxy against the pool's own price
   (no CEX price; `refPriceCsv` is not implemented).
3. **One regime dominates pool 1**: the ~91% withdrawal. Before it, hooks differ by < 0.5 UNI.
4. **Two pools, short tapes**: HYPE/UNI ~12 days (Unichain), WETH/VIOR ~1.1 days (Base, a thin launch pool whose
   price fell ~93%; a stress test, not a representative market).
5. **Gas is not priced in tokens**, and `gasPriceWei` is an assumption.
6. **BandRebalance never swaps**: it drifts into one-sided idle capital (48–59% idle on average on pool 1).
7. **Strategy size**: 10% of active liquidity at entry (`budgetBps` 1000). After the withdrawal it is most of the pool.
8. **Untested replay paths**: LIMIT/ZERO_MOVE classification and Donate replay are proven only by synthetic tests.
   Real tapes exercise EXACT_IN/EXACT_OUT.
