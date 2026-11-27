import { describe, expect, it } from "vitest";
import { probeRpc, validatePool } from "../commands/pool-validate.js";
import { newFetcherState } from "../lib/logs.js";
import { poolIdOf } from "../lib/pool.js";
import { initLog, KEY, mockChain, swapLog } from "./mockchain.js";

const ID = poolIdOf(KEY);
const swaps = (n: number, from = 101n) => Array.from({ length: n }, (_, i) => swapLog(ID, from + BigInt(Math.floor(i / 4)), i % 4));

describe("poolIdOf (U-02, TS side)", () => {
  it("matches a known v4 PoolId recomputation", () => {
    // hookless key; value cross-checked against Solidity PoolIdLibrary.toId in test/unit/PoolId.t.sol
    expect(ID).toBe("0xbd0f3a7cf4cf5f48ebe850474c8c0012fa5fe893ab811a8b8743a52b83aa8939");
    expect(poolIdOf({ ...KEY, fee: 500 })).not.toBe(ID);
  });
});

describe("validatePool (mock transport)", () => {
  it("passes a hookless static-fee pool with an in-window swap count", async () => {
    const rpc = mockChain([initLog(KEY, 100n), ...swaps(2_500)], { finalized: 2_000n });
    const r = await validatePool(rpc, ID, newFetcherState());
    expect(r.pass).toBe(true);
    expect(r.meetsSelectionRule).toBe(true);
    expect(r.swapCount).toBe("2500");
    expect(r.poolKey).toEqual(KEY);
    expect(r.initialize?.blockNumber).toBe("100");
    expect(r.tokens.map((t) => t.decimals)).toEqual([8, 8]);
  });

  it("reports '>30000' and stops counting at the cap (ADR-004 #5)", async () => {
    const rpc = mockChain([initLog(KEY, 100n), ...swaps(31_000)], { finalized: 9_000n });
    const r = await validatePool(rpc, ID, newFetcherState());
    expect(r.swapCount).toBe(">30000");
    expect(r.swapCountCapped).toBe(true);
    expect(r.meetsSelectionRule).toBe(false);
  });

  it("fails when Initialize is missing", async () => {
    const r = await validatePool(mockChain([]), ID, newFetcherState());
    expect(r.pass).toBe(false);
    expect(r.checks.find((c) => c.name === "Initialize found")?.pass).toBe(false);
  });

  it("rejects hooks != 0 and dynamic fees", async () => {
    const hooked = { ...KEY, hooks: "0x00000000000000000000000000000000000008c0" as const };
    const r1 = await validatePool(mockChain([initLog(hooked, 100n)]), poolIdOf(hooked), newFetcherState());
    expect(r1.checks.find((c) => c.name === "hooks == 0")?.pass).toBe(false);
    const dyn = { ...KEY, fee: 0x800000 };
    const r2 = await validatePool(mockChain([initLog(dyn, 100n)]), poolIdOf(dyn), newFetcherState());
    expect(r2.checks.find((c) => c.name.startsWith("static fee"))?.pass).toBe(false);
  });

  it("detects a PoolId that does not match the Initialize key", async () => {
    const wrongId = poolIdOf({ ...KEY, tickSpacing: 10 });
    const r = await validatePool(mockChain([initLog(KEY, 100n, wrongId)]), wrongId, newFetcherState());
    expect(r.checks.find((c) => c.name === "PoolId recomputes")?.pass).toBe(false);
  });

  it("flags a non-archive RPC", async () => {
    const r = await validatePool(mockChain([initLog(KEY, 100n), ...swaps(2_100)], { archive: false, finalized: 2_000n }), ID, newFetcherState());
    expect(r.archive?.ok).toBe(false);
    expect(r.pass).toBe(false);
  });

  it("works under a 50-block getLogs cap", async () => {
    const rpc = mockChain([initLog(KEY, 100n), ...swaps(2_200)], { finalized: 2_000n, maxRange: 50n });
    const st = newFetcherState();
    const r = await validatePool(rpc, ID, st);
    expect(r.swapCount).toBe("2200");
    expect(st.knownGood).toBeLessThanOrEqual(50n);
  });
});

describe("ADR-008 history span", () => {
  it("rejects a pool initialized more than 5,200,000 blocks before finalized, without counting swaps", async () => {
    const rpc = mockChain([initLog(KEY, 100n), ...swaps(2_500)], { finalized: 5_200_101n });
    const st = newFetcherState();
    const r = await validatePool(rpc, ID, st);
    expect(r.historySpanBlocks).toBe("5200001");
    expect(r.checks.find((c) => c.name.startsWith("history span"))?.pass).toBe(false);
    expect(r.swapCount).toBe("not counted");
    expect(r.meetsSelectionRule).toBe(false);
    expect(st.calls).toBe(0); // no eth_getLogs swap scan at all
  });
  it("accepts a span of exactly 5,200,000 blocks", async () => {
    const r = await validatePool(mockChain([initLog(KEY, 100n), ...swaps(2_500)], { finalized: 5_200_100n, maxRange: 1_000_000n }), ID, newFetcherState());
    expect(r.checks.find((c) => c.name.startsWith("history span"))?.pass).toBe(true);
    expect(r.swapCount).toBe("2500");
  });
});

describe("finalizedBlock fallback (ADR-006)", () => {
  it("uses latest - 43200 when the finalized tag is unsupported", async () => {
    const rpc = mockChain([initLog(KEY, 100n), ...swaps(2_100)], { finalized: 2_000n, noFinalizedTag: true });
    const r = await validatePool(rpc, ID, newFetcherState());
    expect(r.finalizedSource).toBe("latest-43200");
    expect(r.finalizedBlock).toBe("2000");
    expect(r.swapCount).toBe("2100");
  });
});

describe("probeRpc", () => {
  it("finds the largest working pool-filtered range", async () => {
    const r = await probeRpc(mockChain([], { finalized: 50_000n, maxRange: 10_000n }), ID);
    expect(r.chainIdOk).toBe(true);
    expect(r.largestPoolFilteredGetLogsRange).toBe("10000");
  });
});
