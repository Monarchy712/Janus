import { decodeFunctionResult, encodeFunctionData, keccak256, stringToBytes } from "viem";
import { fsWindowCache } from "../lib/cache.js";
import { ADDRESSES, DYNAMIC_FEE_FLAG, ERC20_META_ABI, MAX_LP_FEE, TOPIC } from "../lib/abi.js";
import { finalizedBlock } from "../lib/finality.js";
import { errorMessage, log } from "../lib/log.js";
import { isRangeError, type FetcherState } from "../lib/logs.js";
import { fetchLogsParallel } from "../lib/parallel.js";
import { decodePoolLog, lower, type PoolKey } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { SWAP_CAP, SWAP_MAX, SWAP_MIN } from "./pool-validate.js";

/** Token addresses verified from sources (Finding 20; OP-stack WETH predeploy). */
export const VERIFIED_TOKENS: Record<string, string> = {
  "0x0555e30da8f98308edb960aa94c0db47230d2b9c": "WBTC",
  "0x078d782b760474a361dda0af3839290b0ef57ad6": "USDC",
  "0x4200000000000000000000000000000000000006": "WETH",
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

export async function discoverPools(rpc: Rpc, days: number, state: FetcherState, exclude: Set<string>, cacheDir?: string) {
  const chainId = await rpc.chainId();
  const addr = ADDRESSES[chainId];
  if (!addr) throw new Error(`unsupported chain ${chainId}`);
  const fin = await finalizedBlock(rpc);
  const fromBlock = fin.block - BigInt(days) * 86_400n; // 1-second blocks (bn + 1730748359 = timestamp)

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

  // 2. Count swaps for all candidates in one pass: topics[1] = OR over PoolIds, batched
  const counts = new Map<string, number>();
  if (all.length) {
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
  for (const c of all) {
    const n = counts.get(c.poolId) ?? 0;
    c.swapCount = n >= SWAP_CAP ? `>${SWAP_MAX}` : String(n);
    c.inWindow = n >= SWAP_MIN && n <= SWAP_MAX;
  }

  // 3. Token metadata and ranking for in-window pools
  const inWindow = all.filter((c) => c.inWindow);
  for (const c of inWindow) {
    c.tokens = [];
    for (const t of [c.poolKey.currency0, c.poolKey.currency1]) {
      const m = await tokenMeta(rpc, t);
      c.tokens.push({ address: t, ...m, verified: VERIFIED_TOKENS[t] !== undefined });
    }
    const verified = c.tokens.every((t) => t.verified);
    const symbols = c.tokens.every((t) => t.symbol !== null && WELL_KNOWN_SYMBOLS.has(normalizeSymbol(t.symbol)));
    c.tokenTier = verified ? 2 : symbols ? 1 : 0;
  }
  inWindow.sort((x, y) => (y.tokenTier ?? 0) - (x.tokenTier ?? 0) || Number(y.swapCount) - Number(x.swapCount));
  return {
    schema: "janus.discovery/0.1",
    chainId,
    days,
    fromBlock: fromBlock.toString(),
    toBlock: fin.block.toString(),
    finalizedSource: fin.source,
    initializeEventsScanned: seen,
    hooklessStaticErc20: all.length,
    ranked: inWindow,
    all: all.sort((x, y) => Number(BigInt(x.initBlock) - BigInt(y.initBlock))),
    logFetch: { calls: state.calls, rateLimits: state.rateLimits, largestKnownGoodRange: state.knownGood?.toString() ?? null },
  };
}
