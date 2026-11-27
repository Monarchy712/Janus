import { describe, expect, it } from "vitest";
import { fetchLogsAdaptive, isRangeError, isRateLimit, newFetcherState } from "../lib/logs.js";
import type { LogFilter, RawLog, Rpc } from "../lib/rpc.js";

const filter: LogFilter = { address: "0x1f98400000000000000000000000000000000004", topics: [["0x01"]] };
const mkLog = (bn: bigint, t0: `0x${string}` = "0x01"): RawLog => ({
  address: filter.address,
  topics: [t0],
  data: "0x",
  blockNumber: `0x${bn.toString(16)}`,
  blockHash: "0x00",
  transactionHash: "0x00",
  transactionIndex: "0x0",
  logIndex: "0x0",
});

/** One log per block in [0, 999]; ranges wider than `maxRange` fail with a range error. */
function mockRpc(maxRange: bigint, failMsg = "query exceeds max block range 100"): Rpc & { calls: [bigint, bigint][] } {
  const calls: [bigint, bigint][] = [];
  return {
    calls,
    chainId: async () => 130,
    blockNumber: async () => 999n,
    getBlockHeader: async (n) => ({ number: n, hash: "0x00", timestamp: n }),
    call: async () => "0x",
    getCode: async () => "0x",
    async getLogs(_f, from, to) {
      calls.push([from, to]);
      if (to - from + 1n > maxRange) throw new Error(failMsg);
      const out: RawLog[] = [];
      for (let b = from; b <= to && b < 1000n; b++) out.push(mkLog(b));
      return out;
    },
  };
}

describe("fetchLogsAdaptive (ADR-004 #4)", () => {
  it("tries the full range first and succeeds in one call when allowed", async () => {
    const rpc = mockRpc(10_000n);
    const st = newFetcherState();
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, st);
    expect(r.logs).toHaveLength(1000);
    expect(rpc.calls).toEqual([[0n, 999n]]);
    expect(st.knownGood).toBe(1000n);
  });

  it("halves on range errors, covers every block exactly once, and reuses the known-good size", async () => {
    const rpc = mockRpc(100n);
    const st = newFetcherState();
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, st);
    expect(r.logs.map((l) => BigInt(l.blockNumber))).toEqual([...Array(1000).keys()].map(BigInt));
    expect(st.knownGood).toBeLessThanOrEqual(100n);
    // after learning the size, a second fetch starts at the known-good size (no failures)
    const failuresBefore = st.failures;
    await fetchLogsAdaptive(rpc, filter, 0n, 999n, st);
    expect(st.failures).toBe(failuresBefore);
  });

  it("goes down to 1 block, then throws if even that fails", async () => {
    const rpc = mockRpc(0n);
    const st = newFetcherState();
    await expect(fetchLogsAdaptive(rpc, filter, 0n, 7n, st, { maxRetries: 0, sleep: async () => {} })).rejects.toThrow(
      /eth_getLogs failed/,
    );
    expect(rpc.calls.at(-1)).toEqual([0n, 0n]);
  });

  it("stops at the cap and reports truncation (ADR-004 #5)", async () => {
    const rpc = mockRpc(10n);
    const st = newFetcherState();
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, st, { cap: 25 });
    expect(r.truncated).toBe(true);
    expect(r.logs.length).toBeGreaterThanOrEqual(25);
    expect(r.logs.length).toBeLessThan(1000);
  });

  it("backs off on rate limits instead of halving", async () => {
    let n = 0;
    const rpc = mockRpc(10_000n);
    const inner = rpc.getLogs;
    rpc.getLogs = async (f, a, b) => {
      if (n++ < 2) throw Object.assign(new Error("Too Many Requests"), { status: 429 });
      return inner(f, a, b);
    };
    const st = newFetcherState();
    const sleeps: number[] = [];
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, st, { sleep: async (ms) => void sleeps.push(ms) });
    expect(r.logs).toHaveLength(1000);
    expect(sleeps).toHaveLength(2);
    expect(st.knownGood).toBe(1000n);
  });

  it("classifies errors", () => {
    expect(isRangeError("eth_getLogs is limited to a 10,000 range")).toBe(true);
    expect(isRangeError("Log response size exceeded")).toBe(true);
    expect(isRangeError("rate limit exceeded")).toBe(false);
    expect(isRateLimit("Too Many Requests")).toBe(true);
  });
});
