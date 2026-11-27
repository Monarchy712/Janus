import { decodeFunctionResult, encodeFunctionData } from "viem";
import { ADDRESSES, DYNAMIC_FEE_FLAG, ERC20_META_ABI, MAX_LP_FEE, STATE_VIEW_ABI, TOPIC } from "../lib/abi.js";
import { CHAINS, finalityFallbackDepth, maxHistorySpan, type ChainCfg } from "../lib/chains.js";
import { errorMessage, log } from "../lib/log.js";
import { finalizedBlock } from "../lib/finality.js";
import { findInitializeBlock, sqrtPriceAt } from "../lib/initsearch.js";
import { windowStartOf } from "../lib/window.js";
import { type FetcherState } from "../lib/logs.js";
import { fetchLogsParallel } from "../lib/parallel.js";
import { fsWindowCache } from "../lib/cache.js";
import { decodePoolLog, lower, poolIdOf, type PoolKey } from "../lib/pool.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";

export const SWAP_MIN = 2_000;
export const SWAP_MAX = 30_000;
export const SWAP_CAP = SWAP_MAX + 1; // ADR-004 #5
/** ADR-008: Initialize must be within this many blocks of the finalized block (~60 days of 1-second blocks).
 *  ADR-024: per chain via `maxHistorySpan(chain)` (Base: 60 days of 2-second blocks = 2,592,000). */
export const MAX_HISTORY_SPAN = maxHistorySpan(CHAINS.unichain);

export interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

export interface TokenInfo {
  address: Hex;
  decimals: number | null;
  symbol: string | null;
  name: string | null;
  hasCode: boolean;
}

export interface ValidationResult {
  schema: "janus.validation/0.1";
  chainId: number;
  /** ADR-024 chain name; absent in files written before ADR-024 (Unichain) */
  chain?: string;
  poolManager: Hex;
  stateView: Hex;
  poolId: Hex;
  finalizedBlock: string;
  finalizedSource: string;
  pass: boolean;
  /** pass/fail of the Part C rule, including the swap-count window */
  meetsSelectionRule: boolean;
  checks: Check[];
  initialize: null | {
    blockNumber: string;
    blockHash: Hex;
    transactionHash: Hex;
    transactionIndex: number;
    logIndex: number;
    sqrtPriceX96: string;
    tick: number;
  };
  poolKey: null | PoolKey;
  tokens: TokenInfo[];
  swapCount: string; // decimal string, ">30000", or "not counted" (ADR-008 span rejection)
  historySpanBlocks: string | null;
  swapCountCapped: boolean;
  protocolFeeUpdatedCount: string;
  protocolFeeUpdatedCountComplete: boolean;
  archive: null | { block: string; method: string; ok: boolean; detail: string };
  initSearch: null | { probes: number; methods: Record<string, number> };
  logFetch: {
    largestKnownGoodRange: string | null;
    calls: number;
    failures: number;
    rateLimits: number;
    concurrency: { initial: number; min: number; final: number } | null;
  };
}

const str = (b: bigint) => b.toString();

async function readMeta(rpc: Rpc, token: Hex): Promise<TokenInfo> {
  const code = await rpc.getCode(token, "latest");
  const info: TokenInfo = { address: token, decimals: null, symbol: null, name: null, hasCode: code !== "0x" && code.length > 2 };
  for (const fn of ["decimals", "symbol", "name"] as const) {
    try {
      const raw = await rpc.call(token, encodeFunctionData({ abi: ERC20_META_ABI, functionName: fn }), "latest");
      const v = decodeFunctionResult({ abi: ERC20_META_ABI, functionName: fn, data: raw });
      if (fn === "decimals") info.decimals = Number(v);
      else info[fn] = String(v);
    } catch (e) {
      log("token.meta.fail", { token, fn, reason: errorMessage(e).slice(0, 160) });
    }
  }
  return info;
}

/** Archive probe: StateView.getSlot0 at `block`; if StateView had no code then, PoolManager.extsload(0) instead. */
export async function probeArchive(rpc: Rpc, chainId: number, poolId: Hex, block: bigint) {
  const a = ADDRESSES[chainId];
  if (!a) throw new Error(`no addresses for chain ${chainId}`);
  try {
    const svCode = await rpc.getCode(a.stateView, block);
    if (svCode !== "0x") {
      const raw = await rpc.call(a.stateView, encodeFunctionData({ abi: STATE_VIEW_ABI, functionName: "getSlot0", args: [poolId] }), block);
      const [sqrtP, tick, pf, lpFee] = decodeFunctionResult({ abi: STATE_VIEW_ABI, functionName: "getSlot0", data: raw });
      return { block: str(block), method: "StateView.getSlot0", ok: true, detail: `sqrtPriceX96=${sqrtP} tick=${tick} protocolFee=${pf} lpFee=${lpFee}` };
    }
    // extsload(bytes32) selector — lib/v4-core/src/interfaces/IExtsload.sol:9
    const data = ("0x1e2eaeaf" + "0".repeat(64)) as Hex;
    const raw = await rpc.call(a.poolManager, data, block);
    return { block: str(block), method: "PoolManager.extsload(0) (StateView not yet deployed)", ok: true, detail: `returned ${raw.length} hex chars` };
  } catch (e) {
    return { block: str(block), method: "eth_call", ok: false, detail: errorMessage(e).slice(0, 300) };
  }
}

export async function validatePool(rpc: Rpc, poolId: Hex, state: FetcherState, opts: { cacheDir?: string; chain?: ChainCfg } = {}): Promise<ValidationResult> {
  poolId = lower(poolId);
  const chain = opts.chain ?? CHAINS.unichain;
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, detail: string) => {
    checks.push({ name, pass, detail });
    log("validate.check", { poolId, name, pass, detail });
  };
  const chainId = await rpc.chainId();
  add(`chainId == ${chain.chainId}`, chainId === chain.chainId, `chainId=${chainId}`);
  if (chainId !== chain.chainId) throw new Error(`RPC chainId ${chainId} != --chain ${chain.name} (${chain.chainId})`);
  const addr = { poolManager: chain.poolManager, stateView: chain.stateView };
  const fin = await finalizedBlock(rpc, finalityFallbackDepth(chain));
  const finalized = fin.block;
  const maxSpan = maxHistorySpan(chain);

  const res: ValidationResult = {
    schema: "janus.validation/0.1",
    chainId,
    ...(chain.name === "unichain" ? {} : { chain: chain.name }),
    poolManager: addr.poolManager,
    stateView: addr.stateView,
    poolId,
    finalizedBlock: str(finalized),
    finalizedSource: fin.source,
    pass: false,
    meetsSelectionRule: false,
    checks,
    initialize: null,
    poolKey: null,
    tokens: [],
    swapCount: "not counted",
    historySpanBlocks: null,
    swapCountCapped: false,
    protocolFeeUpdatedCount: "0",
    protocolFeeUpdatedCountComplete: false,
    archive: null,
    initSearch: null,
    logFetch: { largestKnownGoodRange: null, calls: 0, failures: 0, rateLimits: 0, concurrency: null },
  };
  const finish = () => {
    res.logFetch = {
      ...res.logFetch,
      largestKnownGoodRange: state.knownGood?.toString() ?? null,
      calls: state.calls,
      failures: state.failures,
      rateLimits: state.rateLimits,
    };
    res.pass = checks.every((c) => c.pass);
    return res;
  };

  // 1. Initialize block by binary search over archive eth_call (ADR-007), then the log in that block
  let initBlockFound: bigint | null;
  // ADR-024 window-only archive endpoints: if the pool is already initialized at the window start it is older than
  // the ADR-008 window — reject it without searching further back; otherwise binary-search inside the window only.
  let lo = 0n;
  if (chain.archiveWindowOnly) {
    lo = (await windowStartOf(rpc)) ?? (finalized > maxSpan ? finalized - maxSpan : 0n);
    const atStart = await sqrtPriceAt(rpc, chainId, poolId, lo);
    const older = atStart.sqrtPriceX96 !== 0n;
    add(
      `not initialized at the window start ${lo} (ADR-008, archive window)`,
      !older,
      older ? `sqrtPriceX96=${atStart.sqrtPriceX96} at ${lo}: the pool is older than the window; not searched further back` : `sqrtPriceX96=0 at ${lo} (${atStart.method})`,
    );
    if (older) {
      res.historySpanBlocks = `>${finalized - lo}`;
      return finish();
    }
  }
  try {
    const s = await findInitializeBlock(rpc, chainId, poolId, lo, finalized);
    res.initSearch = { probes: s.probes, methods: s.methods };
    initBlockFound = s.block;
    res.archive = { block: str(finalized), method: Object.keys(s.methods).join("+"), ok: true, detail: `${s.probes} archive eth_calls` };
  } catch (e) {
    res.archive = { block: str(finalized), method: "eth_call", ok: false, detail: errorMessage(e).slice(0, 300) };
    add("archive eth_call (Initialize binary search)", false, res.archive.detail);
    return finish();
  }
  add("archive eth_call (Initialize binary search)", true, res.archive.detail);
  let initRaw: RawLog | undefined;
  if (initBlockFound !== null) {
    const f = { address: addr.poolManager, topics: [TOPIC.INITIALIZE, poolId] as (Hex | Hex[] | null)[] };
    initRaw = (await rpc.getLogs(f, initBlockFound, initBlockFound))[0];
    if (!initRaw) initRaw = (await rpc.getLogs(f, initBlockFound > 0n ? initBlockFound - 1n : 0n, initBlockFound + 1n))[0];
  }
  add(
    "Initialize found",
    !!initRaw,
    initRaw ? `block ${BigInt(initRaw.blockNumber)} (binary search: ${initBlockFound})` : `no Initialize log (binary search: ${initBlockFound})`,
  );
  if (!initRaw) return finish();
  const ev = decodePoolLog(initRaw);
  if (ev.eventName !== "Initialize") throw new Error("unexpected event");
  const a = ev.args;
  const key: PoolKey = { currency0: lower(a.currency0), currency1: lower(a.currency1), fee: a.fee, tickSpacing: a.tickSpacing, hooks: lower(a.hooks) };
  res.poolKey = key;
  const initBlock = BigInt(initRaw.blockNumber);
  res.initialize = {
    blockNumber: str(initBlock),
    blockHash: initRaw.blockHash,
    transactionHash: initRaw.transactionHash,
    transactionIndex: Number(BigInt(initRaw.transactionIndex)),
    logIndex: Number(BigInt(initRaw.logIndex)),
    sqrtPriceX96: a.sqrtPriceX96.toString(),
    tick: a.tick,
  };

  // 2. Key checks
  const recomputed = poolIdOf(key);
  add("PoolId recomputes", recomputed === poolId, `keccak256(PoolKey)=${recomputed}`);
  add("hooks == 0", BigInt(key.hooks) === 0n, `hooks=${key.hooks}`);
  add("static fee (fee != 0x800000, fee <= 1,000,000)", key.fee !== DYNAMIC_FEE_FLAG && key.fee <= MAX_LP_FEE, `fee=${key.fee}`);
  add("currency0 non-zero (ERC20/ERC20)", BigInt(key.currency0) !== 0n, `currency0=${key.currency0}`);

  // 3. Tokens
  res.tokens = [await readMeta(rpc, key.currency0), await readMeta(rpc, key.currency1)];
  for (const t of res.tokens)
    add(`ERC20 metadata ${t.address}`, t.hasCode && t.decimals !== null, `hasCode=${t.hasCode} decimals=${t.decimals} symbol=${t.symbol}`);

  // 4. ADR-008 history span — checked before any swap counting
  const span = finalized - initBlock;
  res.historySpanBlocks = str(span);
  const spanOk = span <= maxSpan;
  add(`history span <= ${maxSpan} blocks (ADR-008)`, spanOk, `finalized ${finalized} - Initialize ${initBlock} = ${span} blocks (~${((Number(span) * chain.blockTimeSec) / 86_400).toFixed(1)} days)`);
  if (!spanOk) {
    log("validate.skipCount", { poolId, reason: "ADR-008 history span", span });
    finish();
    res.meetsSelectionRule = false;
    return res;
  }

  // 5. Swap and ProtocolFeeUpdated counts (capped, ADR-004 #5)
  const counted = await fetchLogsParallel(
    rpc,
    { address: addr.poolManager, topics: [[TOPIC.SWAP, TOPIC.PROTOCOL_FEE_UPDATED], poolId] },
    initBlock,
    finalized,
    state,
    {
      cap: SWAP_CAP,
      countTopic: TOPIC.SWAP,
      label: `count ${poolId.slice(0, 10)}`,
      order: "desc", // newest first: a capped count finishes sooner; an uncapped count is exact either way
      cache: opts.cacheDir ? fsWindowCache(`${opts.cacheDir}/${poolId}/swap-pfee`) : undefined,
    },
  );
  res.logFetch.concurrency = counted.concurrency;
  const swaps = counted.logs.filter((l) => l.topics[0] === TOPIC.SWAP).length;
  const pfees = counted.logs.filter((l) => l.topics[0] === TOPIC.PROTOCOL_FEE_UPDATED).length;
  res.swapCountCapped = swaps >= SWAP_CAP;
  res.swapCount = res.swapCountCapped ? `>${SWAP_MAX}` : String(swaps);
  res.protocolFeeUpdatedCount = String(pfees);
  res.protocolFeeUpdatedCountComplete = !counted.truncated;
  log("validate.counts", { poolId, swaps: res.swapCount, pfees, coveredFrom: counted.coveredFrom, coveredTo: counted.coveredTo });

  const inWindow = !res.swapCountCapped && swaps >= SWAP_MIN && swaps <= SWAP_MAX;
  finish();
  res.meetsSelectionRule = res.pass && inWindow;
  return res;
}

/** Most active PoolId (most Swap logs) in the last `window` finalized blocks — a realistic filter for the range probe. */
export async function busiestPool(rpc: Rpc, pm: Hex, finalized: bigint, window = 200n): Promise<Hex | null> {
  const logs = await rpc.getLogs({ address: pm, topics: [TOPIC.SWAP] }, finalized - window + 1n, finalized);
  const n = new Map<string, number>();
  for (const l of logs) n.set(lower(l.topics[1] as Hex), (n.get(lower(l.topics[1] as Hex)) ?? 0) + 1);
  let best: Hex | null = null;
  for (const [id, c] of n) if (best === null || c > (n.get(best) ?? 0)) best = id as Hex;
  return best;
}

/** RPC probe: chain, heads, contract code, archive eth_call, largest pool-filtered eth_getLogs range (P1-T1, ADR-024). */
export async function probeRpc(rpc: Rpc, poolId: Hex | null, chain: ChainCfg = CHAINS.unichain) {
  const chainId = await rpc.chainId();
  const latest = await rpc.blockNumber("latest");
  const fin = await finalizedBlock(rpc, finalityFallbackDepth(chain));
  const finalized = fin.block;
  const chainIdOk = chainId === chain.chainId;
  const addr = chainIdOk ? { poolManager: chain.poolManager, stateView: chain.stateView } : undefined;

  // ADR-024: code at PoolManager and StateView, and StateView.poolManager() == PoolManager
  const contracts: Record<string, string | boolean> = {};
  let archive: { block: string; ok: boolean; detail: string } | null = null;
  if (addr) {
    const hasCode = async (a: Hex) => {
      const c = await rpc.getCode(a, "latest");
      return c !== "0x" && c.length > 2;
    };
    contracts.poolManagerHasCode = await hasCode(addr.poolManager);
    contracts.stateViewHasCode = await hasCode(addr.stateView);
    try {
      const raw = await rpc.call(addr.stateView, encodeFunctionData({ abi: STATE_VIEW_ABI, functionName: "poolManager" }), "latest");
      const pm = lower(decodeFunctionResult({ abi: STATE_VIEW_ABI, functionName: "poolManager", data: raw }) as Hex);
      contracts.stateViewPoolManager = pm;
      contracts.stateViewConfirmed = pm === lower(addr.poolManager);
    } catch (e) {
      contracts.stateViewConfirmed = false;
      contracts.stateViewPoolManager = `call failed: ${errorMessage(e).slice(0, 120)}`;
    }
    // archive: PoolManager.extsload(0) (owner slot) at the ADR-008 span limit below finalized
    const old = (await windowStartOf(rpc)) ?? (finalized > maxHistorySpan(chain) ? finalized - maxHistorySpan(chain) : 1n);
    try {
      const raw = await rpc.call(addr.poolManager, ("0x1e2eaeaf" + "0".repeat(64)) as Hex, old);
      archive = { block: str(old), ok: true, detail: `PoolManager.extsload(0) at ${old}: ${raw.length} hex chars` };
    } catch (e) {
      archive = { block: str(old), ok: false, detail: errorMessage(e).slice(0, 200) };
    }
  }
  // the busiest-pool lookup is itself an unfiltered getLogs; if the provider refuses it, probe with the zero PoolId
  // (a range test needs a filter, not matches) and record why
  let probePool = poolId;
  let probePoolSource = poolId ? "--pool" : "most Swap logs in the last 200 finalized blocks";
  if (!probePool && addr) {
    try {
      probePool = await busiestPool(rpc, addr.poolManager, finalized);
    } catch (e) {
      probePoolSource = `zero PoolId (busiest-pool lookup failed: ${errorMessage(e).slice(0, 120)})`;
    }
    probePool ??= `0x${"0".repeat(64)}` as Hex;
  }
  const ws = await windowStartOf(rpc); // window-only endpoints: never probe below the archive window
  const sizes = [finalized + 1n, 10_000_000n, 1_000_000n, 100_000n, 50_000n, 10_000n, 5_000n, 2_000n, 1_000n, 500n, 100n, 10n, 1n].filter(
    (s) => ws === undefined || finalized + 1n - s >= ws,
  );
  const attempts: { size: string; ok: boolean; logs?: number; reason?: string }[] = [];
  let largest: bigint | null = null;
  if (addr && probePool) {
    for (const size of sizes) {
      const from = finalized + 1n - size < 0n ? 0n : finalized + 1n - size;
      try {
        const logs = await rpc.getLogs({ address: addr.poolManager, topics: [TOPIC.SWAP, lower(probePool)] }, from, finalized);
        attempts.push({ size: str(size), ok: true, logs: logs.length });
        largest = size;
        break;
      } catch (e) {
        attempts.push({ size: str(size), ok: false, reason: errorMessage(e).slice(0, 200) });
      }
    }
  }
  return {
    chain: chain.name,
    chainId,
    chainIdOk,
    latestBlock: str(latest),
    finalizedBlock: str(finalized),
    finalizedSource: fin.source,
    contracts,
    archive,
    probePool,
    probePoolSource,
    largestPoolFilteredGetLogsRange: largest === null ? null : str(largest),
    attempts,
  };
}
