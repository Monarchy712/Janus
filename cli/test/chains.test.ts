import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters, pad, toHex } from "viem";
import { describe, expect, it } from "vitest";
import { discoverPools, protocolFeeExposure } from "../commands/pool-discover.js";
import { probeRpc, validatePool } from "../commands/pool-validate.js";
import { buildTape } from "../commands/tape-build.js";
import { verifyTape } from "../commands/tape-verify.js";
import { ADDRESSES, TOPIC } from "../lib/abi.js";
import { blocksPerDays, chainById, chainByName, CHAINS, finalityFallbackDepth, maxHistorySpan, RPC_ENV_VARS } from "../lib/chains.js";
import { newFetcherState } from "../lib/logs.js";
import { poolIdOf } from "../lib/pool.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import { fixtureLogs, ID } from "./fixtures.js";
import { initLog, KEY, mockChain, PM, SV, swapLog } from "./mockchain.js";

const BASE = CHAINS.base;

/** The Unichain mock re-addressed as Base: chainId 8453 and Base's PoolManager/StateView. */
function asBase(rpc: Rpc): Rpc {
  const toU = (a: Hex): Hex => (a === BASE.poolManager ? PM : a === BASE.stateView ? SV : a);
  const toB = (a: Hex): Hex => (a === PM ? BASE.poolManager : a);
  return {
    ...rpc,
    chainId: async () => 8453,
    getLogs: async (f, from, to) => (await rpc.getLogs({ ...f, address: toU(f.address) }, from, to)).map((l) => ({ ...l, address: toB(l.address) })),
    call: (to, data, block) => rpc.call(toU(to), data, block),
    getCode: (a, block) => rpc.getCode(toU(a), block),
  };
}

function pfeeLog(id: Hex, block: bigint, protocolFee: number, logIndex = 1): RawLog {
  return {
    address: PM,
    topics: [TOPIC.PROTOCOL_FEE_UPDATED, id],
    data: encodeAbiParameters([{ type: "uint24" }], [protocolFee]),
    blockNumber: toHex(block),
    blockHash: pad(toHex(block)),
    transactionHash: pad(toHex(block)),
    transactionIndex: "0x0",
    logIndex: toHex(logIndex),
  };
}

describe("ADR-024 chain configuration", () => {
  it("has Unichain and Base with the ledger addresses and per-chain block arithmetic", () => {
    expect(chainByName("base").chainId).toBe(8453);
    expect(chainById(130).name).toBe("unichain");
    expect(BASE.poolManager).toBe("0x498581ff718922c3f8e6a244956af099b2652b2b");
    expect(ADDRESSES[8453]?.stateView).toBe("0xa3c0c9b65bad0b08107aa264b0f3db444b867a71");
    expect(ADDRESSES[130]?.poolManager).toBe(PM);
    expect(blocksPerDays(BASE, 60)).toBe(2_592_000n);
    expect(maxHistorySpan(CHAINS.unichain)).toBe(5_200_000n); // ADR-008 value unchanged
    expect(maxHistorySpan(BASE)).toBe(2_592_000n);
    expect(finalityFallbackDepth(CHAINS.unichain)).toBe(43_200n);
    expect(finalityFallbackDepth(BASE)).toBe(21_600n);
    expect(BASE.timestampOffset).toBeNull();
    expect(RPC_ENV_VARS).toEqual(["RPC_UNICHAIN", "RPC_BASE"]);
    expect(() => chainByName("ethereum")).toThrow(/unknown chain/);
  });

  it("rejects an RPC whose chainId differs from --chain", async () => {
    await expect(validatePool(mockChain([]), ID, newFetcherState(), { chain: BASE })).rejects.toThrow(/!= --chain base/);
    const p = await probeRpc(mockChain([], { finalized: 50_000n, maxRange: 10_000n }), ID, BASE);
    expect(p.chainIdOk).toBe(false);
  });

  it("builds a Base tape: no timestamp formula, cross-check skipped and said so in meta.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janus-base-"));
    const u = mockChain([...fixtureLogs()].reverse(), { finalized: 5_000n, maxRange: 2n });
    u.getBlockHeader = async (n) => ({ number: n, hash: pad(toHex(n * 7n + 1n)), timestamp: 1_730_748_359n + n });
    const rpc = asBase(u);
    const v = await validatePool(rpc, ID, newFetcherState(), { chain: BASE });
    expect(v.pass).toBe(true);
    expect(v.chain).toBe("base");
    expect(v.poolManager).toBe(BASE.poolManager);
    expect(v.checks.find((c) => c.name.startsWith("history span"))?.name).toBe("history span <= 2592000 blocks (ADR-008)");
    const vp = join(dir, "v.json");
    writeFileSync(vp, JSON.stringify(v));
    const out = join(dir, "tape");
    await buildTape(rpc, ID, newFetcherState(), { validationPath: vp, outDir: out, cacheDir: join(dir, "c"), toBlock: 200n, chain: BASE });
    const meta = JSON.parse(readFileSync(join(out, "meta.json"), "utf8"));
    expect(meta.chainId).toBe("8453");
    expect(meta.chain).toBe("base");
    expect(meta.timestamps).toEqual({ source: "log.blockTimestamp", formulaCrossCheck: "skipped: no known timestamp formula for base (ADR-024)", formulaMismatches: null });
    expect((await verifyTape(out)).ok).toBe(true);
    // --rpc against the wrong chain is an error
    const wrong = await verifyTape(out, u);
    expect(wrong.errors).toContain("RPC chainId 130 != tape chainId 8453");
  });
});

describe("ADR-024 protocol-fee discovery", () => {
  const A = KEY;
  const B = { ...KEY, fee: 500, tickSpacing: 10 };
  const C = { ...KEY, fee: 100, tickSpacing: 1 };
  const fin = 3_000_000n;
  const swaps = (id: Hex, n: number, from: bigint) => Array.from({ length: n }, (_, i) => swapLog(id, from + BigInt(i), 0));

  it("counts swaps per direction under the 12-bit protocol fee halves, in (block, logIndex) order", () => {
    const id = poolIdOf(A);
    // swapLog has amount0 = -100 → zeroForOne → the low 12 bits apply
    const logs = [swapLog(id, 10n), pfeeLog(id, 11n, 0x3e8000), swapLog(id, 12n), pfeeLog(id, 13n, 0x0003e8), swapLog(id, 14n), swapLog(id, 13n, 0)];
    const e = protocolFeeExposure(logs).get(id);
    // 0x3e8000 = oneForZero only → swap at 12 not under; at 13 (logIndex 0, before the update at 13/1) not under; 0x0003e8 → swap at 14 under
    expect(e?.under).toBe(1);
    expect(e?.after).toBe(3);
    expect(e?.events.map((x) => x.protocolFee)).toEqual([0x3e8000, 0x3e8]);
  });

  it("keeps only pools with a non-zero protocol fee followed by swaps and ranks by swaps under it", async () => {
    const [a, b, c] = [poolIdOf(A), poolIdOf(B), poolIdOf(C)];
    const logs = [
      initLog(A, fin - 100_000n), initLog(B, fin - 100_000n), initLog(C, fin - 100_000n),
      ...swaps(a, 2_100, fin - 90_000n), pfeeLog(a, fin - 89_000n, 1000), // 1,099 swaps after the update
      ...swaps(b, 2_500, fin - 90_000n), pfeeLog(b, fin - 89_500n, 1000), // 1,999 after
      ...swaps(c, 2_500, fin - 90_000n), pfeeLog(c, fin - 89_000n, 0), // zero fee only
    ];
    const r = await discoverPools(mockChain(logs, { finalized: fin, maxRange: 1_000n }), 30, newFetcherState(), new Set(), undefined, { requireProtocolFee: true });
    expect(r.requireProtocolFee).toBe(true);
    expect(r.ranked.map((x) => x.poolId)).toEqual([b, a]);
    expect(r.ranked[0]?.swapsUnderProtocolFee).toBe(1_999);
    expect(r.ranked[1]?.swapsUnderProtocolFee).toBe(1_099);
    expect(r.all.find((x) => x.poolId === c)?.swapCount).toBe("not counted");
  });
});
