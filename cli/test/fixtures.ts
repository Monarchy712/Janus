import { encodeAbiParameters, pad, toHex } from "viem";
import { TOPIC } from "../lib/abi.js";
import type { PoolKey } from "../lib/pool.js";
import { poolIdOf } from "../lib/pool.js";
import type { Hex, RawLog } from "../lib/rpc.js";
import { KEY, PM } from "./mockchain.js";

const q = (n: bigint | number) => toHex(BigInt(n));
const TS0 = 1_730_748_359n;
export const ID = poolIdOf(KEY);
const SENDER = "0x4529a01c7a0410167c5740c487a8de60232617bf" as Hex;

function base(block: bigint, ti: number, li: number, topics: Hex[], data: Hex): RawLog {
  return {
    address: PM,
    topics,
    data,
    blockNumber: q(block),
    blockHash: pad(q(block * 7n + 1n)),
    transactionHash: pad(q(block * 1000n + BigInt(ti))),
    transactionIndex: q(ti),
    logIndex: q(li),
    blockTimestamp: q(TS0 + block),
  };
}

export function fxInit(key: PoolKey, block: bigint, ti = 0, li = 0): RawLog {
  return base(block, ti, li, [TOPIC.INITIALIZE, poolIdOf(key), pad(key.currency0), pad(key.currency1)],
    encodeAbiParameters([{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }],
      [key.fee, key.tickSpacing, key.hooks, 2587650330974814143950190292037n, 69726]));
}
export function fxModify(block: bigint, ti: number, li: number, tl: number, tu: number, ld: bigint, salt: Hex = pad("0x2a")): RawLog {
  return base(block, ti, li, [TOPIC.MODIFY_LIQUIDITY, ID, pad(SENDER)],
    encodeAbiParameters([{ type: "int24" }, { type: "int24" }, { type: "int256" }, { type: "bytes32" }], [tl, tu, ld, salt]));
}
export function fxSwap(block: bigint, ti: number, li: number, a0: bigint, a1: bigint): RawLog {
  return base(block, ti, li, [TOPIC.SWAP, ID, pad(SENDER)],
    encodeAbiParameters([{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }],
      [a0, a1, 2587650330974814143950190292037n, 123456789n, -887272, 3000]));
}
export function fxDonate(block: bigint, ti: number, li: number): RawLog {
  return base(block, ti, li, [TOPIC.DONATE, ID, pad(SENDER)], encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [5n, 7n]));
}
export function fxPfee(block: bigint, ti: number, li: number, pf: number): RawLog {
  return base(block, ti, li, [TOPIC.PROTOCOL_FEE_UPDATED, ID], encodeAbiParameters([{ type: "uint24" }], [pf]));
}

/** A small, ordered tape covering every kind and some negative values. */
export function fixtureLogs(): RawLog[] {
  return [
    fxInit(KEY, 100n),
    fxModify(101n, 0, 0, -887220, 887220, 10n ** 18n),
    fxSwap(101n, 1, 1, -1_000n, 997n),
    fxSwap(101n, 1, 2, 2_000n, -1_990n),
    fxDonate(102n, 0, 0),
    fxPfee(103n, 0, 0, (100 << 12) | 50),
    fxModify(104n, 3, 5, -60, 120, -(10n ** 17n), pad("0x01")),
    fxModify(104n, 3, 6, -60, 120, 0n, pad("0x01")),
  ];
}
