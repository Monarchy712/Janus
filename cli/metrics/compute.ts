import { E18, type Rec } from "./raw.js";

export type Label = "EXACT" | "ESTIMATED" | "REANCHORING";
export interface Metric {
  value: string; // decimal string (bigint) — token amounts in wei of the stated token
  unit: string;
  label: Label;
}
export type Metrics = Record<string, Metric>;

const Q128 = 1n << 128n;
const m = (value: bigint, unit: string, label: Label): Metric => ({ value: value.toString(), unit, label });

/** value of (x token0, y token1) at price p18, in token1 */
export const val = (x: bigint, y: bigint, p18: bigint) => (x * p18) / E18 + y;

/** ex-fee holdings: position + idle minus fees collected into idle */
export const exFee0 = (r: Rec) => r.amt0 + r.idle0 - r.fees0Cum;
export const exFee1 = (r: Rec) => r.amt1 + r.idle1 - r.fees1Cum;
const feeCum0 = (r: Rec) => r.fees0Cum + r.unc0;
const feeCum1 = (r: Rec) => r.fees1Cum + r.unc1;

export interface SegmentOpts {
  /** records with bn in [from, to] are the segment; the record just before is its starting state */
  from: bigint;
  to: bigint;
  budget0: bigint;
  budget1: bigint;
  gasPriceWei: bigint;
  isFullWindow: boolean;
  /** token symbols for unit labels (from the tape's meta.json); default "token0"/"token1" */
  sym0?: string;
  sym1?: string;
}

/** First record at or after chain block `bn` (records are tape blocks). */
function idxAtOrAfter(recs: Rec[], bn: bigint, lo: number): number {
  let i = lo;
  while (i < recs.length - 1 && (recs[i] as Rec).bn < bn) i++;
  return i;
}

/**
 * METRICS_SPEC metrics for one run over one segment. The starting state is the record before the segment (or,
 * for the full window, the entry record at benchFrom, whose fees are zero). Prices are the historical tape price.
 */
export function computeSegment(recs: Rec[], o: SegmentOpts): Metrics {
  const T0 = `token0 wei (${o.sym0 ?? "token0"})`;
  const T1 = `token1 wei (${o.sym1 ?? "token1"})`;
  const first = recs.findIndex((r) => r.bn >= o.from);
  let last = -1;
  for (let i = recs.length - 1; i >= 0; i--) if ((recs[i] as Rec).bn <= o.to) { last = i; break; }
  if (first < 0 || last < first) throw new Error("empty segment");
  const baseIdx = o.isFullWindow ? first : Math.max(0, first - 1);
  const start = o.isFullWindow ? first + 1 : first; // records whose change is attributed to the segment
  const base = recs[baseIdx] as Rec;
  const end = recs[last] as Rec;
  const pEnd = end.p18;

  let fees = 0n; // fees earned, each block's increment valued at that block's price
  let hedge = 0n; // Σ x_{k-1}(P_k − P_{k-1})
  let inRange = 0n;
  let missed0 = 0n;
  let missed1 = 0n;
  let swapGas = 0n;
  let idleShareSum = 0n; // bps
  const initialL = (recs[first] as Rec).posLiq;
  for (let k = start; k <= last; k++) {
    const r = recs[k] as Rec;
    const prev = recs[k - 1] as Rec;
    fees += val(feeCum0(r) - feeCum0(prev), feeCum1(r) - feeCum1(prev), r.p18);
    hedge += (exFee0(prev) * (r.p18 - prev.p18)) / E18;
    if (r.inRange) inRange++;
    else {
      const l = r.posLiq > 0n ? r.posLiq : initialL;
      missed0 += ((r.fg0 - prev.fg0) * l) / Q128;
      missed1 += ((r.fg1 - prev.fg1) * l) / Q128;
    }
    swapGas += r.hookGasSwaps;
    const idleV = val(r.idle0, r.idle1, r.p18);
    const totV = idleV + val(r.amt0, r.amt1, r.p18);
    if (totV > 0n) idleShareSum += (idleV * 10_000n) / totV;
  }
  const n = BigInt(last - start + 1);
  const wBase = val(exFee0(base), exFee1(base), base.p18);
  const wEnd = val(exFee0(end), exFee1(end), end.p18);
  const lvr = hedge - (wEnd - wBase);

  // markouts: inventory change from trades in block k (no rebalance in k), valued h chain blocks later
  const markouts: Record<string, bigint> = {};
  for (const h of [1n, 10n, 60n]) {
    let s = 0n;
    let ptr = start;
    for (let k = start; k <= last; k++) {
      const r = recs[k] as Rec;
      const prev = recs[k - 1] as Rec;
      if (r.rebalances !== prev.rebalances || r.posLiq !== prev.posLiq) continue;
      ptr = idxAtOrAfter(recs, r.bn + h, Math.max(ptr, k));
      const later = recs[Math.min(ptr, last)] as Rec;
      s += ((r.amt0 - prev.amt0) * later.p18) / E18 + (r.amt1 - prev.amt1);
    }
    markouts[`markout_${h}b`] = s;
  }

  const capital0 = o.isFullWindow ? o.budget0 : exFee0(base);
  const capital1 = o.isFullWindow ? o.budget1 : exFee1(base);
  const wealthEnd = val(end.amt0 + end.idle0 + end.unc0, end.amt1 + end.idle1 + end.unc1, pEnd);
  const wealthStart = val(
    o.isFullWindow ? o.budget0 : base.amt0 + base.idle0 + base.unc0,
    o.isFullWindow ? o.budget1 : base.amt1 + base.idle1 + base.unc1,
    pEnd,
  );
  const rebalGas = end.rebalanceGas - base.rebalanceGas;
  const out: Metrics = {
    lpFees0: m(feeCum0(end) - feeCum0(base), T0, "EXACT"),
    lpFees1: m(feeCum1(end) - feeCum1(base), T1, "EXACT"),
    lpFeesValue: m(fees, T1, "REANCHORING"),
    netLpPnl: m(wealthEnd - wealthStart, T1, "ESTIMATED"),
    ilVsHodl: m(val(capital0, capital1, pEnd) - wEnd, T1, "ESTIMATED"),
    lvrProxy: m(lvr, T1, "REANCHORING"),
    hedgedLpPnl: m(fees - lvr, T1, "REANCHORING"),
    timeInRangeBps: m((inRange * 10_000n) / n, "bps of tape blocks", "EXACT"),
    missedFeesValue: m(val(missed0, missed1, pEnd), T1, "ESTIMATED"),
    rebalances: m(end.rebalances - base.rebalances, "count", "EXACT"),
    rebalanceGas: m(rebalGas, "gas (local EVM)", "EXACT"),
    rebalanceCostWei: m(rebalGas * o.gasPriceWei, "wei of ETH at config gasPriceWei", "ESTIMATED"),
    idleShareAvgBps: m(idleShareSum / n, "bps of strategy value", "ESTIMATED"),
    idleEnd0: m(end.idle0, T0, "EXACT"),
    idleEnd1: m(end.idle1, T1, "EXACT"),
    swapGas: m(swapGas, "gas (local EVM)", "EXACT"),
    revertsPerBlock_e6: m(((end.reverts - base.reverts) * 1_000_000n) / n, "reverts per 1e6 tape blocks", "EXACT"),
    blocks: m(n, "tape blocks", "EXACT"),
  };
  for (const [k, v] of Object.entries(markouts)) out[k] = m(v, T1, "ESTIMATED");
  // LVR proxy decomposition (ADR-019): −Σ_k (Δx·P_k + Δy) split by stage within each block
  let lvrHist = 0n;
  let lvrArb = 0n;
  let lvrStep = 0n;
  for (let k = start; k <= last; k++) {
    const r = recs[k] as Rec;
    const prev = recs[k - 1] as Rec;
    const x0 = exFee0(prev);
    const y0 = exFee1(prev);
    const xPre = r.stratPre0 + prev.idle0 - prev.fees0Cum;
    const yPre = r.stratPre1 + prev.idle1 - prev.fees1Cum;
    const xPost = r.stratPost0 + prev.idle0 - prev.fees0Cum;
    const yPost = r.stratPost1 + prev.idle1 - prev.fees1Cum;
    lvrHist -= val(xPre - x0, yPre - y0, r.p18);
    lvrArb -= val(xPost - xPre, yPost - yPre, r.p18);
    lvrStep -= val(exFee0(r) - xPost, exFee1(r) - yPost, r.p18);
  }
  out["lvrFromHistoricalTrades"] = m(lvrHist, T1, "REANCHORING");
  out["lvrFromArbitrage"] = m(lvrArb, T1, "REANCHORING");
  out["lvrFromStrategySteps"] = m(lvrStep, T1, "REANCHORING");
  out["lvrDecompositionResidual"] = m(lvr - (lvrHist + lvrArb + lvrStep), `${T1}, integer rounding`, "EXACT");

  // diagnostics only — never added to LVR (no double counting)
  let arbProfit = 0n;
  let arbTrades = 0n;
  for (let k = start; k <= last; k++) {
    const r = recs[k] as Rec;
    arbProfit += r.arbProfit;
    if (r.arbA0 !== 0n || r.arbA1 !== 0n) arbTrades++;
  }
  out["diag_arbProfit"] = m(arbProfit, T1, "REANCHORING");
  out["diag_arbTradeBlocks"] = m(arbTrades, "count", "EXACT");
  return out;
}

export interface Headline {
  candidate: string;
  baseline: string;
  segment: string;
  deltaHedgedLpPnl: Metric;
  decomposition: Record<string, Metric>;
}

/** Δ hedged LP PnL vs the FixedFeeHook run with the same strategy (ADR-003 #27). Gas is reported in gas units. */
export function headline(cand: Metrics, base: Metrics, candidate: string, baseline: string, segment: string): Headline {
  const T1 = cand["hedgedLpPnl"]?.unit ?? "token1 wei"; // same unit as the compared metrics
  const d = (k: string) => BigInt((cand[k] as Metric).value) - BigInt((base[k] as Metric).value);
  return {
    candidate,
    baseline,
    segment,
    deltaHedgedLpPnl: m(d("hedgedLpPnl"), T1, "REANCHORING"),
    decomposition: {
      dFees: m(d("lpFeesValue"), T1, "REANCHORING"),
      dLvrProxy: m(d("lvrProxy"), T1, "REANCHORING"),
      dGas: m(d("swapGas"), "gas (local EVM, relative to baseline)", "EXACT"),
      dRebalanceCost: m(d("rebalanceGas"), "gas (local EVM)", "EXACT"),
      dRevertRate: m(d("revertsPerBlock_e6"), "reverts per 1e6 tape blocks", "EXACT"),
    },
  };
}

export interface IdentityReport {
  arbBlocks: number;
  violations: number; // |dust| > 9n + 3 on either token
  maxAbsDust: bigint;
  lpExFeeLoss: bigint; // all LPs, valued at the historical price
  arbNetProfit: bigint;
  arbFeesPaid: bigint; // value of ΔF − dust (fees owed to LPs + pool-retained rounding)
  arbProtocolFeesPaid: bigint; // ADR-026: value of ΔP (the protocol's share of the arb's fee)
  arbGrossProfit: bigint; // net + fees paid to LPs + fees paid to the protocol
  valuedResidual: bigint; // lpExFeeLoss − gross (conversion rounding)
  maxAbsBlockResidual: bigint;
  feeEstimateVsAccrual: bigint; // Σ |recorded input·f/1e6 − (ΔF − dust + ΔP) on the input token|
}

const absB = (x: bigint) => (x < 0n ? -x : x);

/** ADR-019 accounting identity over every arbitrage block of a run (all LPs, not only the strategy). */
export function arbIdentity(recs: Rec[]): IdentityReport {
  const rep: IdentityReport = {
    arbBlocks: 0, violations: 0, maxAbsDust: 0n, lpExFeeLoss: 0n, arbNetProfit: 0n, arbFeesPaid: 0n, arbProtocolFeesPaid: 0n, arbGrossProfit: 0n,
    valuedResidual: 0n, maxAbsBlockResidual: 0n, feeEstimateVsAccrual: 0n,
  };
  for (const r of recs) {
    if (r.arbA0 === 0n && r.arbA1 === 0n) continue;
    rep.arbBlocks++;
    const bound = 9n * r.arbLpN + 3n;
    if (absB(r.arbDust0) > bound || absB(r.arbDust1) > bound) rep.violations++;
    for (const d of [r.arbDust0, r.arbDust1]) if (absB(d) > rep.maxAbsDust) rep.maxAbsDust = absB(d);
    const loss = -val(r.arbDH0, r.arbDH1, r.p18);
    const net = val(r.arbA0, r.arbA1, r.p18);
    const fees = val(r.arbDF0 - r.arbDust0, r.arbDF1 - r.arbDust1, r.p18);
    const proto = val(r.arbPF0, r.arbPF1, r.p18); // ADR-026 (0 without a protocol fee)
    rep.lpExFeeLoss += loss;
    rep.arbNetProfit += net;
    rep.arbFeesPaid += fees;
    rep.arbProtocolFeesPaid += proto;
    rep.arbGrossProfit += net + fees + proto;
    const res = loss - (net + fees + proto);
    rep.valuedResidual += res;
    if (absB(res) > rep.maxAbsBlockResidual) rep.maxAbsBlockResidual = absB(res);
    const inputIs0 = r.arbA0 < 0n;
    rep.feeEstimateVsAccrual += absB(r.arbFeeAmount - (inputIs0 ? r.arbDF0 - r.arbDust0 + r.arbPF0 : r.arbDF1 - r.arbDust1 + r.arbPF1));
  }
  return rep;
}
