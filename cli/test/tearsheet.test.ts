import { describe, expect, it } from "vitest";
import { SchemaError, validateTearsheet } from "../commands/benchmark.js";
import { canonicalHash, canonicalJson } from "../lib/canonical.js";

function minimal() {
  return {
    schema: "janus.tearsheet/0.1",
    tool: { version: "0.1.0", gitCommit: "abc", forgeVersion: "forge 1.9.0", solc: "0.8.26", v4CorePin: "v4.0.0@e502" },
    tape: { chainId: "130", poolManager: "0x1", poolId: "0x2", fromBlock: "1", toBlock: "2", fromBlockHash: "0x3", toBlockHash: "0x4", events: { total: 7499 }, tapeHash: "0xaa" },
    runs: [
      {
        id: "r", hook: { name: "FixedFeeHook", runtimeCodehash: "0xbb", buildInfoHash: "0xcc", address: "0x44", permissions: "0x08C0", constructorArgs: {} },
        strategy: { name: "StaticRange", runtimeCodehash: "0xdd", buildInfoHash: "0xee", params: { width: "250" } },
        config: { mode: "TWIN anchored", budget0: "1", budget1: "2", gasPriceWei: "1", benchFrom: "5", configHash: "0xff" },
        fidelity: { exactIn: "1", exactOut: "0", limit: "0", zeroMove: "0", ambiguous: "0", fail: "0", checkpointMismatches: "0" },
        metrics: { "full.lvrProxy": { value: "16", unit: "token1 wei (UNI)", label: "REANCHORING" } },
      },
    ],
    comparison: { baselineRunId: "b", headline: [], decomposition: [] },
    labels: { counterfactual: true, backgroundLiquidityExogenous: true, referencePriceEndogenous: true },
    hashes: { canonicalTearsheetHash: "0x00" },
    createdAt: "2026-11-27T00:00:00Z",
  };
}

describe("canonical tearsheet hash (ADR-011, TEARSHEET_SCHEMA)", () => {
  it("sorts keys, stringifies numbers, drops hashes and createdAt", () => {
    expect(canonicalJson({ b: 1, a: { d: 2n, c: [3, { z: 1, createdAt: "x" }] }, hashes: { h: 1 }, createdAt: "t" })).toBe(
      '{"a":{"c":["3",{"z":"1"}],"d":"2"},"b":"1"}',
    );
  });

  it("is stable under key order, time stamps and the hash field itself", () => {
    const a = minimal();
    const b = JSON.parse(JSON.stringify(a)) as ReturnType<typeof minimal>;
    b.createdAt = "2030-01-01T00:00:00Z";
    b.hashes.canonicalTearsheetHash = "0x1234";
    const reordered = Object.fromEntries(Object.entries(b).reverse());
    expect(canonicalHash(reordered)).toBe(canonicalHash(a));
  });

  it("U-10: changes whenever any bound hash changes", () => {
    const h0 = canonicalHash(minimal());
    const muts: ((t: ReturnType<typeof minimal>) => void)[] = [
      (t) => (t.tape.tapeHash = "0xab"),
      (t) => ((t.runs[0] as { hook: { runtimeCodehash: string } }).hook.runtimeCodehash = "0xbc"),
      (t) => ((t.runs[0] as { strategy: { buildInfoHash: string } }).strategy.buildInfoHash = "0xef"),
      (t) => ((t.runs[0] as { config: { configHash: string } }).config.configHash = "0xfe"),
      (t) => ((t.runs[0] as { metrics: Record<string, { value: string }> }).metrics["full.lvrProxy"]!.value = "17"),
    ];
    for (const mut of muts) {
      const t = minimal();
      mut(t);
      expect(canonicalHash(t)).not.toBe(h0);
    }
  });
});

describe("ADR-022: gitCommit is informational", () => {
  it("does not change the canonical hash", () => {
    const t = minimal();
    t.tool.gitCommit = "a-different-commit";
    expect(canonicalHash(t)).toBe(canonicalHash(minimal()));
  });
  it("code binding does", () => {
    const a = { ...minimal(), tool: { ...minimal().tool, codeBinding: { paths: { src: "aaa" } } } };
    const b = { ...minimal(), tool: { ...minimal().tool, codeBinding: { paths: { src: "bbb" } } } };
    expect(canonicalHash(a)).not.toBe(canonicalHash(b));
  });
});

describe("tearsheet schema (Ajv draft 2020-12)", () => {
  it("accepts a valid tearsheet", () => {
    expect(() => validateTearsheet(minimal())).not.toThrow();
  });
  it("rejects a metric with an unknown label", () => {
    const t = minimal();
    (t.runs[0] as { metrics: Record<string, { label: string }> }).metrics["full.lvrProxy"]!.label = "GUESS";
    expect(() => validateTearsheet(t)).toThrow(SchemaError);
  });
  it("rejects a missing required section", () => {
    const t = minimal() as Partial<ReturnType<typeof minimal>>;
    delete t.labels;
    expect(() => validateTearsheet(t)).toThrow(SchemaError);
  });
});
