import { decodeEventLog, encodeAbiParameters, keccak256 } from "viem";
import { POOL_EVENTS } from "./abi.js";
import type { Hex, RawLog } from "./rpc.js";

export interface PoolKey {
  currency0: Hex;
  currency1: Hex;
  fee: number;
  tickSpacing: number;
  hooks: Hex;
}

/** PoolId = keccak256 over the 5-word PoolKey (lib/v4-core/src/types/PoolId.sol:11-16). */
export function poolIdOf(k: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks],
    ),
  );
}

export type DecodedPoolEvent = ReturnType<typeof decodePoolLog>;

export function decodePoolLog(l: RawLog) {
  return decodeEventLog({ abi: POOL_EVENTS, data: l.data, topics: l.topics as [Hex, ...Hex[]], strict: true });
}

export const lower = (h: string) => h.toLowerCase() as Hex;
