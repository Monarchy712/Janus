import { describe, expect, it } from "vitest";
import { discoverPools, normalizeSymbol } from "../commands/pool-discover.js";
import { newFetcherState } from "../lib/logs.js";
import { poolIdOf, type PoolKey } from "../lib/pool.js";
import { initLog, KEY, mockChain, swapLog } from "./mockchain.js";

const fin = 3_000_000n;
const k = (over: Partial<PoolKey>): PoolKey => ({ ...KEY, ...over });
const A = k({}); // WBTC/USDC, verified tokens
const B = k({ fee: 500, tickSpacing: 10 });
const HOOKED = k({ hooks: "0x00000000000000000000000000000000000008c0" });
const DYN = k({ fee: 0x800000 });
const swaps = (key: PoolKey, n: number, from: bigint) => Array.from({ length: n }, (_, i) => swapLog(poolIdOf(key), from + BigInt(i), 0));

describe("discoverPools", () => {
  it("filters hookless static pools, counts swaps in one OR pass, and ranks by token tier then count", async () => {
    const logs = [
      initLog(A, fin - 100_000n),
      initLog(B, fin - 200_000n),
      initLog(HOOKED, fin - 100_000n),
      initLog(DYN, fin - 100_000n),
      ...swaps(A, 2_100, fin - 90_000n),
      ...swaps(B, 2_500, fin - 190_000n),
      ...swaps(HOOKED, 3_000, fin - 50_000n),
    ];
    const r = await discoverPools(mockChain(logs, { finalized: fin, maxRange: 1_000n }), 30, newFetcherState(), new Set());
    expect(r.hooklessStaticErc20).toBe(2);
    expect(r.ranked.map((c) => c.poolId)).toEqual([poolIdOf(B), poolIdOf(A)]); // same tier → higher count first
    expect(r.ranked[0]?.swapCount).toBe("2500");
    expect(r.ranked[0]?.tokenTier).toBe(2);
  });

  it("honours the exclude list", async () => {
    const logs = [initLog(A, fin - 100_000n), ...swaps(A, 2_100, fin - 90_000n)];
    const r = await discoverPools(mockChain(logs, { finalized: fin, maxRange: 1_000n }), 30, newFetcherState(), new Set([poolIdOf(A)]));
    expect(r.ranked).toHaveLength(0);
  });
});

describe("normalizeSymbol", () => {
  it("maps USD₮0 to USDT0", () => {
    expect(normalizeSymbol("USD₮0")).toBe("USDT0");
    expect(normalizeSymbol("weth")).toBe("WETH");
  });
});
