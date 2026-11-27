import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { segmentsOf, type BenchCfg } from "../commands/benchmark.js";
import { deriveParams, hookEwmaStates, matrixConfig, pctl, roundK } from "../lib/params.js";

const POOL1 = "tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0";

describe("ADR-027 parameter derivation", () => {
  it("reproduces the committed pool-1 parameters (ADR-013/016) from the tape alone", () => {
    const p = deriveParams(POOL1);
    expect(p.benchFrom).toBe("64167113"); // ADR-013
    expect(p.preBenchSwaps).toBe(3742);
    // ADR-016: p10 133,254; p25 207,969; median 355,669; p75 587,390; p90 1,127,692
    expect([p.ewma.p10, p.ewma.p25, p.ewma.p50, p.ewma.p75, p.ewma.p90]).toEqual(["133254", "207969", "355669", "587390", "1127692"]);
    expect(p.hook).toMatchObject({ baseFee: 2500, minFee: 500, maxFee: 10000, kPipsPerTick: "9000", alphaBps: 1000, ewmaRef: "355669" });
    expect(Number(p.hook.kRaw)).toBeCloseTo(8992.2, 1); // ADR-016 "≈ 8,992, rounded"
    // ADR-016: excursion p50 6, p75 15, p90 29, p99 80; margin = 250 − 15
    expect(p.excursion).toMatchObject({ p50: 6, p75: 15, p90: 29, p99: 80 });
    expect(p.strategy).toEqual({ width: 250, margin: 235, cooldown: 300 });
  });

  it("generates the committed pool-1 hook and strategy arguments", () => {
    const cfg = matrixConfig(POOL1, deriveParams(POOL1), { results: "r.json", tearsheet: "t.json" });
    const committed = JSON.parse(readFileSync("janus.config.json", "utf8")) as { runs: { id: string; hook: unknown; strategyArgs: unknown }[] };
    for (const r of cfg.runs) {
      const c = committed.runs.find((x) => x.id === r.id);
      expect(r.hook).toEqual(c?.hook);
      expect(r.strategyArgs).toEqual(c?.strategyArgs);
    }
  });

  it("follows CuratedRangeHook.afterSwap: the first swap seeds, integer EWMA", () => {
    expect(hookEwmaStates([10, 20, 20, 0])).toEqual([0n, 1_000_000n, 900_000n, 2_810_000n]);
  });

  it("uses sorted[⌊q·(n−1)⌋] and rounds k to 2 significant figures then an integer", () => {
    expect(pctl([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(pctl([1, 2, 3, 4], 0.5)).toBe(2);
    expect(roundK(8992.2)).toBe(9000);
    expect(roundK(1.6469)).toBe(2);
    expect(roundK(0.3)).toBe(1);
    expect(roundK(123.4)).toBe(120);
  });
});

describe("ADR-027 pool-2 config", () => {
  const POOL2 = "tapes/0xa06fe0abc6419e4059e56db2c78ce38ebe941af0932e52213a2a95d1bbad52ea";
  it("is generated from the tape, has no withdrawal split, and matches the committed janus.base.config.json", () => {
    const cfg = matrixConfig(POOL2, deriveParams(POOL2), { results: "reports/pool2/results.json", tearsheet: "reports/pool2/tearsheet.json" });
    expect(cfg.withdrawalBlock).toBeNull();
    expect(segmentsOf(cfg as unknown as BenchCfg)).toEqual(["full"]);
    expect(segmentsOf(JSON.parse(readFileSync("janus.config.json", "utf8")) as BenchCfg)).toEqual(["full", "preWithdrawal", "postWithdrawal"]);
    expect(JSON.parse(readFileSync("janus.base.config.json", "utf8"))).toEqual(cfg);
  });
});

