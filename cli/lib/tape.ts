import { decodeAbiParameters, encodeAbiParameters, keccak256, stringToBytes, type AbiParameter } from "viem";
import { decodePoolLog, lower } from "./pool.js";
import type { Hex, RawLog } from "./rpc.js";

/** kind: 0 INIT, 1 MODIFY, 2 SWAP, 3 DONATE, 4 PFEE (docs/TAPE_FORMAT.md) */
export const Kind = { INIT: 0, MODIFY: 1, SWAP: 2, DONATE: 3, PFEE: 4 } as const;
export const KIND_NAMES = ["INIT", "MODIFY", "SWAP", "DONATE", "PFEE"] as const;
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Hex;
export const CHUNK_SIZE = 2_000;
export const TAPE_SCHEMA = "janus.tape/0.1";

/** One tape event, as in the canonical JSONL line. All integers are bigint; hex is lowercase. */
export interface TapeLine {
  k: number;
  bn: bigint;
  ts: bigint;
  ti: number;
  li: number;
  tx: Hex;
  bh: Hex;
  sender: Hex;
  // INIT
  c0?: Hex;
  c1?: Hex;
  fee?: number;
  tsp?: number;
  hooks?: Hex;
  sqrtP?: bigint;
  tick?: number;
  // MODIFY
  tl?: number;
  tu?: number;
  ld?: bigint;
  salt?: Hex;
  // SWAP (also sqrtP, tick, fee)
  a0?: bigint;
  a1?: bigint;
  liq?: bigint;
  // DONATE
  d0?: bigint;
  d1?: bigint;
  // PFEE
  pf?: number;
}

/** Decode a raw PoolManager log into a TapeLine. `ts` comes from the log's blockTimestamp or `tsOf`. */
export function toTapeLine(l: RawLog, tsOf?: (bn: bigint) => bigint): TapeLine {
  const bn = BigInt(l.blockNumber);
  const ts = l.blockTimestamp !== undefined ? BigInt(l.blockTimestamp) : tsOf ? tsOf(bn) : undefined;
  if (ts === undefined) throw new Error(`no timestamp for block ${bn}`);
  const base = {
    bn,
    ts,
    ti: Number(BigInt(l.transactionIndex)),
    li: Number(BigInt(l.logIndex)),
    tx: lower(l.transactionHash),
    bh: lower(l.blockHash),
  };
  const ev = decodePoolLog(l);
  switch (ev.eventName) {
    case "Initialize": {
      const a = ev.args;
      return { k: Kind.INIT, ...base, sender: ZERO_ADDRESS, c0: lower(a.currency0), c1: lower(a.currency1), fee: a.fee, tsp: a.tickSpacing, hooks: lower(a.hooks), sqrtP: a.sqrtPriceX96, tick: a.tick };
    }
    case "ModifyLiquidity": {
      const a = ev.args;
      return { k: Kind.MODIFY, ...base, sender: lower(a.sender), tl: a.tickLower, tu: a.tickUpper, ld: a.liquidityDelta, salt: lower(a.salt) };
    }
    case "Swap": {
      const a = ev.args;
      return { k: Kind.SWAP, ...base, sender: lower(a.sender), a0: a.amount0, a1: a.amount1, sqrtP: a.sqrtPriceX96, liq: a.liquidity, tick: a.tick, fee: a.fee };
    }
    case "Donate": {
      const a = ev.args;
      return { k: Kind.DONATE, ...base, sender: lower(a.sender), d0: a.amount0, d1: a.amount1 };
    }
    case "ProtocolFeeUpdated":
      return { k: Kind.PFEE, ...base, sender: ZERO_ADDRESS, pf: ev.args.protocolFee };
  }
}

const s = (x: bigint | number) => x.toString();

/** Canonical JSONL line: fixed key order, lowercase hex, integers as decimal strings. */
export function canonicalLine(e: TapeLine): string {
  const o: Record<string, string> = {
    k: s(e.k),
    bn: s(e.bn),
    ts: s(e.ts),
    ti: s(e.ti),
    li: s(e.li),
    tx: e.tx,
    bh: e.bh,
    sender: e.sender,
  };
  const req = <T>(v: T | undefined, name: string): T => {
    if (v === undefined) throw new Error(`missing ${name} for kind ${e.k} at ${e.bn}/${e.li}`);
    return v;
  };
  switch (e.k) {
    case Kind.INIT:
      Object.assign(o, { c0: req(e.c0, "c0"), c1: req(e.c1, "c1"), fee: s(req(e.fee, "fee")), tsp: s(req(e.tsp, "tsp")), hooks: req(e.hooks, "hooks"), sqrtP: s(req(e.sqrtP, "sqrtP")), tick: s(req(e.tick, "tick")) });
      break;
    case Kind.MODIFY:
      Object.assign(o, { tl: s(req(e.tl, "tl")), tu: s(req(e.tu, "tu")), ld: s(req(e.ld, "ld")), salt: req(e.salt, "salt") });
      break;
    case Kind.SWAP:
      Object.assign(o, { a0: s(req(e.a0, "a0")), a1: s(req(e.a1, "a1")), sqrtP: s(req(e.sqrtP, "sqrtP")), liq: s(req(e.liq, "liq")), tick: s(req(e.tick, "tick")), fee: s(req(e.fee, "fee")) });
      break;
    case Kind.DONATE:
      Object.assign(o, { d0: s(req(e.d0, "d0")), d1: s(req(e.d1, "d1")) });
      break;
    case Kind.PFEE:
      Object.assign(o, { pf: s(req(e.pf, "pf")) });
      break;
    default:
      throw new Error(`bad kind ${e.k}`);
  }
  return JSON.stringify(o);
}

/** Parse a canonical line back (inverse of canonicalLine). */
export function parseLine(line: string): TapeLine {
  const o = JSON.parse(line) as Record<string, string>;
  const g = (k: string) => {
    const v = o[k];
    if (v === undefined) throw new Error(`line missing ${k}`);
    return v;
  };
  const e: TapeLine = { k: Number(g("k")), bn: BigInt(g("bn")), ts: BigInt(g("ts")), ti: Number(g("ti")), li: Number(g("li")), tx: g("tx") as Hex, bh: g("bh") as Hex, sender: g("sender") as Hex };
  if (e.k === Kind.INIT) Object.assign(e, { c0: g("c0"), c1: g("c1"), fee: Number(g("fee")), tsp: Number(g("tsp")), hooks: g("hooks"), sqrtP: BigInt(g("sqrtP")), tick: Number(g("tick")) });
  if (e.k === Kind.MODIFY) Object.assign(e, { tl: Number(g("tl")), tu: Number(g("tu")), ld: BigInt(g("ld")), salt: g("salt") });
  if (e.k === Kind.SWAP) Object.assign(e, { a0: BigInt(g("a0")), a1: BigInt(g("a1")), sqrtP: BigInt(g("sqrtP")), liq: BigInt(g("liq")), tick: Number(g("tick")), fee: Number(g("fee")) });
  if (e.k === Kind.DONATE) Object.assign(e, { d0: BigInt(g("d0")), d1: BigInt(g("d1")) });
  if (e.k === Kind.PFEE) Object.assign(e, { pf: Number(g("pf")) });
  if (canonicalLine(e) !== line) throw new Error(`non-canonical line at ${e.bn}/${e.li}`);
  return e;
}

export const cmpEvents = (a: TapeLine, b: TapeLine) =>
  a.bn !== b.bn ? (a.bn < b.bn ? -1 : 1) : a.ti !== b.ti ? a.ti - b.ti : a.li - b.li;

/** Sort by (block, txIndex, logIndex) and drop duplicates on (txHash, logIndex). */
export function sortDedupe(events: TapeLine[]): { events: TapeLine[]; duplicates: number } {
  const seen = new Set<string>();
  const out: TapeLine[] = [];
  for (const e of [...events].sort(cmpEvents)) {
    const key = `${e.tx}:${e.li}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return { events: out, duplicates: events.length - out.length };
}

/** tapeHash = keccak256(utf8(lines.join("\n"))) */
export function tapeHash(lines: string[]): Hex {
  return keccak256(stringToBytes(lines.join("\n")));
}

// struct TapeEvent — docs/TAPE_FORMAT.md (field order is the ABI layout)
export const TAPE_EVENT_COMPONENTS = [
  { name: "kind", type: "uint8" },
  { name: "blockNumber", type: "uint64" },
  { name: "timestamp", type: "uint64" },
  { name: "txIndex", type: "uint32" },
  { name: "logIndex", type: "uint32" },
  { name: "sender", type: "address" },
  { name: "tickLower", type: "int24" },
  { name: "tickUpper", type: "int24" },
  { name: "liquidityDelta", type: "int256" },
  { name: "salt", type: "bytes32" },
  { name: "amount0", type: "int128" },
  { name: "amount1", type: "int128" },
  { name: "sqrtPriceX96", type: "uint160" },
  { name: "liquidity", type: "uint128" },
  { name: "tick", type: "int24" },
  { name: "fee", type: "uint24" },
  { name: "donate0", type: "uint256" },
  { name: "donate1", type: "uint256" },
  { name: "protocolFee", type: "uint24" },
] as const;
const TAPE_EVENT_ARRAY: AbiParameter[] = [{ type: "tuple[]", components: TAPE_EVENT_COMPONENTS as unknown as AbiParameter[] }];
const ZERO32 = `0x${"0".repeat(64)}` as Hex;

export function toStruct(e: TapeLine) {
  return {
    kind: e.k,
    blockNumber: e.bn,
    timestamp: e.ts,
    txIndex: e.ti,
    logIndex: e.li,
    sender: e.sender,
    tickLower: e.tl ?? 0,
    tickUpper: e.tu ?? 0,
    liquidityDelta: e.ld ?? 0n,
    salt: e.salt ?? ZERO32,
    amount0: e.a0 ?? 0n,
    amount1: e.a1 ?? 0n,
    sqrtPriceX96: e.sqrtP ?? 0n,
    liquidity: e.liq ?? 0n,
    tick: e.tick ?? 0,
    fee: e.fee ?? 0,
    donate0: e.d0 ?? 0n,
    donate1: e.d1 ?? 0n,
    protocolFee: e.pf ?? 0,
  };
}

/** abi.encode(TapeEvent[]) for one chunk. */
export function encodeChunk(events: TapeLine[]): Hex {
  return encodeAbiParameters(TAPE_EVENT_ARRAY, [events.map(toStruct)]);
}

/** Decode one chunk; addresses are lowercased (tape convention; viem returns checksummed). */
export function decodeChunk(data: Hex) {
  const arr = decodeAbiParameters(TAPE_EVENT_ARRAY, data)[0] as ReturnType<typeof toStruct>[];
  return arr.map((x) => ({ ...x, sender: lower(x.sender) }));
}

export function chunkName(i: number): string {
  return `tape.bin.${String(i).padStart(3, "0")}`;
}

export function countByKind(events: TapeLine[]): Record<string, number> {
  const c: Record<string, number> = { INIT: 0, MODIFY: 0, SWAP: 0, DONATE: 0, PFEE: 0 };
  for (const e of events) {
    const n = KIND_NAMES[e.k];
    if (n) c[n] = (c[n] ?? 0) + 1;
  }
  return c;
}
