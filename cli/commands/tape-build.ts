import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keccak256 } from "viem";
import { TOPIC } from "../lib/abi.js";
import { fsWindowCache } from "../lib/cache.js";
import { finalizedBlock } from "../lib/finality.js";
import { fetchHeaders } from "../lib/headers.js";
import { log } from "../lib/log.js";
import type { FetcherState } from "../lib/logs.js";
import { fetchLogsParallel } from "../lib/parallel.js";
import { lower } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { canonicalLine, CHUNK_SIZE, chunkName, countByKind, encodeChunk, Kind, sortDedupe, TAPE_SCHEMA, tapeHash, toTapeLine } from "../lib/tape.js";
import type { ValidationResult } from "./pool-validate.js";

export const TOOL_VERSION = "janus/0.1.0";
export const V4_CORE_PIN = "v4.0.0@e50237c43811bd9b526eff40f26772152a42daba";

export interface BuildOptions {
  validationPath: string;
  outDir: string;
  cacheDir: string;
  toBlock?: bigint;
  concurrency?: number;
}

export async function buildTape(rpc: Rpc, poolId: Hex, state: FetcherState, o: BuildOptions) {
  poolId = lower(poolId);
  const v = JSON.parse(readFileSync(o.validationPath, "utf8")) as ValidationResult;
  if (lower(v.poolId) !== poolId) throw new Error(`validation file is for ${v.poolId}`);
  if (!v.pass || !v.poolKey || !v.initialize) throw new Error("pool validation did not pass; run `pool validate` first");
  const chainId = await rpc.chainId();
  if (chainId !== v.chainId) throw new Error(`chainId ${chainId} != validation ${v.chainId}`);
  const fin = await finalizedBlock(rpc);
  const fromBlock = BigInt(v.initialize.blockNumber);
  const toBlock = o.toBlock ?? fin.block;
  if (toBlock > fin.block) throw new Error(`toBlock ${toBlock} is after the finalized block ${fin.block}`);

  // 1. Five event types in one pass (topic0 OR filter, topic1 = PoolId)
  const topics0 = [TOPIC.INITIALIZE, TOPIC.MODIFY_LIQUIDITY, TOPIC.SWAP, TOPIC.DONATE, TOPIC.PROTOCOL_FEE_UPDATED];
  const r = await fetchLogsParallel(rpc, { address: v.poolManager, topics: [topics0, poolId] }, fromBlock, toBlock, state, {
    cache: fsWindowCache(join(o.cacheDir, poolId, "logs")),
    concurrency: o.concurrency ?? 4,
    label: `tape ${poolId.slice(0, 10)}`,
  });

  // 2. Range ledger must be contiguous and cover [fromBlock, toBlock]
  let expect = fromBlock;
  for (const w of r.ledger) {
    if (w.from !== expect) throw new Error(`range ledger gap at ${expect} (next window starts ${w.from})`);
    expect = w.to + 1n;
  }
  if (expect !== toBlock + 1n) throw new Error(`range ledger ends at ${expect - 1n}, expected ${toBlock}`);

  // 3. Decode, sort, dedupe
  const raw = r.logs.filter((l) => !l.removed);
  for (const l of raw) {
    if (lower(l.address) !== lower(v.poolManager) || lower(l.topics[1] ?? "0x") !== poolId) throw new Error(`foreign log ${l.transactionHash}/${l.logIndex}`);
  }
  const { events, duplicates } = sortDedupe(raw.map((l) => toTapeLine(l)));
  const first = events[0];
  if (!first || first.k !== Kind.INIT || first.bn !== fromBlock || first.tx !== lower(v.initialize.transactionHash))
    throw new Error("tape does not start with the validated Initialize event");
  if (events.filter((e) => e.k === Kind.INIT).length !== 1) throw new Error("more than one Initialize event");

  // 4. Verify block hashes (and timestamps) for every block with events, plus from/to
  const blocks = [...new Set([fromBlock, toBlock, ...events.map((e) => e.bn)])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const headers = await fetchHeaders(rpc, blocks, { cachePath: join(o.cacheDir, poolId, `headers.json`) });
  let hashMismatches = 0;
  for (const e of events) {
    const h = headers.get(e.bn);
    if (!h || lower(h.hash) !== e.bh || h.timestamp !== e.ts) hashMismatches++;
  }
  if (hashMismatches) throw new Error(`${hashMismatches} events have a blockHash/timestamp that differs from getBlock(bn)`);

  // 5. Canonical JSONL, hash, chunks, meta
  const lines = events.map(canonicalLine);
  const hash = tapeHash(lines);
  mkdirSync(o.outDir, { recursive: true });
  writeFileSync(join(o.outDir, "tape.jsonl"), lines.join("\n") + "\n");
  const chunks: { file: string; events: number; keccak256: Hex }[] = [];
  for (let i = 0; i * CHUNK_SIZE < events.length; i++) {
    const data = encodeChunk(events.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
    writeFileSync(join(o.outDir, chunkName(i)), Buffer.from(data.slice(2), "hex"));
    chunks.push({ file: chunkName(i), events: Math.min(CHUNK_SIZE, events.length - i * CHUNK_SIZE), keccak256: keccak256(data) });
  }
  writeFileSync(join(o.outDir, "ledger.json"), JSON.stringify(r.ledger.map((w) => [w.from.toString(), w.to.toString(), w.logs])) + "\n");
  const counts = countByKind(events);
  const meta = {
    schema: TAPE_SCHEMA,
    chainId,
    poolManager: lower(v.poolManager),
    stateView: lower(v.stateView),
    poolId,
    poolKey: {
      currency0: v.poolKey.currency0,
      currency1: v.poolKey.currency1,
      fee: String(v.poolKey.fee),
      tickSpacing: String(v.poolKey.tickSpacing),
      hooks: v.poolKey.hooks,
    },
    tokens: v.tokens.map((t) => ({ address: t.address, decimals: String(t.decimals), symbol: t.symbol })),
    fromBlock: fromBlock.toString(),
    toBlock: toBlock.toString(),
    fromBlockHash: lower((headers.get(fromBlock) as { hash: Hex }).hash),
    toBlockHash: lower((headers.get(toBlock) as { hash: Hex }).hash),
    finalizedBlockAtBuild: fin.block.toString(),
    finalizedSource: fin.source,
    events: { ...counts, total: events.length },
    duplicatesRemoved: duplicates,
    tapeHash: hash,
    chunkSize: CHUNK_SIZE,
    chunks,
    ledger: { windows: r.ledger.length, file: "ledger.json" },
    rpc: {
      largestKnownGoodRange: state.knownGood?.toString() ?? null,
      concurrency: r.concurrency,
      logCalls: r.calls,
      headerCalls: blocks.length,
      rateLimits: r.rateLimits,
      archive: v.archive?.ok ?? null,
    },
    toolVersion: TOOL_VERSION,
    v4CorePin: V4_CORE_PIN,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(join(o.outDir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  log("tape.built", { poolId, events: events.length, tapeHash: hash, chunks: chunks.length });
  return meta;
}
