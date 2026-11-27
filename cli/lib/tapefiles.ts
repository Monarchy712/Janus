import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keccak256 } from "viem";
import type { Hex } from "./rpc.js";
import { canonicalLine, CHUNK_SIZE, chunkName, countByKind, encodeChunk, TAPE_SCHEMA, tapeHash, type TapeLine } from "./tape.js";

export const TOOL_VERSION = "janus/0.1.0";
export const V4_CORE_PIN = "v4.0.0@e50237c43811bd9b526eff40f26772152a42daba";

export interface TapeMetaInput {
  chainId: number;
  poolManager: Hex;
  stateView: Hex;
  poolId: Hex;
  poolKey: { currency0: Hex; currency1: Hex; fee: number; tickSpacing: number; hooks: Hex };
  tokens: { address: Hex; decimals: number | null; symbol: string | null }[];
  fromBlock: bigint;
  toBlock: bigint;
  fromBlockHash: Hex;
  toBlockHash: Hex;
  extra?: Record<string, unknown>;
}

/** Write tape.jsonl, tape.bin.NNN and meta.json (docs/TAPE_FORMAT.md). Integers in meta are decimal strings. */
export function writeTapeDir(outDir: string, events: TapeLine[], m: TapeMetaInput, createdAt = new Date().toISOString()) {
  const lines = events.map(canonicalLine);
  const hash = tapeHash(lines);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "tape.jsonl"), lines.join("\n") + "\n");
  const chunks: { file: string; events: number; keccak256: Hex }[] = [];
  for (let i = 0; i * CHUNK_SIZE < events.length; i++) {
    const data = encodeChunk(events.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
    writeFileSync(join(outDir, chunkName(i)), Buffer.from(data.slice(2), "hex"));
    chunks.push({ file: chunkName(i), events: Math.min(CHUNK_SIZE, events.length - i * CHUNK_SIZE), keccak256: keccak256(data) });
  }
  const meta = {
    schema: TAPE_SCHEMA,
    chainId: String(m.chainId),
    poolManager: m.poolManager,
    stateView: m.stateView,
    poolId: m.poolId,
    poolKey: {
      currency0: m.poolKey.currency0,
      currency1: m.poolKey.currency1,
      fee: String(m.poolKey.fee),
      tickSpacing: String(m.poolKey.tickSpacing),
      hooks: m.poolKey.hooks,
    },
    tokens: m.tokens.map((t) => ({ address: t.address, decimals: String(t.decimals), symbol: t.symbol ?? "" })),
    fromBlock: m.fromBlock.toString(),
    toBlock: m.toBlock.toString(),
    fromBlockHash: m.fromBlockHash,
    toBlockHash: m.toBlockHash,
    events: { ...countByKind(events), total: events.length },
    tapeHash: hash,
    chunkSize: String(CHUNK_SIZE),
    chunkCount: String(chunks.length),
    chunks,
    ...m.extra,
    toolVersion: TOOL_VERSION,
    v4CorePin: V4_CORE_PIN,
    createdAt,
  };
  writeFileSync(join(outDir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  return meta;
}
