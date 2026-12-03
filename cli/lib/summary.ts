import { fmtInt } from "../site/format.js";

/**
 * One plain-English conclusion line (sometimes two) at the end of a command, for a person reading a terminal.
 * Presentation only: every value comes from what the command already returned, stdout is never touched, and the
 * line is written to stderr only when stderr is a TTY, so pipes, CI and tests see exactly the old output.
 */
export interface Stream {
  isTTY?: boolean;
  write(s: string): unknown;
}

export function conclude(lines: string | string[], stream: Stream = process.stderr): void {
  if (!stream.isTTY) return;
  for (const l of Array.isArray(lines) ? lines : [lines]) stream.write(l + "\n");
}

const OK = "✔";
const NO = "✘";
const plural = (n: bigint | number, one: string, many = one + "s") => `${fmtInt(n)} ${BigInt(n) === 1n ? one : many}`;

/** `amount` base units of a token with `decimals` → "+11.95" (rounded half away from zero, `dp` decimals). */
export function fmtAmount(amount: bigint, decimals: number, dp = 2): string {
  const neg = amount < 0n;
  const a = neg ? -amount : amount;
  const den = 10n ** BigInt(decimals);
  const scale = 10n ** BigInt(dp);
  const q = (a * scale * 2n + den) / (den * 2n);
  const text = fmtInt(q / scale) + (dp > 0 ? "." + (q % scale).toString().padStart(dp, "0") : "");
  return (q === 0n ? "" : neg ? "-" : "+") + text;
}

export function verifySummary(r: { ok: boolean; errors: string[]; events: number; rpcChecked: boolean }): string {
  if (r.ok) return `${OK} Tape verified: ${plural(r.events, "event")}, hash matches${r.rpcChecked ? ", block hashes match the chain" : ""}.`;
  return `${NO} Tape verification failed: ${plural(r.errors.length, "problem")}${r.errors[0] ? `, first: ${r.errors[0]}` : ""}.`;
}

interface CalSummary {
  swaps: string;
  modeHistogram: Record<string, string>;
  checkpointsCompared: string;
  checkpointMismatches: string;
  nonSwapFailures?: string;
  settleViolations?: string;
  halted?: boolean;
}

export function calibrateSummary(passed: boolean, s: CalSummary | null, report: string): string {
  if (!s) return `${NO} Calibration failed before writing a report; see the forge output above.`;
  const swaps = BigInt(s.swaps);
  const fails = BigInt(s.modeHistogram.FAIL ?? "0");
  const cps = BigInt(s.checkpointsCompared);
  const cpBad = BigInt(s.checkpointMismatches);
  const cpText = cps === 0n ? "no checkpoints to compare" : `${fmtInt(cps - cpBad)}/${fmtInt(cps)} checkpoints match`;
  if (passed) return `${OK} Calibration passed: ${fmtInt(swaps - fails)} of ${fmtInt(swaps)} swaps reproduced exactly, ${cpText}.`;
  const why: string[] = [];
  if (fails) why.push(`${fmtInt(fails)} of ${fmtInt(swaps)} swaps did not match`);
  if (cpBad) why.push(`${plural(cpBad, "checkpoint mismatch", "checkpoint mismatches")}`);
  if (BigInt(s.nonSwapFailures ?? "0")) why.push(`${plural(BigInt(s.nonSwapFailures!), "non-swap event")} failed`);
  if (BigInt(s.settleViolations ?? "0")) why.push(`${plural(BigInt(s.settleViolations!), "settle violation")}`);
  if (s.halted) why.push("the replay halted");
  return `${NO} Calibration failed: ${why.length ? why.join(", ") : "see the forge output above"}. Details: ${report}`;
}

interface BenchResults {
  runs: { id: string; hook: string; strategy: string }[];
  headlines: { candidate: string; baseline: string; segment: string; deltaHedgedLpPnl: { value: string; unit: string; label: string } }[];
}

/** `token1Decimals` comes from the tape's meta.json (the benchmark reads the same file). */
export function benchmarkSummary(r: BenchResults, token1Decimals: number, resultsPath: string): string[] {
  const full = r.headlines.filter((h) => h.segment === "full");
  const h = full[0];
  if (!h) return [`${OK} Benchmark done: ${plural(r.runs.length, "run")} on the same tape. Results: ${resultsPath}`];
  const run = (id: string) => r.runs.find((x) => x.id === id);
  const c = run(h.candidate);
  const b = run(h.baseline);
  const sym = /\(([^)]+)\)\s*$/.exec(h.deltaHedgedLpPnl.unit)?.[1] ?? "token1";
  const label = h.deltaHedgedLpPnl.label;
  const kind = label === "EXACT" ? "exact" : `estimate, ${label}`;
  const same = c && b && c.strategy === b.strategy ? `, both ${c.strategy}` : "";
  const amount = fmtAmount(BigInt(h.deltaHedgedLpPnl.value), token1Decimals);
  const more = full.length > 1 ? ` (+${plural(full.length - 1, "more comparison", "more comparisons")})` : "";
  return [
    `${OK} Benchmark done: ${c?.hook ?? h.candidate} ${amount} ${sym} hedged vs ${b?.hook ?? h.baseline}${same} (${kind}).`,
    `  Results: ${resultsPath}${more}. Render them with: janus report`,
  ];
}

export function reportSummary(output: string): string {
  return `${OK} Report written: ${output}`;
}

export function siteSummary(files: string[], outDir: string): string {
  return `${OK} Site built: ${plural(files.length, "page")}. Open ${files[0] ?? `${outDir}/index.html`}`;
}

export function paramsSummary(p: { preBenchSwaps: number; benchFrom: string }, out: string, emitConfig?: string): string[] {
  const lines = [`${OK} Parameters derived from the ${plural(p.preBenchSwaps, "swap")} before block ${p.benchFrom}, where the benchmark starts. Saved: ${out}`];
  if (emitConfig) lines.push(`  Benchmark config written: ${emitConfig}`);
  return lines;
}

export function validateSummary(r: { pass: boolean; checks: { name: string; pass: boolean }[]; archive: null | { ok: boolean } }): string {
  if (r.archive && !r.archive.ok) return `${NO} The RPC cannot read archive state, so the pool could not be fully checked.`;
  const failed = r.checks.filter((c) => !c.pass);
  if (r.pass) return `${OK} Pool accepted: all ${plural(r.checks.length, "check")} passed.`;
  return `${NO} Pool rejected: ${fmtInt(failed.length)} of ${plural(r.checks.length, "check")} failed: ${failed.map((c) => c.name).join(", ")}.`;
}

export function probeSummary(r: {
  chain: string;
  chainId: number;
  chainIdOk: boolean;
  archive: null | { ok: boolean };
  largestPoolFilteredGetLogsRange: string | null;
}): string {
  if (!r.chainIdOk) return `${NO} RPC check failed: the RPC is on chain ${r.chainId}, not ${r.chain}.`;
  if (r.archive && !r.archive.ok) return `${NO} RPC check failed: the RPC cannot read archive state.`;
  if (r.largestPoolFilteredGetLogsRange === null) return `${NO} RPC check failed: pool-filtered eth_getLogs did not work.`;
  return `${OK} RPC ready: ${r.chain} (chain ${r.chainId}), archive reads work, eth_getLogs up to ${fmtInt(BigInt(r.largestPoolFilteredGetLogsRange))} blocks per call.`;
}
