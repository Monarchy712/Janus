import { decodeFunctionResult, encodeFunctionData, keccak256, stringToBytes } from "viem";
import { fsWindowCache } from "../lib/cache.js";
import { ADDRESSES, DYNAMIC_FEE_FLAG, ERC20_META_ABI, MAX_LP_FEE, TOPIC } from "../lib/abi.js";
import { blocksPerDays, CHAINS, finalityFallbackDepth, type ChainCfg } from "../lib/chains.js";
import { finalizedBlock } from "../lib/finality.js";
import { windowStartOf } from "../lib/window.js";
import { errorMessage, log } from "../lib/log.js";
import { isRangeError, type FetcherState } from "../lib/logs.js";
import { fetchLogsParallel } from "../lib/parallel.js";
import { decodePoolLog, lower, type PoolKey } from "../lib/pool.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import { SWAP_CAP, SWAP_MAX, SWAP_MIN } from "./pool-validate.js";

/** Token addresses verified from sources (Finding 20; OP-stack WETH predeploy). Unichain. */
export const VERIFIED_TOKENS: Record<string, string> = {
  "0x0555e30da8f98308edb960aa94c0db47230d2b9c": "WBTC",
  "0x078d782b760474a361dda0af3839290b0ef57ad6": "USDC",
  "0x4200000000000000000000000000000000000006": "WETH",
};
/** ADR-024: verified token addresses per chain. Base: only the OP-stack WETH predeploy; other tokens rank by symbol (tier 1). */
export const VERIFIED_TOKENS_BY_CHAIN: Record<number, Record<string, string>> = {
  130: VERIFIED_TOKENS,
  8453: { "0x4200000000000000000000000000000000000006": "WETH" },
};
/** Symbols treated as well-known when the address is not in VERIFIED_TOKENS (labelled "symbol only"). */
export const WELL_KNOWN_SYMBOLS = new Set(["USDC", "USDT0", "USDT", "WETH", "WBTC", "UNI", "DAI", "WSTETH", "WEETH", "CBBTC", "USDS", "EZETH"]);

export interface DiscoveryCandidate {
  poolId: Hex;
  initBlock: string;
  initTx: Hex;
  poolKey: PoolKey;
  swapCount: string; // decimal, or ">30000"
  inWindow: boolean;
  tokens?: { address: Hex; symbol: string | null; decimals: number | null; verified: boolean }[];
  /** 2 = both tokens verified well-known, 1 = both symbols well-known (some address unverified), 0 = otherwise */
  tokenTier?: number;
  /** ADR-024 protocol-fee discovery: every ProtocolFeeUpdated for the pool, in order */
  protocolFeeEvents?: { block: string; logIndex: number; protocolFee: number }[];
  /** swaps whose direction had a non-zero protocol fee at the time (12-bit half: zeroForOne low, oneForZero high) */
  swapsUnderProtocolFee?: number;
  /** swaps after the first non-zero ProtocolFeeUpdated, either direction */
  swapsAfterNonZeroProtocolFee?: number;
  qualifies?: boolean;
  rejectReasons?: string[];
}

/** One log's position for ordering: (block, logIndex). */
const pos = (l: { blockNumber: Hex; logIndex: Hex }) => BigInt(l.blockNumber) * 1_000_000n + BigInt(l.logIndex);

/**
 * Per pool: walk Swap and ProtocolFeeUpdated logs in (block, logIndex) order and count swaps executed while the
 * swap's direction had a non-zero protocol fee. Direction: amount0 < 0 means the swapper paid token0 (zeroForOne);
 * the protocol fee's low 12 bits apply to zeroForOne, the high 12 bits to oneForZero (ProtocolFeeLibrary, ADR-024).
 */
export function protocolFeeExposure(logs: RawLog[]) {
  const out = new Map<string, { events: { block: string; logIndex: number; protocolFee: number }[]; under: number; after: number }>();
  const sorted = [...logs].sort((a, b) => (pos(a) < pos(b) ? -1 : pos(a) > pos(b) ? 1 : 0));
  const cur = new Map<string, number>();
  for (const l of sorted) {
    const id = lower(l.topics[1] as Hex);
    const o = out.get(id) ?? { events: [], under: 0, after: 0 };
    out.set(id, o);
    if (l.topics[0] === TOPIC.PROTOCOL_FEE_UPDATED) {
      const pf = Number(BigInt(l.data));
      o.events.push({ block: BigInt(l.blockNumber).toString(), logIndex: Number(BigInt(l.logIndex)), protocolFee: pf });
      cur.set(id, pf);
    } else if (l.topics[0] === TOPIC.SWAP) {
      const pf = cur.get(id) ?? 0;
      if (o.events.some((e) => e.protocolFee !== 0)) o.after++;
      if (pf === 0) continue;
      const amount0 = BigInt.asIntN(128, BigInt("0x" + l.data.slice(2, 66)));
      const zeroForOne = amount0 < 0n;
      const half = zeroForOne ? pf & 0xfff : pf >> 12;
      if (half !== 0) o.under++;
    }
  }
  return out;
}

/** Upper-case and map look-alike characters (USDT0 reports its symbol as "USD₮0"). */
export function normalizeSymbol(s: string): string {
  return s.normalize("NFKC").toUpperCase().replace(/₮/g, "T");
}

async function tokenMeta(rpc: Rpc, a: Hex) {
  const out: { symbol: string | null; decimals: number | null } = { symbol: null, decimals: null };
  for (const fn of ["symbol", "decimals"] as const) {
    try {
      const raw = await rpc.call(a, encodeFunctionData({ abi: ERC20_META_ABI, functionName: fn }), "latest");
      const v = decodeFunctionResult({ abi: ERC20_META_ABI, functionName: fn, data: raw });
      if (fn === "symbol") out.symbol = String(v);
      else out.decimals = Number(v);
    } catch {
      /* non-standard token */
    }
  }
  return out;
}

/** Window cache for a filter, keyed by a hash of its topics (ADR-007 resumability). */
function cacheFor(dir: string | undefined, label: string, topics: unknown) {
  if (!dir) return undefined;
  const h = keccak256(stringToBytes(JSON.stringify(topics))).slice(2, 18);
  return fsWindowCache(`${dir}/discover/${label}-${h}`);
}

export interface DiscoverOptions {
  chain?: ChainCfg;
  /** ADR-024: keep only pools with a non-zero ProtocolFeeUpdated followed by swaps; rank by swaps under it */
  requireProtocolFee?: boolean;
}

export async function discoverPools(rpc: Rpc, days: number, state: FetcherState, exclude: Set<string>, cacheDir?: string, opts: DiscoverOptions = {}) {
  const chain = opts.chain ?? CHAINS.unichain;
  const chainId = await rpc.chainId();
  if (chainId !== chain.chainId) throw new Error(`RPC chainId ${chainId} != --chain ${chain.name} (${chain.chainId})`);
  const addr = ADDRESSES[chainId] as { poolManager: Hex };
  const fin = await finalizedBlock(rpc, finalityFallbackDepth(chain));
  let fromBlock = fin.block - blocksPerDays(chain, days); // ADR-024: days × 86,400 / block time
  const ws = await windowStartOf(rpc); // never below a window-only endpoint's archive window
  if (ws !== undefined && fromBlock < ws) fromBlock = ws;

  // 1. Initialize events in the window
  const inits = await fetchLogsParallel(rpc, { address: addr.poolManager, topics: [TOPIC.INITIALIZE] }, fromBlock, fin.block, state, {
    label: `discover init ${days}d`,
    align: true,
    cache: cacheFor(cacheDir, "init", [TOPIC.INITIALIZE]),
  });
  const all: DiscoveryCandidate[] = [];
  let seen = 0;
  for (const l of inits.logs) {
    const ev = decodePoolLog(l);
    if (ev.eventName !== "Initialize") continue;
    seen++;
    const a = ev.args;
    const key: PoolKey = { currency0: lower(a.currency0), currency1: lower(a.currency1), fee: a.fee, tickSpacing: a.tickSpacing, hooks: lower(a.hooks) };
    const id = lower(a.id);
    if (exclude.has(id)) continue;
    if (BigInt(key.hooks) !== 0n || BigInt(key.currency0) === 0n || key.fee === DYNAMIC_FEE_FLAG || key.fee > MAX_LP_FEE) continue;
    all.push({ poolId: id, initBlock: BigInt(l.blockNumber).toString(), initTx: l.transactionHash, poolKey: key, swapCount: "0", inWindow: false });
  }
  log("discover.filtered", { days, initializeEvents: seen, hooklessStaticErc20: all.length });

  // 1b. ADR-024: ProtocolFeeUpdated is rare — fetch all of them (topic0 only) and count swaps only for pools with one
  let pfeeLogs: RawLog[] = [];
  let toCount = all;
  if (opts.requireProtocolFee && all.length) {
    const minInit = all.reduce((m, c) => (BigInt(c.initBlock) < m ? BigInt(c.initBlock) : m), fin.block);
    const r = await fetchLogsParallel(rpc, { address: addr.poolManager, topics: [TOPIC.PROTOCOL_FEE_UPDATED] }, minInit, fin.block, state, {
      label: `discover pfee ${days}d`,
      align: true,
      cache: cacheFor(cacheDir, "pfee", [TOPIC.PROTOCOL_FEE_UPDATED, String(minInit)]),
    });
    const ids = new Set(all.map((c) => c.poolId));
    pfeeLogs = r.logs.filter((l) => !l.removed && ids.has(lower(l.topics[1] as Hex)));
    const withNonZero = new Set(pfeeLogs.filter((l) => BigInt(l.data) !== 0n).map((l) => lower(l.topics[1] as Hex)));
    toCount = all.filter((c) => withNonZero.has(c.poolId));
    log("discover.pfee", { protocolFeeUpdatedLogs: r.logs.length, forCandidates: pfeeLogs.length, candidatesWithNonZero: toCount.length });
  }

  // 2. Count swaps for the candidates in one pass: topics[1] = OR over PoolIds, batched
  const counts = new Map<string, number>();
  const swapLogs: RawLog[] = [];
  if (toCount.length) {
    const all = toCount; // shadow: batches below walk the pools being counted
    const minInit = all.reduce((m, c) => (BigInt(c.initBlock) < m ? BigInt(c.initBlock) : m), fin.block);
    let batch = Math.min(all.length, 1_000); // one OR pass if the provider accepts it; halves on error
    for (let i = 0; i < all.length; ) {
      const ids = all.slice(i, i + batch).map((c) => c.poolId);
      try {
        const r = await fetchLogsParallel(rpc, { address: addr.poolManager, topics: [TOPIC.SWAP, ids] }, minInit, fin.block, state, {
          label: `discover swaps batch ${i}-${i + ids.length}`,
          align: true,
          cache: cacheFor(cacheDir, "swaps", [TOPIC.SWAP, ids]),
        });
        for (const l of r.logs) counts.set(lower(l.topics[1] as Hex), (counts.get(lower(l.topics[1] as Hex)) ?? 0) + 1);
        if (opts.requireProtocolFee) swapLogs.push(...r.logs.filter((l) => !l.removed));
        i += ids.length;
      } catch (e) {
        const msg = errorMessage(e);
        if (batch > 1 && !isRangeError(msg)) {
          batch = Math.max(1, Math.floor(batch / 2));
          log("discover.batch.halve", { batch, reason: msg.slice(0, 160) });
          continue;
        }
        throw e;
      }
    }
  }
  const counted = new Set(toCount.map((c) => c.poolId));
  for (const c of all) {
    const n = counts.get(c.poolId) ?? 0;
    c.swapCount = counted.has(c.poolId) ? (n >= SWAP_CAP ? `>${SWAP_MAX}` : String(n)) : "not counted";
    c.inWindow = counted.has(c.poolId) && n >= SWAP_MIN && n <= SWAP_MAX;
  }
  if (opts.requireProtocolFee) {
    const exp = protocolFeeExposure([...pfeeLogs, ...swapLogs]);
    for (const c of toCount) {
      const e = exp.get(c.poolId);
      c.protocolFeeEvents = e?.events ?? [];
      c.swapsUnderProtocolFee = e?.under ?? 0;
      c.swapsAfterNonZeroProtocolFee = e?.after ?? 0;
      const reasons: string[] = [];
      if (!c.inWindow) reasons.push(`swap count ${c.swapCount} outside [${SWAP_MIN}, ${SWAP_MAX}]`);
      if (c.swapsUnderProtocolFee === 0) reasons.push("no swap executed in a direction with a non-zero protocol fee");
      c.qualifies = reasons.length === 0;
      c.rejectReasons = reasons;
    }
  }

  // 3. Token metadata and ranking for in-window pools
  const inWindow = all.filter((c) => c.inWindow && (!opts.requireProtocolFee || c.qualifies));
  for (const c of inWindow) {
    c.tokens = [];
    for (const t of [c.poolKey.currency0, c.poolKey.currency1]) {
      const m = await tokenMeta(rpc, t);
      c.tokens.push({ address: t, ...m, verified: VERIFIED_TOKENS_BY_CHAIN[chainId]?.[t] !== undefined });
    }
    const verified = c.tokens.every((t) => t.verified);
    const symbols = c.tokens.every((t) => t.symbol !== null && WELL_KNOWN_SYMBOLS.has(normalizeSymbol(t.symbol)));
    c.tokenTier = verified ? 2 : symbols ? 1 : 0;
  }
  const rankKey = (c: DiscoveryCandidate) => (opts.requireProtocolFee ? (c.swapsUnderProtocolFee ?? 0) : Number(c.swapCount));
  inWindow.sort((x, y) => (y.tokenTier ?? 0) - (x.tokenTier ?? 0) || rankKey(y) - rankKey(x));
  // closest misses (protocol-fee mode): pools with a non-zero protocol fee that failed a rule, most swaps under it first
  const closest = opts.requireProtocolFee
    ? toCount.filter((c) => !c.qualifies).sort((x, y) => (y.swapsUnderProtocolFee ?? 0) - (x.swapsUnderProtocolFee ?? 0)).slice(0, 20)
    : undefined;
  return {
    schema: "janus.discovery/0.1",
    chain: chain.name,
    chainId,
    requireProtocolFee: !!opts.requireProtocolFee,
    days,
    fromBlock: fromBlock.toString(),
    toBlock: fin.block.toString(),
    finalizedSource: fin.source,
    initializeEventsScanned: seen,
    hooklessStaticErc20: all.length,
    ranked: inWindow,
    ...(closest ? { closest, protocolFeeUpdatedLogsForCandidates: pfeeLogs.length, candidatesWithNonZeroProtocolFee: toCount.length } : {}),
    all: all.sort((x, y) => Number(BigInt(x.initBlock) - BigInt(y.initBlock))),
    logFetch: { calls: state.calls, rateLimits: state.rateLimits, largestKnownGoodRange: state.knownGood?.toString() ?? null },
  };
}
