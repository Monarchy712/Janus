import { decodeFunctionResult, encodeFunctionData } from "viem";
import { ADDRESSES, DYNAMIC_FEE_FLAG, ERC20_META_ABI, MAX_LP_FEE, STATE_VIEW_ABI, TOPIC } from "../lib/abi.js";
import { errorMessage, log } from "../lib/log.js";
import { finalizedBlock } from "../lib/finality.js";
import { fetchLogsAdaptive, type FetcherState } from "../lib/logs.js";
import { decodePoolLog, lower, poolIdOf, type PoolKey } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";

export const SWAP_MIN = 2_000;
export const SWAP_MAX = 30_000;
export const SWAP_CAP = SWAP_MAX + 1; // ADR-004 #5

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
  swapCount: string; // decimal string, or ">30000"
  swapCountCapped: boolean;
  protocolFeeUpdatedCount: string;
  protocolFeeUpdatedCountComplete: boolean;
  archive: null | { block: string; method: string; ok: boolean; detail: string };
  logFetch: { largestKnownGoodRange: string | null; calls: number; failures: number };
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

export async function validatePool(rpc: Rpc, poolId: Hex, state: FetcherState): Promise<ValidationResult> {
  poolId = lower(poolId);
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, detail: string) => {
    checks.push({ name, pass, detail });
    log("validate.check", { poolId, name, pass, detail });
  };
  const chainId = await rpc.chainId();
  const addr = ADDRESSES[chainId];
  add("chainId == 130", chainId === 130, `chainId=${chainId}`);
  if (!addr) throw new Error(`unsupported chain ${chainId}`);
  const fin = await finalizedBlock(rpc);
  const finalized = fin.block;

  const res: ValidationResult = {
    schema: "janus.validation/0.1",
    chainId,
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
    swapCount: "0",
    swapCountCapped: false,
    protocolFeeUpdatedCount: "0",
    protocolFeeUpdatedCountComplete: false,
    archive: null,
    logFetch: { largestKnownGoodRange: null, calls: 0, failures: 0 },
  };
  const finish = () => {
    res.logFetch = { largestKnownGoodRange: state.knownGood?.toString() ?? null, calls: state.calls, failures: state.failures };
    res.pass = checks.every((c) => c.pass);
    return res;
  };

  // 1. Initialize
  const initLogs = await fetchLogsAdaptive(rpc, { address: addr.poolManager, topics: [TOPIC.INITIALIZE, poolId] }, 0n, finalized, state, { cap: 1 });
  const initRaw = initLogs.logs[0];
  add("Initialize found", !!initRaw, initRaw ? `block ${BigInt(initRaw.blockNumber)}` : "no Initialize log for this PoolId");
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

  // 4. Archive eth_call at the Initialize block
  res.archive = await probeArchive(rpc, chainId, poolId, initBlock);
  add("archive eth_call at Initialize block", res.archive.ok, `${res.archive.method}: ${res.archive.detail}`);

  // 5. Swap and ProtocolFeeUpdated counts (capped, ADR-004 #5)
  const counted = await fetchLogsAdaptive(
    rpc,
    { address: addr.poolManager, topics: [[TOPIC.SWAP, TOPIC.PROTOCOL_FEE_UPDATED], poolId] },
    initBlock,
    finalized,
    state,
    { cap: SWAP_CAP, countTopic: TOPIC.SWAP },
  );
  const swaps = counted.logs.filter((l) => l.topics[0] === TOPIC.SWAP).length;
  const pfees = counted.logs.filter((l) => l.topics[0] === TOPIC.PROTOCOL_FEE_UPDATED).length;
  res.swapCountCapped = swaps >= SWAP_CAP;
  res.swapCount = res.swapCountCapped ? `>${SWAP_MAX}` : String(swaps);
  res.protocolFeeUpdatedCount = String(pfees);
  res.protocolFeeUpdatedCountComplete = !counted.truncated;
  log("validate.counts", { poolId, swaps: res.swapCount, pfees, coveredTo: counted.coveredTo });

  const inWindow = !res.swapCountCapped && swaps >= SWAP_MIN && swaps <= SWAP_MAX;
  finish();
  res.meetsSelectionRule = res.pass && inWindow;
  return res;
}

/** RPC probe: chain, heads, largest pool-filtered eth_getLogs range (P1-T1). */
export async function probeRpc(rpc: Rpc, poolId: Hex) {
  const chainId = await rpc.chainId();
  const latest = await rpc.blockNumber("latest");
  const fin = await finalizedBlock(rpc);
  const finalized = fin.block;
  const addr = ADDRESSES[chainId];
  const sizes = [finalized + 1n, 10_000_000n, 1_000_000n, 100_000n, 10_000n, 5_000n, 2_000n, 1_000n, 500n, 100n, 10n, 1n];
  const attempts: { size: string; ok: boolean; logs?: number; reason?: string }[] = [];
  let largest: bigint | null = null;
  if (addr) {
    for (const size of sizes) {
      const from = finalized + 1n - size < 0n ? 0n : finalized + 1n - size;
      try {
        const logs = await rpc.getLogs({ address: addr.poolManager, topics: [TOPIC.SWAP, lower(poolId)] }, from, finalized);
        attempts.push({ size: str(size), ok: true, logs: logs.length });
        largest = size;
        break;
      } catch (e) {
        attempts.push({ size: str(size), ok: false, reason: errorMessage(e).slice(0, 200) });
      }
    }
  }
  return {
    chainId,
    chainIdOk: chainId === 130,
    latestBlock: str(latest),
    finalizedBlock: str(finalized),
    finalizedSource: fin.source,
    largestPoolFilteredGetLogsRange: largest === null ? null : str(largest),
    attempts,
  };
}
