import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * ADR-027: CuratedRangeHook and BandRebalance parameters derived from a tape's pre-benchmark swaps only (no look-ahead).
 * The rules are ADR-016's, written as code; on the ADR-005 tape they reproduce the committed values exactly
 * (EWMA_ref 355,669, k 9,000, width 250, margin 235 — cli/test/params.test.ts).
 *
 *  - benchFrom: the block of the tape event at index ⌊total/2⌋ (ADR-013 default, = StrategyRunner._defaultBenchFrom).
 *  - EWMA series: the hook's own integer EWMA state after every swap with block < benchFrom
 *    (CuratedRangeHook.afterSwap: the first swap seeds lastTick and leaves the EWMA at 0; then
 *    ewma = (α·|Δtick|·1e6 + (10,000 − α)·ewma) / 10,000, integer division).
 *  - Percentile q of n values: sorted[⌊q·(n − 1)⌋].
 *  - baseFee = the pool's fee; minFee = baseFee / 5; maxFee = 4·baseFee (pool 1's 500 / 2,500 / 10,000 ratios).
 *  - EWMA_ref = the EWMA median. k = (baseFee − minFee)·1e6 / (median − p10) pips per tick (the p10 pays minFee),
 *    rounded to 2 significant figures, then to the nearest integer (the hook's k is an integer), at least 1.
 *  - Excursion after each pre-bench swap = max |tick − tick at that swap| over swaps in blocks (b, b + cooldown].
 *  - BandRebalance: cooldown 300 blocks; width w = max(10·tickSpacing, p99 excursion rounded up to the spacing)
 *    (ADR-027: the range should hold a typical cooldown-window move; on pool 1 the 10·spacing floor binds);
 *    margin = w − p75 excursion (ADR-016: the trigger edge at the p75 excursion).
 */
export interface DerivedParams {
  schema: "janus.params/0.1";
  tape: string;
  tapeHash: string;
  benchFrom: string;
  benchFromEventIndex: number;
  preBenchSwaps: number;
  poolFee: number;
  tickSpacing: number;
  ewma: { alphaBps: number; n: number; p10: string; p25: string; p50: string; p75: string; p90: string };
  hook: { baseFee: number; minFee: number; maxFee: number; kPipsPerTick: string; kRaw: string; alphaBps: number; ewmaRef: string };
  excursion: { cooldownBlocks: number; n: number; p50: number; p75: number; p90: number; p99: number };
  strategy: { width: number; margin: number; cooldown: number };
  rules: string[];
}

interface Line {
  k: string;
  bn: string;
  tick?: string;
}

/** sorted[⌊q·(n − 1)⌋] */
export function pctl<T extends bigint | number>(sorted: T[], q: number): T {
  if (!sorted.length) throw new Error("percentile of an empty set");
  return sorted[Math.floor(q * (sorted.length - 1))] as T;
}

/** The hook's EWMA state after every swap (CuratedRangeHook.afterSwap), from post-swap ticks. */
export function hookEwmaStates(ticks: number[], alphaBps = 1000): bigint[] {
  const a = BigInt(alphaBps);
  let ew = 0n;
  let last: number | undefined;
  const out: bigint[] = [];
  for (const t of ticks) {
    if (last !== undefined) ew = (a * BigInt(Math.abs(t - last)) * 1_000_000n + (10_000n - a) * ew) / 10_000n;
    last = t;
    out.push(ew);
  }
  return out;
}

/** Round to 2 significant figures, then to the nearest integer, at least 1 (k for the integer hook parameter). */
export function roundK(raw: number): number {
  if (!(raw > 0)) throw new Error(`k must be positive, got ${raw}`);
  const mag = 10 ** (Math.floor(Math.log10(raw)) - 1);
  return Math.max(1, Math.round(Math.round(raw / mag) * mag));
}

export function deriveParams(tapeDir: string, o: { alphaBps?: number; cooldown?: number; widthSpacings?: number } = {}): DerivedParams {
  const alphaBps = o.alphaBps ?? 1000;
  const cooldown = o.cooldown ?? 300;
  const widthSpacings = o.widthSpacings ?? 10;
  const meta = JSON.parse(readFileSync(join(tapeDir, "meta.json"), "utf8"));
  const ev = readFileSync(join(tapeDir, "tape.jsonl"), "utf8").replace(/\n$/, "").split("\n").map((l) => JSON.parse(l) as Line);
  const mid = Math.floor(ev.length / 2);
  const bench = BigInt((ev[mid] as Line).bn);
  const swaps = ev.filter((e) => e.k === "2").map((e) => ({ bn: BigInt(e.bn), tick: Number(e.tick) }));
  const pre = swaps.filter((s) => s.bn < bench);
  if (pre.length < 2) throw new Error(`only ${pre.length} swaps before benchFrom ${bench}`);

  const states = hookEwmaStates(pre.map((s) => s.tick), alphaBps).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const [p10, p25, p50, p75, p90] = [0.1, 0.25, 0.5, 0.75, 0.9].map((q) => pctl(states, q)) as [bigint, bigint, bigint, bigint, bigint];
  const baseFee = Number(meta.poolKey.fee);
  const minFee = Math.floor(baseFee / 5);
  const maxFee = 4 * baseFee;
  if (p50 <= p10) throw new Error(`EWMA median ${p50} <= p10 ${p10}: k undefined`);
  const kRaw = ((baseFee - minFee) * 1e6) / Number(p50 - p10);
  const k = roundK(kRaw);

  // excursion within the cooldown after each pre-bench swap (swaps in blocks (b, b + cooldown])
  const ex: number[] = [];
  let j = 0;
  for (let i = 0; i < pre.length; i++) {
    const s = pre[i] as { bn: bigint; tick: number };
    const end = s.bn + BigInt(cooldown);
    if (j < i + 1) j = i + 1;
    while (j < swaps.length && (swaps[j] as { bn: bigint }).bn <= end) j++;
    let m = 0;
    for (let x = i + 1; x < j; x++) m = Math.max(m, Math.abs((swaps[x] as { tick: number }).tick - s.tick));
    ex.push(m);
  }
  ex.sort((a, b) => a - b);
  const e = { p50: pctl(ex, 0.5), p75: pctl(ex, 0.75), p90: pctl(ex, 0.9), p99: pctl(ex, 0.99) };
  const spacing = Number(meta.poolKey.tickSpacing);
  const width = Math.max(widthSpacings * spacing, Math.ceil(e.p99 / spacing) * spacing);
  const margin = width - e.p75;
  if (margin < 0 || margin >= width) throw new Error(`margin ${margin} outside [0, ${width})`);

  return {
    schema: "janus.params/0.1",
    tape: tapeDir.split("/").pop() as string,
    tapeHash: meta.tapeHash,
    benchFrom: bench.toString(),
    benchFromEventIndex: mid,
    preBenchSwaps: pre.length,
    poolFee: baseFee,
    tickSpacing: spacing,
    ewma: { alphaBps, n: states.length, p10: p10.toString(), p25: p25.toString(), p50: p50.toString(), p75: p75.toString(), p90: p90.toString() },
    hook: { baseFee, minFee, maxFee, kPipsPerTick: String(k), kRaw: kRaw.toFixed(4), alphaBps, ewmaRef: p50.toString() },
    excursion: { cooldownBlocks: cooldown, n: ex.length, ...e },
    strategy: { width, margin, cooldown },
    rules: [
      "benchFrom = block of tape event ⌊total/2⌋ (ADR-013)",
      "EWMA = CuratedRangeHook state after every swap with block < benchFrom; percentile = sorted[⌊q·(n−1)⌋]",
      "baseFee = pool fee; minFee = baseFee/5; maxFee = 4·baseFee; EWMA_ref = median",
      "k = (baseFee − minFee)·1e6/(median − p10), 2 significant figures, nearest integer, ≥ 1",
      "excursion = max |Δtick| over swaps in (b, b+cooldown] after each pre-bench swap",
      "width = max(10·tickSpacing, p99 excursion rounded up to the spacing); margin = width − p75 excursion (ADR-027)",
    ],
  };
}

/** A {FixedFeeHook, CuratedRangeHook} × {StaticRange, BandRebalance} anchored benchmark config from derived parameters. */
export function matrixConfig(tapeDir: string, p: DerivedParams, outputs: { results: string; tearsheet: string }) {
  const fixed = { name: "FixedFeeHook", artifact: "FixedFeeHook.sol:FixedFeeHook", flags: "0x08C0",
    constructorArgs: { types: ["address", "uint24", "address[]"], values: ["$manager", String(p.poolFee), "$routers"] } };
  const h = p.hook;
  const curated = { name: "CuratedRangeHook", artifact: "CuratedRangeHook.sol:CuratedRangeHook", flags: "0x08C0", setBandAtBench: true,
    constructorArgs: {
      types: ["address", "address", "uint24", "uint24", "uint24", "uint256", "uint256", "uint256", "address[]"],
      values: ["$manager", "$curator", String(h.baseFee), String(h.minFee), String(h.maxFee), h.kPipsPerTick, String(h.alphaBps), h.ewmaRef, "$routers"] } };
  const s = p.strategy;
  const statik = { strategy: "StaticRange", strategyArgs: { width: String(s.width) } };
  const band = { strategy: "BandRebalance", strategyArgs: { width: String(s.width), margin: String(s.margin), cooldown: String(s.cooldown) } };
  return {
    tape: tapeDir,
    benchFrom: "0",
    withdrawalBlock: null,
    anchored: true,
    budgetBps: "1000",
    gasPriceWei: "1000000",
    refPriceCsv: null,
    outputs,
    derivedParams: { tapeHash: p.tapeHash, rules: "ADR-027 (cli/lib/params.ts)" },
    runs: [
      { id: "fixed-static", hook: fixed, ...statik },
      { id: "fixed-band", hook: fixed, ...band },
      { id: "curated-static", hook: curated, ...statik },
      { id: "curated-band", hook: curated, ...band },
    ],
  };
}
