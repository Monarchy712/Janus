import { describe, expect, it } from "vitest";
import { newFetcherState } from "../lib/logs.js";
import { fetchLogsParallel, StallError } from "../lib/parallel.js";
import { poolIdOf } from "../lib/pool.js";
import type { RawLog } from "../lib/rpc.js";
import { KEY, mockChain, PM, swapLog } from "./mockchain.js";

const ID = poolIdOf(KEY);
const logs = Array.from({ length: 3_000 }, (_, i) => swapLog(ID, BigInt(i), 0));
const filter = { address: PM, topics: [null, ID] as (`0x${string}` | null)[] };

describe("fetchLogsParallel", () => {
  it("learns the window size, fetches concurrently and returns logs in block order", async () => {
    const st = newFetcherState();
    const r = await fetchLogsParallel(mockChain(logs, { finalized: 2_999n, maxRange: 100n }), filter, 0n, 2_999n, st);
    expect(st.knownGood).toBe(100n); // refined up to the provider cap, not a power-of-two fraction
    expect(r.logs.map((l) => Number(BigInt(l.blockNumber)))).toEqual([...Array(3000).keys()]);
    expect(r.truncated).toBe(false);
    // the range ledger is contiguous
    for (let i = 1; i < r.ledger.length; i++) expect(r.ledger[i]?.from).toBe((r.ledger[i - 1]?.to ?? 0n) + 1n);
    expect(r.concurrency.initial).toBe(4);
  });

  it("stops at the cap in block order", async () => {
    const st = newFetcherState();
    const r = await fetchLogsParallel(mockChain(logs, { finalized: 2_999n, maxRange: 100n }), filter, 0n, 2_999n, st, { cap: 1_001 });
    expect(r.truncated).toBe(true);
    expect(r.logs.length).toBeGreaterThanOrEqual(1_001);
    expect(r.logs.length).toBeLessThan(3_000);
  });

  it("desc order: newest windows first, logs still returned ascending, cap stops early", async () => {
    const st = newFetcherState();
    const r = await fetchLogsParallel(mockChain(logs, { finalized: 2_999n, maxRange: 100n }), filter, 0n, 2_999n, st, { cap: 250, order: "desc" });
    expect(r.truncated).toBe(true);
    expect(r.coveredTo).toBe(2_999n);
    expect(r.coveredFrom).toBeGreaterThan(2_000n);
    const bns = r.logs.map((l) => Number(BigInt(l.blockNumber)));
    expect(bns).toEqual([...bns].sort((a, b) => a - b));
    expect(bns[0]).toBe(Number(r.coveredFrom));
    const full = await fetchLogsParallel(mockChain(logs, { finalized: 2_999n, maxRange: 100n }), filter, 0n, 2_999n, newFetcherState(), { order: "desc" });
    expect(full.logs).toHaveLength(3_000);
    expect(full.truncated).toBe(false);
  });

  it("drops concurrency on repeated rate limits", async () => {
    const rpc = mockChain(logs, { finalized: 2_999n, maxRange: 100n });
    const inner = rpc.getLogs;
    let n = 0;
    rpc.getLogs = async (f, a, b) => {
      if (n++ % 3 === 1) throw Object.assign(new Error("429 Too Many Requests"), { status: 429 });
      return inner(f, a, b);
    };
    const st = newFetcherState();
    const r = await fetchLogsParallel(rpc, filter, 0n, 2_999n, st, { sleep: async () => {} });
    expect(r.logs).toHaveLength(3_000);
    expect(r.rateLimits).toBeGreaterThan(0);
    expect(r.concurrency.min).toBeLessThan(4);
  });

  it("align: window starts sit on a fixed grid, so a later toBlock reuses cached windows", async () => {
    const store = new Map<string, RawLog[]>();
    const cache = { get: (a: bigint, b: bigint) => store.get(`${a}-${b}`), put: (a: bigint, b: bigint, l: RawLog[]) => void store.set(`${a}-${b}`, l) };
    const rpc = mockChain(logs, { finalized: 2_999n });
    const st = newFetcherState();
    st.knownGood = 100n;
    const r1 = await fetchLogsParallel(rpc, filter, 37n, 2_500n, st, { cache, align: true });
    expect(r1.ledger[0]).toMatchObject({ from: 37n, to: 99n });
    expect(r1.ledger[1]).toMatchObject({ from: 100n, to: 199n });
    const calls = st.calls;
    const r2 = await fetchLogsParallel(rpc, filter, 137n, 2_999n, st, { cache, align: true });
    expect(r2.logs).toHaveLength(2_999 - 137 + 1);
    expect(st.calls - calls).toBe(6); // only 137-199 and 2,500-2,999 are new
  });

  it("serves windows from the cache", async () => {
    const store = new Map<string, RawLog[]>();
    const cache = { get: (a: bigint, b: bigint) => store.get(`${a}-${b}`), put: (a: bigint, b: bigint, l: RawLog[]) => void store.set(`${a}-${b}`, l) };
    const rpc = mockChain(logs, { finalized: 2_999n, maxRange: 100n });
    const st = newFetcherState();
    await fetchLogsParallel(rpc, filter, 0n, 2_999n, st, { cache });
    const calls = st.calls;
    const r2 = await fetchLogsParallel(rpc, filter, 0n, 2_999n, st, { cache });
    expect(st.calls).toBe(calls);
    expect(r2.ledger.every((w) => w.cached)).toBe(true);
  });

  it("raises StallError when nothing completes within the stall window", async () => {
    const rpc = mockChain(logs, { finalized: 2_999n });
    rpc.getLogs = async () => {
      throw new Error("connection reset");
    };
    const st = newFetcherState();
    st.knownGood = 1_000n;
    await expect(fetchLogsParallel(rpc, filter, 0n, 2_999n, st, { sleep: async () => {}, stallMs: 0 })).rejects.toBeInstanceOf(StallError);
  });
});
