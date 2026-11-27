import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOPIC } from "../lib/abi.js";
import { fsWindowCache } from "../lib/cache.js";
import { CHAINS, finalityFallbackDepth, type ChainCfg } from "../lib/chains.js";
import { finalizedBlock } from "../lib/finality.js";
import { fetchHeaders } from "../lib/headers.js";
import { log } from "../lib/log.js";
import type { FetcherState } from "../lib/logs.js";
import { fetchLogsParallel } from "../lib/parallel.js";
import { lower } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { Kind, sortDedupe, toTapeLine } from "../lib/tape.js";
import { writeTapeDir } from "../lib/tapefiles.js";
import type { ValidationResult } from "./pool-validate.js";


export interface BuildOptions {
  validationPath: string;
  outDir: string;
  cacheDir: string;
  toBlock?: bigint;
  concurrency?: number;
  /** ADR-024 (default unichain) */
  chain?: ChainCfg;
}

/** Unichain timestamp = blockNumber + this (measured 2026-11-27 at blocks 1, 16,000,000, 40,000,000, 65,029,916). */
export const UNICHAIN_TS_OFFSET = CHAINS.unichain.timestampOffset as bigint;

export async function buildTape(rpc: Rpc, poolId: Hex, state: FetcherState, o: BuildOptions) {
  poolId = lower(poolId);
  const v = JSON.parse(readFileSync(o.validationPath, "utf8")) as ValidationResult;
  if (lower(v.poolId) !== poolId) throw new Error(`validation file is for ${v.poolId}`);
  if (!v.pass || !v.poolKey || !v.initialize) throw new Error("pool validation did not pass; run `pool validate` first");
  const chain = o.chain ?? CHAINS.unichain;
  const chainId = await rpc.chainId();
  if (chainId !== v.chainId) throw new Error(`chainId ${chainId} != validation ${v.chainId}`);
  if (chainId !== chain.chainId) throw new Error(`chainId ${chainId} != --chain ${chain.name} (${chain.chainId})`);
  const fin = await finalizedBlock(rpc, finalityFallbackDepth(chain));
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

  // 3b. Timestamps: the log's blockTimestamp is the source of truth (ADR-008 note); a chain's linear formula
  //     (Unichain: ts = bn + 1730748359, measured at blocks 1, 16M, 40M, 65M) is only a cross-check.
  //     ADR-024: no formula is known for Base, so the cross-check is skipped there and meta.json says so.
  const missingTs = raw.filter((l) => l.blockTimestamp === undefined).length;
  if (missingTs) throw new Error(`${missingTs} logs have no blockTimestamp`);
  const offset = chain.timestampOffset;
  const formulaMismatches = offset === null ? [] : events.filter((e) => e.ts !== e.bn + offset);
  if (formulaMismatches.length) log("tape.timestampFormulaMismatch", { count: formulaMismatches.length, first: formulaMismatches[0]?.bn });
  const timestamps =
    offset === null
      ? { source: "log.blockTimestamp", formulaCrossCheck: `skipped: no known timestamp formula for ${chain.name} (ADR-024)`, formulaMismatches: null }
      : { source: "log.blockTimestamp", formulaCrossCheck: `bn + ${offset}`, formulaMismatches: formulaMismatches.length };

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
  mkdirSync(o.outDir, { recursive: true });
  writeFileSync(join(o.outDir, "ledger.json"), JSON.stringify(r.ledger.map((w) => [w.from.toString(), w.to.toString(), w.logs])) + "\n");
  const meta = writeTapeDir(o.outDir, events, {
    chainId,
    poolManager: lower(v.poolManager),
    stateView: lower(v.stateView),
    poolId,
    poolKey: v.poolKey,
    tokens: v.tokens,
    fromBlock,
    toBlock,
    fromBlockHash: lower((headers.get(fromBlock) as { hash: Hex }).hash),
    toBlockHash: lower((headers.get(toBlock) as { hash: Hex }).hash),
    extra: {
      ...(chain.name === "unichain" ? {} : { chain: chain.name }),
      finalizedBlockAtBuild: fin.block.toString(),
      finalizedSource: fin.source,
      duplicatesRemoved: duplicates,
      timestamps,
      ledger: { windows: r.ledger.length, file: "ledger.json" },
      rpc: {
        largestKnownGoodRange: state.knownGood?.toString() ?? null,
        concurrency: r.concurrency,
        logCalls: r.calls,
        headerCalls: blocks.length,
        rateLimits: r.rateLimits,
        archive: v.archive?.ok ?? null,
      },
    },
  });
  const hash = meta.tapeHash;
  const chunks = meta.chunks;
  log("tape.built", { poolId, events: events.length, tapeHash: hash, chunks: chunks.length });
  return meta;
}
