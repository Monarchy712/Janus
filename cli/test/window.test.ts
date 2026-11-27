import { describe, expect, it } from "vitest";
import { validatePool } from "../commands/pool-validate.js";
import { CHAINS } from "../lib/chains.js";
import { fetchLogsAdaptive, newFetcherState } from "../lib/logs.js";
import { fetchLogsParallel } from "../lib/parallel.js";
import type { Rpc } from "../lib/rpc.js";
import { ArchiveTokenError, windowGuard, WindowError } from "../lib/window.js";
import { ID } from "./fixtures.js";
import { initLog, KEY, mockChain, PM, SV, swapLog } from "./mockchain.js";

const BASE = CHAINS.base;
/** Unichain mock re-addressed as Base (see chains.test.ts). */
function asBase(rpc: Rpc): Rpc {
  const toU = (a: `0x${string}`) => (a === BASE.poolManager ? PM : a === BASE.stateView ? SV : a);
  return { ...rpc, chainId: async () => 8453, getLogs: (f, a, b) => rpc.getLogs({ ...f, address: toU(f.address) }, a, b), call: (t, d, b) => rpc.call(toU(t), d, b), getCode: (a, b) => rpc.getCode(toU(a), b) };
}
/** Count block-addressed calls and the lowest block seen. */
function spy(rpc: Rpc) {
  const s = { lowest: undefined as bigint | undefined, calls: 0 };
  const note = (b: bigint | "latest") => {
    s.calls++;
    if (b !== "latest" && (s.lowest === undefined || b < s.lowest)) s.lowest = b;
  };
  const r: Rpc = { ...rpc, getLogs: (f, a, b) => (note(a), rpc.getLogs(f, a, b)), call: (t, d, b) => (note(b), rpc.call(t, d, b)), getCode: (a, b) => (note(b), rpc.getCode(a, b)) };
  return { r, s };
}

describe("ADR-024 archive window guard", () => {
  it("refuses calls below finalized − span before they reach the provider", async () => {
    const { r, s } = spy(mockChain([], { finalized: 10_000n }));
    const g = windowGuard(r, 1_000n);
    expect(await g.windowStart()).toBe(9_000n);
    await expect(g.getLogs({ address: PM, topics: [] }, 8_999n, 9_100n)).rejects.toBeInstanceOf(WindowError);
    await expect(g.call(SV, "0x00", 8_999n)).rejects.toBeInstanceOf(WindowError);
    await expect(g.getCode(SV, 1n)).rejects.toBeInstanceOf(WindowError);
    expect(s.calls).toBe(0);
    await g.getCode(SV, 9_000n);
    await g.call(SV, "0x00", "latest");
    expect(s.calls).toBe(2);
  });

  it("turns a personal-token refusal into ArchiveTokenError naming the call, and the fetchers never retry it", async () => {
    const m = mockChain([], { finalized: 10_000n });
    let n = 0;
    m.getLogs = async () => {
      n++;
      throw new Error("RPC Request failed. | Archive requests require a personal token");
    };
    const g = windowGuard(m, 5_000n);
    await expect(g.getLogs({ address: PM, topics: [] }, 9_000n, 9_010n)).rejects.toThrow(/eth_getLogs\(9000-9010\).*personal token/);
    n = 0;
    await expect(fetchLogsAdaptive(g, { address: PM, topics: [] }, 9_000n, 9_010n, newFetcherState(), { sleep: async () => {} })).rejects.toBeInstanceOf(ArchiveTokenError);
    expect(n).toBe(1);
    n = 0;
    const st = newFetcherState();
    st.knownGood = 5n;
    await expect(fetchLogsParallel(g, { address: PM, topics: [] }, 9_000n, 9_010n, st, { sleep: async () => {} })).rejects.toBeInstanceOf(ArchiveTokenError);
    expect(n).toBeLessThanOrEqual(4); // one attempt per worker at most, no retries
  });

  it("starts the adaptive fetcher at the provider maximum (maxRange)", async () => {
    const seen: bigint[] = [];
    const m = mockChain([], { finalized: 300_000n });
    m.getLogs = async (_f, a, b) => (seen.push(b - a + 1n), []);
    const st = newFetcherState();
    st.maxRange = 50_000n;
    await fetchLogsAdaptive(m, { address: PM, topics: [] }, 1n, 120_000n, st);
    expect(seen).toEqual([50_000n, 50_000n, 20_000n]);
  });
});

describe("ADR-024 window pre-check before the Initialize binary search", () => {
  it("rejects a pool already initialized at the window start with one probe and no lower calls", async () => {
    const fin = 3_000_000n;
    const { r, s } = spy(asBase(mockChain([initLog(KEY, 100_000n), swapLog(ID, 100_001n)], { finalized: fin })));
    const g = windowGuard(r, 2_592_000n);
    const v = await validatePool(g, ID, newFetcherState(), { chain: BASE });
    expect(v.pass).toBe(false);
    const c = v.checks.find((x) => x.name.startsWith("not initialized at the window start"));
    expect(c?.pass).toBe(false);
    expect(c?.detail).toMatch(/older than the window; not searched further back/);
    expect(v.initialize).toBeNull();
    expect(s.lowest).toBe(fin - 2_592_000n);
  });

  it("binary-searches only inside the window for a young pool", async () => {
    const fin = 3_000_000n;
    const init = fin - 100_000n;
    const { r, s } = spy(asBase(mockChain([initLog(KEY, init)], { finalized: fin })));
    const v = await validatePool(windowGuard(r, 2_592_000n), ID, newFetcherState(), { chain: BASE });
    expect(v.initialize?.blockNumber).toBe(String(init));
    expect(v.checks.find((x) => x.name.startsWith("not initialized at the window start"))?.pass).toBe(true);
    expect(s.lowest).toBe(fin - 2_592_000n);
  });
});
