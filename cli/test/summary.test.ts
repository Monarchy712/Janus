import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyTape } from "../commands/tape-verify.js";
import { buildProgram } from "../index.js";
import {
  benchmarkSummary,
  calibrateSummary,
  conclude,
  fmtAmount,
  probeSummary,
  validateSummary,
  verifySummary,
} from "../lib/summary.js";

/** Run the CLI in-process with stderr.isTTY forced to `tty`; returns what went to stdout and stderr. */
async function runCli(argv: string[], tty: boolean) {
  const out: string[] = [];
  const err: string[] = [];
  const had = Object.prototype.hasOwnProperty.call(process.stderr, "isTTY");
  const prev = process.stderr.isTTY;
  (process.stderr as { isTTY?: boolean }).isTTY = tty;
  const o = vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => (out.push(String(s)), true));
  const e = vi.spyOn(process.stderr, "write").mockImplementation((s: string | Uint8Array) => (err.push(String(s)), true));
  try {
    await buildProgram().parseAsync(["node", "janus", ...argv]);
  } finally {
    o.mockRestore();
    e.mockRestore();
    if (had) (process.stderr as { isTTY?: boolean }).isTTY = prev;
    else delete (process.stderr as { isTTY?: boolean }).isTTY;
  }
  const code = process.exitCode;
  process.exitCode = 0;
  return { stdout: out.join(""), stderr: err.join(""), code };
}

const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("conclusion line (presentation only)", () => {
  it("leaves stdout byte-identical and prints the conclusion only when stderr is a TTY", async () => {
    // stdout as main printed it before the conclusion lines existed
    const before = JSON.stringify(await verifyTape("tapes/fixture"), null, 2) + "\n";
    const piped = await runCli(["tape", "verify", "--tape", "tapes/fixture"], false);
    const tty = await runCli(["tape", "verify", "--tape", "tapes/fixture"], true);
    expect(piped.code).toBe(0);
    expect(tty.code).toBe(0);
    expect(piped.stdout).toBe(before);
    expect(tty.stdout).toBe(before);
    expect(piped.stderr).not.toMatch(/[✔✘]/);
    expect(tty.stderr).toMatch(/^✔ Tape verified: [\d,]+ events, hash matches\.\n$/m);
  });

  it("does the same for report (stdout is the output path)", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-sum-"));
    tmp.push(d);
    const html = join(d, "index.html");
    const piped = await runCli(["report", "--output", html], false);
    const tty = await runCli(["report", "--output", html], true);
    expect(piped.stdout).toBe(html + "\n");
    expect(tty.stdout).toBe(html + "\n");
    expect(piped.stderr).not.toMatch(/[✔✘]/);
    expect(tty.stderr).toContain(`✔ Report written: ${html}\n`);
  });

  it("conclude() writes nothing to a stream that is not a TTY", () => {
    const w: string[] = [];
    conclude("x", { isTTY: false, write: (s: string) => w.push(s) });
    conclude("y", { write: (s: string) => w.push(s) });
    conclude(["a", "b"], { isTTY: true, write: (s: string) => w.push(s) });
    expect(w).toEqual(["a\n", "b\n"]);
  });
});

describe("conclusion text is built from returned values", () => {
  it("formats token amounts with bigint rounding", () => {
    expect(fmtAmount(11951627979899555059n, 18)).toBe("+11.95");
    expect(fmtAmount(-9382270714683361020775n, 18)).toBe("-9,382.27");
    expect(fmtAmount(1966149360312678482n, 18)).toBe("+1.97");
    expect(fmtAmount(4n, 18)).toBe("0.00");
    expect(fmtAmount(1_234_567n, 6)).toBe("+1.23");
  });

  it("calibration: pass and fail", () => {
    const s = { swaps: "7478", modeHistogram: { FAIL: "0", EXACT_IN: "6673", EXACT_OUT: "805" }, checkpointsCompared: "15", checkpointMismatches: "0" };
    expect(calibrateSummary(true, s, "r.json")).toBe("✔ Calibration passed: 7,478 of 7,478 swaps reproduced exactly, 15/15 checkpoints match.");
    expect(calibrateSummary(false, { ...s, modeHistogram: { FAIL: "3" }, checkpointMismatches: "1" }, "r.json")).toBe(
      "✘ Calibration failed: 3 of 7,478 swaps did not match, 1 checkpoint mismatch. Details: r.json",
    );
    expect(calibrateSummary(false, null, "r.json")).toMatch(/^✘ Calibration failed before writing a report/);
  });

  it("pool validate names the failed checks", () => {
    const checks = [
      { name: "hooks == 0", pass: false },
      { name: "fee is static", pass: true },
    ];
    expect(validateSummary({ pass: false, checks, archive: null })).toBe("✘ Pool rejected: 1 of 2 checks failed: hooks == 0.");
    expect(validateSummary({ pass: true, checks: [checks[1]!], archive: { ok: true } })).toBe("✔ Pool accepted: all 1 check passed.");
    expect(validateSummary({ pass: false, checks, archive: { ok: false } })).toMatch(/^✘ The RPC cannot read archive state/);
  });

  it("tape verify and rpc probe", () => {
    expect(verifySummary({ ok: false, errors: ["tapeHash 0x1 != meta 0x2"], events: 3, rpcChecked: false })).toBe(
      "✘ Tape verification failed: 1 problem, first: tapeHash 0x1 != meta 0x2.",
    );
    expect(probeSummary({ chain: "unichain", chainId: 130, chainIdOk: true, archive: { ok: true }, largestPoolFilteredGetLogsRange: "1000" })).toBe(
      "✔ RPC ready: unichain (chain 130), archive reads work, eth_getLogs up to 1,000 blocks per call.",
    );
    expect(probeSummary({ chain: "unichain", chainId: 1, chainIdOk: false, archive: null, largestPoolFilteredGetLogsRange: null })).toMatch(/^✘/);
  });

  it("benchmark: the first full-period comparison, with its label", () => {
    const runs = [
      { id: "fixed-static", hook: "FixedFeeHook", strategy: "StaticRange" },
      { id: "curated-static", hook: "CuratedRangeHook", strategy: "StaticRange" },
    ];
    const h = (segment: string, value: string) => ({
      candidate: "curated-static",
      baseline: "fixed-static",
      segment,
      deltaHedgedLpPnl: { value, unit: "token1 wei (UNI)", label: "REANCHORING" },
    });
    expect(benchmarkSummary({ runs, headlines: [h("full", "11951627979899555059"), h("preWithdrawal", "-1")] }, 18, "reports/results.json")).toEqual([
      "✔ Benchmark done: CuratedRangeHook +11.95 UNI hedged vs FixedFeeHook, both StaticRange (estimate, REANCHORING).",
      "  Results: reports/results.json. Render them with: janus report",
    ]);
  });
});
