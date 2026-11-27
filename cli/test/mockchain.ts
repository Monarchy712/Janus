import { encodeAbiParameters, encodeFunctionResult, pad, toHex } from "viem";
import { ERC20_META_ABI, STATE_VIEW_ABI, TOPIC } from "../lib/abi.js";
import { poolIdOf, type PoolKey } from "../lib/pool.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";

export const PM: Hex = "0x1f98400000000000000000000000000000000004";
export const SV: Hex = "0x86e8631a016f9068c3f085faf484ee3f5fdee8f2";
export const T0: Hex = "0x0555e30da8f98308edb960aa94c0db47230d2b9c";
export const T1: Hex = "0x078d782b760474a361dda0af3839290b0ef57ad6";
export const KEY: PoolKey = { currency0: T0, currency1: T1, fee: 3000, tickSpacing: 60, hooks: "0x0000000000000000000000000000000000000000" };

const q = (n: bigint | number) => toHex(BigInt(n));

export function initLog(key: PoolKey, block: bigint, id = poolIdOf(key)): RawLog {
  return {
    address: PM,
    topics: [TOPIC.INITIALIZE, id, pad(key.currency0), pad(key.currency1)],
    data: encodeAbiParameters(
      [{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }],
      [key.fee, key.tickSpacing, key.hooks, 79228162514264337593543950336n, 0],
    ),
    blockNumber: q(block),
    blockHash: pad(q(block)),
    transactionHash: pad("0x01"),
    transactionIndex: "0x0",
    logIndex: "0x0",
  };
}

export function swapLog(id: Hex, block: bigint, logIndex = 0): RawLog {
  return {
    address: PM,
    topics: [TOPIC.SWAP, id, pad("0xbeef")],
    data: encodeAbiParameters(
      [{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }],
      [-100n, 99n, 79228162514264337593543950336n, 10n ** 18n, 0, 3000],
    ),
    blockNumber: q(block),
    blockHash: pad(q(block)),
    transactionHash: pad(q(block)),
    transactionIndex: "0x0",
    logIndex: q(logIndex),
  };
}

/** A tiny in-memory chain: logs filtered by address + topics + block range. */
export function mockChain(logs: RawLog[], opts: { finalized?: bigint; archive?: boolean; maxRange?: bigint; noFinalizedTag?: boolean } = {}): Rpc {
  const finalized = opts.finalized ?? 1_000n;
  return {
    chainId: async () => 130,
    blockNumber: async (tag) => {
      if (tag === "finalized" && opts.noFinalizedTag) throw new Error("Unable to complete request at this time.");
      return tag === "latest" ? finalized + 43_200n : finalized;
    },
    getBlockHeader: async (n) => ({ number: n, hash: pad(q(n)), timestamp: 1_700_000_000n + n }),
    async getLogs(f, from, to) {
      if (opts.maxRange !== undefined && to - from + 1n > opts.maxRange) throw new Error("block range too large");
      return logs.filter((l) => {
        const bn = BigInt(l.blockNumber);
        if (bn < from || bn > to || l.address !== f.address) return false;
        return f.topics.every((t, i) => t === null || (Array.isArray(t) ? t.includes(l.topics[i] as Hex) : l.topics[i] === t));
      });
    },
    async getCode() {
      return "0x6001";
    },
    async call(to, data, block) {
      if (opts.archive === false && block !== "latest") throw new Error("missing trie node");
      if (to === SV) return encodeFunctionResult({ abi: STATE_VIEW_ABI, functionName: "getSlot0", result: [79228162514264337593543950336n, 0, 0, 3000] });
      const sel = data.slice(0, 10);
      if (sel === "0x313ce567") return encodeFunctionResult({ abi: ERC20_META_ABI, functionName: "decimals", result: 8 });
      if (sel === "0x95d89b41") return encodeFunctionResult({ abi: ERC20_META_ABI, functionName: "symbol", result: "TKN" });
      return encodeFunctionResult({ abi: ERC20_META_ABI, functionName: "name", result: "Token" });
    },
  };
}
