import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAINS } from "../lib/chains.js";
import type { Metric } from "../metrics/compute.js";
import { val } from "../metrics/compute.js";
import { E18, priceE18, readRaw, type Rec } from "../metrics/raw.js";

/**
 * Site data model (ADR-028). Everything here is read from committed JSON: results.json, tearsheet.json, the tape's
 * meta.json / tape.jsonl / checkpoints.json, the calibration outputs and the raw per-block exports. Nothing is
 * recomputed except presentation series (thinned chart points, running sums) and presentation ratios
 * (% of the strategy's initial capital), which are labelled as such on the page.
 */

export type Role = "main" | "stress";
export interface PoolSpec {
  results: string;
  role: Role;
}

/** The pools on the site, in page order. The first is index.html. */
export const DEFAULT_POOLS: PoolSpec[] = [
  { results: "reports/results.json", role: "main" },
  { results: "reports/pool2/results.json", role: "stress" },
];

export interface ChainInfo {
  name: string;
  label: string;
  chainId: number;
  explorer: string;
  explorerName: string;
}

const EXPLORERS: Record<string, { url: string; name: string; label: string }> = {
  unichain: { url: "https://uniscan.xyz", name: "Uniscan", label: "Unichain" },
  base: { url: "https://basescan.org", name: "BaseScan", label: "Base" },
};

export interface RunData {
  id: string;
  hook: string;
  strategy: string;
  ts: TearsheetRun;
  metrics: Record<string, Record<string, Metric>>;
  budget0: bigint;
  budget1: bigint;
  /** historical price at the entry block (benchFrom), token1 per token0 × 1e18 — the metrics' reference price */
  entryP18: bigint;
  /** presentation denominator: budget0·P_entry + budget1, in token1 wei */
  capital: bigint;
  identity: Record<string, string>;
}

export interface TearsheetRun {
  id: string;
  hook: { name: string; artifact: string; runtimeCodehash: string; buildInfoHash: string; address: string; permissions: string; constructorArgs: { types: string[]; values: string[] } };
  strategy: { name: string; runtimeCodehash: string; buildInfoHash: string; params: Record<string, string> };
  config: Record<string, string | null>;
  rawExportHash: string;
}

export interface Headline {
  candidate: string;
  baseline: string;
  segment: string;
  deltaHedgedLpPnl: Metric;
  decomposition: Record<string, Metric>;
}

export interface ChartSeries {
  key: string;
  name: string;
  hook: string;
  strategy: string;
  y: number[];
}
export interface ChartData {
  x: number[];
  series: ChartSeries[];
}

export interface PfProof {
  pf: string;
  zeroForOneFee: number;
  oneForZeroFee: number;
  lpFee: number;
  pfEventIndex: number;
  pfBlock: string;
  swapsBefore: number;
  underPf: number;
  zeroForOne: number;
  oneForZero: number;
  matchingCombined: number;
  combinedFees: number[];
}

export interface PoolData {
  index: number;
  role: Role;
  slug: string;
  file: string;
  resultsPath: string;
  tearsheetPath: string;
  tapeDir: string;
  chain: ChainInfo;
  poolId: string;
  poolKey: { currency0: string; currency1: string; fee: string; tickSpacing: string; hooks: string };
  sym0: string;
  sym1: string;
  meta: { fromBlock: string; toBlock: string; events: Record<string, number>; tapeHash: string; poolManager: string };
  firstTs: bigint;
  lastTs: bigint;
  init: { bn: string; tx: string; sqrtP: string; tick: string };
  lastTick: string;
  /** (P_end − P_init)/P_init as num/den, from the Initialize price and the last swap's price */
  priceChange: { num: bigint; den: bigint };
  modifyCount: number;
  calibration: Calibration;
  calibSummary: Record<string, string>;
  twinSummary: Record<string, string> | null;
  checkpointRows: CheckpointRow[];
  checkpointItems: { ticks: number; words: number; positions: number };
  pfProof: PfProof | null;
  results: { config: Record<string, unknown> };
  tearsheet: Tearsheet;
  runs: RunData[];
  headlines: Headline[];
  segments: string[];
  benchFrom: string;
  withdrawal: { block: string; tx: string | null; shareBeforeBps: bigint; shareAfterBps: bigint } | null;
  charts: { price: ChartData; liquidity: ChartData; fees: ChartData; arbTrades: ChartData; arbVolume: ChartData; arbProfit: ChartData };
  /** exact final values of the running sums, for the chart summaries and tests */
  finals: Record<string, { fees: bigint; arbTrades: bigint; arbVolume: bigint; arbProfit: bigint; priceFirst: number; priceLast: number; histFirst: number; histLast: number }>;
}

export interface Calibration {
  events: string;
  swaps: string;
  modeHistogram: Record<string, string>;
  failReasons: Record<string, string>;
  checkpoints: { block: string; match: boolean; mismatchedFields: string }[];
  checkpointsCompared: string;
  checkpointMismatches: string;
  rawHash: string;
  runsCompared: string;
  settleViolations: string;
}

export interface CheckpointRow {
  block: string;
  match: boolean;
  globals: string;
  ticks: string;
  words: string;
  positions: string;
  sqrtEqual: boolean;
  liqEqual: boolean;
  items: { ticks: number; words: number; positions: number };
}

export interface Tearsheet {
  tool: { version: string; gitCommit: string; forgeVersion: string; solc: string; v4CorePin: string; codeBinding: { paths: Record<string, string>; submodules: Record<string, { recorded: string; checkedOut: string }> } };
  tape: { chainId: string; poolId: string; tapeHash: string; fromBlock: string; toBlock: string; events: Record<string, number> };
  labels: Record<string, unknown>;
  hashes: { canonicalTearsheetHash: string };
  runs: TearsheetRun[];
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const readJsonl = (p: string): Record<string, string>[] =>
  readFileSync(p, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, string>);

/** float price token1 per token0 from a Q64.96 sqrt price (chart geometry only) */
const priceF = (sqrtP: bigint): number => {
  const s = Number(sqrtP) / 2 ** 96;
  return s * s;
};

/** Evenly spaced record indices (first and last included), shared by every series of a pool. */
export function thinIdx(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: max }, (_, i) => Math.round((i * (n - 1)) / (max - 1)));
}

const round = (v: number, sig = 6): number => (v === 0 || !Number.isFinite(v) ? 0 : Number(v.toPrecision(sig)));

const feeCum0 = (r: Rec) => r.fees0Cum + r.unc0;
const feeCum1 = (r: Rec) => r.fees1Cum + r.unc1;

export const CHART_POINTS = 360;

export function loadPool(spec: PoolSpec, index: number): PoolData {
  const res = readJson<{ config: Record<string, unknown>; runs: { id: string; hook: string; strategy: string; bindings: Record<string, string>; metrics: Record<string, Record<string, Metric>>; arbAccountingIdentity: Record<string, string> }[]; headlines: Headline[] }>(spec.results);
  const cfg = res.config;
  const tapeDir = String(cfg["tape"]);
  const tapeName = tapeDir.split("/").pop() as string;
  const outputs = (cfg["outputs"] ?? {}) as { tearsheet?: string };
  const tearsheetPath = outputs.tearsheet ?? "reports/tearsheet.json";
  const ts = readJson<Tearsheet>(tearsheetPath);
  const meta = readJson<{ chainId: string; chain?: string; poolId: string; poolManager: string; poolKey: PoolData["poolKey"]; tokens: { address: string; symbol: string; decimals: string }[]; fromBlock: string; toBlock: string; events: Record<string, number>; tapeHash: string }>(join(tapeDir, "meta.json"));
  if (ts.tape.tapeHash !== meta.tapeHash) throw new Error(`${tearsheetPath}: tapeHash differs from ${tapeDir}/meta.json`);
  for (const t of meta.tokens) if (t.decimals !== "18") throw new Error(`site: token ${t.symbol} has ${t.decimals} decimals; the site formats 18-decimal tokens only`);

  const chainCfg = Object.values(CHAINS).find((c) => String(c.chainId) === meta.chainId);
  if (!chainCfg) throw new Error(`site: unknown chainId ${meta.chainId}`);
  const ex = EXPLORERS[chainCfg.name];
  if (!ex) throw new Error(`site: no explorer for ${chainCfg.name}`);
  const chain: ChainInfo = { name: chainCfg.name, label: ex.label, chainId: chainCfg.chainId, explorer: ex.url, explorerName: ex.name };
  const sym0 = meta.tokens[0]?.symbol ?? "token0";
  const sym1 = meta.tokens[1]?.symbol ?? "token1";
  const slug = `${chain.name}-${sym0}-${sym1}`.toLowerCase().replace(/[^a-z0-9-]/g, "");
  const file = index === 0 ? "index.html" : `${slug}.html`;

  // tape facts
  const tape = readJsonl(join(tapeDir, "tape.jsonl"));
  const initLine = tape.find((e) => e["k"] === "0");
  if (!initLine) throw new Error(`${tapeDir}: no Initialize line`);
  const swaps = tape.filter((e) => e["k"] === "2");
  const lastSwap = swaps[swaps.length - 1];
  if (!lastSwap) throw new Error(`${tapeDir}: no swaps`);
  const s0 = BigInt(initLine["sqrtP"] as string);
  const s1 = BigInt(lastSwap["sqrtP"] as string);
  const priceChange = { num: s1 * s1 - s0 * s0, den: s0 * s0 };
  const modifyCount = tape.filter((e) => e["k"] === "1").length;
  const firstTs = BigInt(tape[0]?.["ts"] as string);
  const lastTs = BigInt(tape[tape.length - 1]?.["ts"] as string);

  // protocol-fee proof from the tape (ADR-026 / Pool.sol:307, ProtocolFeeLibrary.sol:17-23,38-45)
  let pfProof: PfProof | null = null;
  if ((meta.events["PFEE"] ?? 0) > 0) {
    const lp = BigInt(meta.poolKey.fee);
    let pf = 0n;
    let pfIdx = -1;
    let pfBlock = "";
    let before = 0;
    let under = 0;
    let z = 0;
    let o = 0;
    let ok = 0;
    const combined = new Set<number>();
    tape.forEach((e, i) => {
      if (e["k"] === "4") {
        pf = BigInt(e["pf"] as string);
        if (pfIdx < 0) {
          pfIdx = i;
          pfBlock = e["bn"] as string;
        }
      }
      if (e["k"] !== "2") return;
      const zf = BigInt(e["a0"] as string) < 0n;
      const dir = zf ? pf & 0xfffn : pf >> 12n;
      if (dir === 0n) {
        before++;
        return;
      }
      under++;
      if (zf) z++;
      else o++;
      const want = dir + lp - (dir * lp) / 1_000_000n;
      combined.add(Number(want));
      if (BigInt(e["fee"] as string) === want) ok++;
    });
    pfProof = {
      pf: pf.toString(),
      zeroForOneFee: Number(pf & 0xfffn),
      oneForZeroFee: Number(pf >> 12n),
      lpFee: Number(lp),
      pfEventIndex: pfIdx,
      pfBlock,
      swapsBefore: before,
      underPf: under,
      zeroForOne: z,
      oneForZero: o,
      matchingCombined: ok,
      combinedFees: [...combined].sort((a, b) => a - b),
    };
  }

  // calibration
  const calDir = join("reports/calibration", tapeName);
  const calibration = readJson<Calibration>(join(calDir, "calibration.json"));
  const summary = (p: string) => (existsSync(p) ? (readJsonl(p).find((l) => l["type"] === "SUMMARY") ?? null) : null);
  const calibSummary = summary(join(calDir, "fails.jsonl"));
  if (!calibSummary) throw new Error(`${calDir}/fails.jsonl: no SUMMARY line`);
  const twinSummary = summary(join(calDir, "twin-fails.jsonl"));
  const cpDetail = readJsonl(join(calDir, "checkpoints.jsonl"));
  const cpTape = readJson<{ block: string; ticks: unknown[]; bitmap: unknown[]; positions: unknown[] }[]>(join(tapeDir, "checkpoints.json"));
  const checkpointRows: CheckpointRow[] = cpDetail.map((c) => {
    const t = cpTape.find((x) => x.block === c["block"]);
    return {
      block: c["block"] as string,
      match: (c["match"] as unknown) === true,
      globals: c["globals"] as string,
      ticks: c["ticks"] as string,
      words: c["words"] as string,
      positions: c["positions"] as string,
      sqrtEqual: c["localSqrtP"] === c["wantSqrtP"],
      liqEqual: c["localLiq"] === c["wantLiq"],
      items: { ticks: t?.ticks.length ?? 0, words: t?.bitmap.length ?? 0, positions: t?.positions.length ?? 0 },
    };
  });
  const checkpointItems = checkpointRows.reduce((a, r) => ({ ticks: a.ticks + r.items.ticks, words: a.words + r.items.words, positions: a.positions + r.items.positions }), { ticks: 0, words: 0, positions: 0 });

  // runs, raw exports, capital
  const raws = res.runs.map((r) => ({ id: r.id, ...readRaw(join("reports/raw", tapeName, `${r.id}.jsonl`)) }));
  const runs: RunData[] = res.runs.map((r, i) => {
    const t = ts.runs.find((x) => x.id === r.id);
    if (!t) throw new Error(`${tearsheetPath}: run ${r.id} missing`);
    const raw = raws[i];
    const entry = raw?.recs[0];
    if (!raw || !entry || entry.bn.toString() !== r.bindings["benchFrom"]) throw new Error(`raw ${r.id}: first record is not the entry block`);
    const budget0 = BigInt(r.bindings["budget0"] as string);
    const budget1 = BigInt(r.bindings["budget1"] as string);
    if (raw.header.budget0 !== budget0.toString() || raw.header.budget1 !== budget1.toString()) throw new Error(`raw ${r.id}: budget differs from results`);
    return { id: r.id, hook: r.hook, strategy: r.strategy, ts: t, metrics: r.metrics, budget0, budget1, entryP18: entry.p18, capital: val(budget0, budget1, entry.p18), identity: r.arbAccountingIdentity };
  });

  // shared x axis
  const bns = raws[0]?.recs.map((r) => r.bn) ?? [];
  for (const r of raws) {
    if (r.recs.length !== bns.length || r.recs.some((x, i) => x.bn !== bns[i])) throw new Error(`raw ${r.id}: block sequence differs from ${raws[0]?.id}`);
  }
  const idx = thinIdx(bns.length, CHART_POINTS);
  const x = idx.map((i) => Number(bns[i]));
  const ser = (fn: (id: string, recs: Rec[]) => number[]): ChartSeries[] =>
    raws.map((r, i) => {
      const all = fn(r.id, r.recs);
      return { key: r.id, name: r.id, hook: runs[i]?.hook ?? "", strategy: runs[i]?.strategy ?? "", y: idx.map((j) => round(all[j] ?? 0)) };
    });

  const finals: PoolData["finals"] = {};
  const cum = (recs: Rec[], step: (r: Rec, prev: Rec) => bigint): bigint[] => {
    const out: bigint[] = [0n];
    let s = 0n;
    for (let k = 1; k < recs.length; k++) {
      s += step(recs[k] as Rec, recs[k - 1] as Rec);
      out.push(s);
    }
    return out;
  };
  const per: Record<string, { fees: bigint[]; trades: bigint[]; volume: bigint[]; profit: bigint[] }> = {};
  for (const r of raws) {
    // same valuation as lpFeesValue: each block's fee increment at that block's historical price
    const fees = cum(r.recs, (c, p) => val(feeCum0(c) - feeCum0(p), feeCum1(c) - feeCum1(p), c.p18));
    const trades = cum(r.recs, (c) => (c.arbA0 !== 0n || c.arbA1 !== 0n ? 1n : 0n));
    const volume = cum(r.recs, (c) => ((c.arbA0 < 0n ? -c.arbA0 : c.arbA0) * c.p18) / E18);
    const profit = cum(r.recs, (c) => c.arbProfit);
    per[r.id] = { fees, trades, volume, profit };
    const recs = r.recs;
    finals[r.id] = {
      fees: fees[fees.length - 1] ?? 0n,
      arbTrades: trades[trades.length - 1] ?? 0n,
      arbVolume: volume[volume.length - 1] ?? 0n,
      arbProfit: profit[profit.length - 1] ?? 0n,
      priceFirst: priceF(recs[0]?.sqrtP ?? 0n),
      priceLast: priceF(recs[recs.length - 1]?.sqrtP ?? 0n),
      histFirst: priceF(recs[0]?.histSqrtP ?? 0n),
      histLast: priceF(recs[recs.length - 1]?.histSqrtP ?? 0n),
    };
  }
  const tok = (b: bigint) => Number(b) / 1e18;
  const first = raws[0];
  const hist: ChartSeries = { key: "historical", name: "historical pool (real)", hook: "", strategy: "", y: idx.map((j) => round(priceF(first?.recs[j]?.histSqrtP ?? 0n))) };
  const charts = {
    price: { x, series: [hist, ...ser((_id, recs) => recs.map((q) => priceF(q.sqrtP)))] },
    liquidity: { x, series: ser((_id, recs) => recs.map((q) => Number(q.posLiq))) },
    fees: { x, series: ser((id) => (per[id]?.fees ?? []).map(tok)) },
    arbTrades: { x, series: ser((id) => (per[id]?.trades ?? []).map((b) => Number(b))) },
    arbVolume: { x, series: ser((id) => (per[id]?.volume ?? []).map(tok)) },
    arbProfit: { x, series: ser((id) => (per[id]?.profit ?? []).map(tok)) },
  };

  // withdrawal (pool 1): tx from the tape, the strategy's share of active liquidity around it from the baseline raw export
  const wb = cfg["withdrawalBlock"];
  let withdrawal: PoolData["withdrawal"] = null;
  if (wb !== null && wb !== undefined && first) {
    const w = BigInt(String(wb));
    const tx = tape.find((e) => e["k"] === "1" && e["bn"] === String(wb) && BigInt(e["ld"] as string) < 0n)?.["tx"] ?? null;
    let before: Rec | undefined;
    let after: Rec | undefined;
    for (const r of first.recs) {
      if (r.bn < w) before = r;
      else if (!after) after = r;
    }
    const share = (r: Rec | undefined) => (r && r.poolLiq > 0n ? (r.posLiq * 10_000n) / r.poolLiq : 0n);
    withdrawal = { block: String(wb), tx, shareBeforeBps: share(before), shareAfterBps: share(after) };
  }

  const segments = Object.keys(res.runs[0]?.metrics ?? {});
  return {
    index,
    role: spec.role,
    slug,
    file,
    resultsPath: spec.results,
    tearsheetPath,
    tapeDir,
    chain,
    poolId: meta.poolId,
    poolKey: meta.poolKey,
    sym0,
    sym1,
    meta: { fromBlock: meta.fromBlock, toBlock: meta.toBlock, events: meta.events, tapeHash: meta.tapeHash, poolManager: meta.poolManager },
    firstTs,
    lastTs,
    init: { bn: initLine["bn"] as string, tx: initLine["tx"] as string, sqrtP: initLine["sqrtP"] as string, tick: initLine["tick"] as string },
    lastTick: lastSwap["tick"] as string,
    priceChange,
    modifyCount,
    calibration,
    calibSummary,
    twinSummary,
    checkpointRows,
    checkpointItems,
    pfProof,
    results: { config: cfg },
    tearsheet: ts,
    runs,
    headlines: res.headlines,
    segments,
    benchFrom: runs[0]?.ts.config["benchFrom"] ?? "",
    withdrawal,
    charts,
    finals,
  };
}

/** Initial capital at the entry price (token1 wei) — the presentation denominator for "% of initial capital". */
export const capitalOf = (p: PoolData, runId: string): bigint => {
  const r = p.runs.find((x) => x.id === runId);
  if (!r) throw new Error(`no run ${runId}`);
  return r.capital;
};

export { priceE18 };
