import { concat, decodeFunctionResult, encodeFunctionData, keccak256, pad, toHex } from "viem";
import { ADDRESSES, STATE_VIEW_ABI } from "./abi.js";
import { log } from "./log.js";
import type { Hex, Rpc } from "./rpc.js";

// lib/v4-core/src/libraries/StateLibrary.sol:11 — POOLS_SLOT = bytes32(uint256(6))
const POOLS_SLOT = pad(toHex(6), { size: 32 });
// lib/v4-core/src/interfaces/IExtsload.sol:9 — extsload(bytes32) selector (cast sig "extsload(bytes32)")
const EXTSLOAD_SELECTOR = "0x1e2eaeaf";
const SQRT_MASK = (1n << 160n) - 1n;

/** keccak256(abi.encodePacked(poolId, POOLS_SLOT)) — StateLibrary.sol:324-325. slot0 is word 0 of Pool.State. */
export function poolStateSlot(poolId: Hex): Hex {
  return keccak256(concat([poolId, POOLS_SLOT]));
}

export interface Slot0Read {
  sqrtPriceX96: bigint;
  method: "StateView.getSlot0" | "PoolManager.extsload";
}

/** sqrtPriceX96 of `poolId` at `block` via archive eth_call (StateView if deployed then, else extsload). */
export async function sqrtPriceAt(rpc: Rpc, chainId: number, poolId: Hex, block: bigint): Promise<Slot0Read> {
  const a = ADDRESSES[chainId];
  if (!a) throw new Error(`no addresses for chain ${chainId}`);
  const sv = await rpc.getCode(a.stateView, block);
  if (sv !== "0x") {
    const raw = await rpc.call(a.stateView, encodeFunctionData({ abi: STATE_VIEW_ABI, functionName: "getSlot0", args: [poolId] }), block);
    const [sqrtP] = decodeFunctionResult({ abi: STATE_VIEW_ABI, functionName: "getSlot0", data: raw });
    return { sqrtPriceX96: sqrtP, method: "StateView.getSlot0" };
  }
  const pm = await rpc.getCode(a.poolManager, block);
  if (pm === "0x") return { sqrtPriceX96: 0n, method: "PoolManager.extsload" }; // PoolManager not deployed yet
  const raw = await rpc.call(a.poolManager, concat([EXTSLOAD_SELECTOR, poolStateSlot(poolId)]), block);
  return { sqrtPriceX96: BigInt(raw.slice(0, 66)) & SQRT_MASK, method: "PoolManager.extsload" };
}

export interface InitSearchResult {
  block: bigint | null;
  probes: number;
  methods: Record<string, number>;
}

/**
 * ADR-007: smallest block in [lo, hi] at which sqrtPriceX96 != 0 (the Initialize block), or null.
 * Relies on monotonicity: sqrtPriceX96 is 0 before Initialize and >= MIN_SQRT_PRICE afterwards.
 */
export async function findInitializeBlock(rpc: Rpc, chainId: number, poolId: Hex, lo: bigint, hi: bigint): Promise<InitSearchResult> {
  const methods: Record<string, number> = {};
  let probes = 0;
  const initialized = async (b: bigint) => {
    const r = await sqrtPriceAt(rpc, chainId, poolId, b);
    probes++;
    methods[r.method] = (methods[r.method] ?? 0) + 1;
    return r.sqrtPriceX96 !== 0n;
  };
  if (!(await initialized(hi))) return { block: null, probes, methods };
  if (await initialized(lo)) return { block: lo, probes, methods };
  // invariant: not initialized at lo, initialized at hi
  while (hi - lo > 1n) {
    const mid = lo + (hi - lo) / 2n;
    if (await initialized(mid)) hi = mid;
    else lo = mid;
  }
  log("initsearch.done", { poolId, block: hi, probes, methods });
  return { block: hi, probes, methods };
}
