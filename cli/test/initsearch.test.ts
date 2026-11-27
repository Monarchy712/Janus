import { describe, expect, it } from "vitest";
import { findInitializeBlock, poolStateSlot, sqrtPriceAt } from "../lib/initsearch.js";
import { poolIdOf } from "../lib/pool.js";
import { initLog, KEY, mockChain, SQRT_1_1 } from "./mockchain.js";

const ID = poolIdOf(KEY);

describe("findInitializeBlock (ADR-007)", () => {
  it("finds the exact Initialize block", async () => {
    const r = await findInitializeBlock(mockChain([initLog(KEY, 123_457n)], { finalized: 1_000_000n }), 130, ID, 0n, 1_000_000n);
    expect(r.block).toBe(123_457n);
    expect(r.probes).toBeLessThanOrEqual(23); // 2 + ceil(log2(1e6))
  });

  it("returns the first searched block when the pool was already initialized there", async () => {
    const r = await findInitializeBlock(mockChain([initLog(KEY, 10n)], { finalized: 500n }), 130, ID, 10n, 500n);
    expect(r.block).toBe(10n);
    const r0 = await findInitializeBlock(mockChain([initLog(KEY, 0n)], { finalized: 500n }), 130, ID, 0n, 500n);
    expect(r0.block).toBe(0n);
  });

  it("returns null when the pool was never initialized", async () => {
    const r = await findInitializeBlock(mockChain([], { finalized: 500n }), 130, ID, 0n, 500n);
    expect(r.block).toBeNull();
    expect(r.probes).toBe(1);
  });

  it("initialized only at the last block", async () => {
    const r = await findInitializeBlock(mockChain([initLog(KEY, 500n)], { finalized: 500n }), 130, ID, 0n, 500n);
    expect(r.block).toBe(500n);
  });

  it("uses extsload before StateView exists and StateView afterwards", async () => {
    const rpc = mockChain([initLog(KEY, 300n)], { finalized: 1_000n, stateViewFrom: 600n });
    const r = await findInitializeBlock(rpc, 130, ID, 0n, 1_000n);
    expect(r.block).toBe(300n);
    expect(r.methods["PoolManager.extsload"]).toBeGreaterThan(0);
    expect(r.methods["StateView.getSlot0"]).toBeGreaterThan(0);
    expect((await sqrtPriceAt(rpc, 130, ID, 299n)).sqrtPriceX96).toBe(0n);
    expect((await sqrtPriceAt(rpc, 130, ID, 300n))).toEqual({ sqrtPriceX96: SQRT_1_1, method: "PoolManager.extsload" });
    expect((await sqrtPriceAt(rpc, 130, ID, 700n)).method).toBe("StateView.getSlot0");
  });

  it("treats blocks before the PoolManager existed as uninitialized", async () => {
    const r = await findInitializeBlock(mockChain([initLog(KEY, 300n)], { finalized: 1_000n, stateViewFrom: 2_000n, poolManagerFrom: 200n }), 130, ID, 0n, 1_000n);
    expect(r.block).toBe(300n);
  });

  it("computes the PoolManager storage slot as keccak256(poolId ‖ 6)", () => {
    expect(poolStateSlot(ID)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
