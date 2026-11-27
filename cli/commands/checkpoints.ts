import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, multicall3Abi, type AbiParameter, type Hex } from "viem";
import { STATE_VIEW_ABI } from "../lib/abi.js";
import { chainById, CHAINS } from "../lib/chains.js";
import { errorMessage, log } from "../lib/log.js";
import type { Rpc } from "../lib/rpc.js";
import { Kind, parseLine, type TapeLine } from "../lib/tape.js";

/** Multicall3 (ADR-024: per chain in cli/lib/chains.ts; the same address on Unichain and Base). */
export const MULTICALL3: Hex = CHAINS.unichain.multicall3;
const BATCH = 250;

// src/types/Checkpoint.sol — ABI layout of checkpoints/NNN.bin
const CHECKPOINT_ABI: AbiParameter[] = [
  {
    type: "tuple",
    components: [
      { name: "blockNumber", type: "uint64" },
      { name: "afterEventIndex", type: "uint64" },
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      { name: "protocolFee", type: "uint24" },
      { name: "lpFee", type: "uint24" },
      { name: "liquidity", type: "uint128" },
      { name: "feeGrowthGlobal0X128", type: "uint256" },
      { name: "feeGrowthGlobal1X128", type: "uint256" },
      { name: "ticks", type: "tuple[]", components: [
        { name: "tick", type: "int24" }, { name: "liquidityGross", type: "uint128" }, { name: "liquidityNet", type: "int128" },
        { name: "feeGrowthOutside0X128", type: "uint256" }, { name: "feeGrowthOutside1X128", type: "uint256" } ] },
      { name: "words", type: "tuple[]", components: [{ name: "word", type: "int16" }, { name: "bitmap", type: "uint256" }] },
      { name: "positions", type: "tuple[]", components: [
        { name: "owner", type: "address" }, { name: "tickLower", type: "int24" }, { name: "tickUpper", type: "int24" },
        { name: "salt", type: "bytes32" }, { name: "liquidity", type: "uint128" },
        { name: "feeGrowthInside0LastX128", type: "uint256" }, { name: "feeGrowthInside1LastX128", type: "uint256" } ] },
    ],
  },
];

type CheckpointJson = {
  block: string; afterEventIndex: string;
  slot0: { sqrtPriceX96: string; tick: string; protocolFee: string; lpFee: string };
  liquidity: string; fg0: string; fg1: string;
  ticks: { tick: string; liquidityGross: string; liquidityNet: string; feeGrowthOutside0X128: string; feeGrowthOutside1X128: string }[];
  bitmap: { word: string; bitmap: string }[];
  positions: { owner: Hex; tickLower: string; tickUpper: string; salt: Hex; liquidity: string; feeGrowthInside0LastX128: string; feeGrowthInside1LastX128: string }[];
};

/** abi.encode(Checkpoint) for the Solidity replay (src/types/Checkpoint.sol). */
export function encodeCheckpoint(c: CheckpointJson): Hex {
  return encodeAbiParameters(CHECKPOINT_ABI, [{
    blockNumber: BigInt(c.block), afterEventIndex: BigInt(c.afterEventIndex),
    sqrtPriceX96: BigInt(c.slot0.sqrtPriceX96), tick: Number(c.slot0.tick), protocolFee: Number(c.slot0.protocolFee), lpFee: Number(c.slot0.lpFee),
    liquidity: BigInt(c.liquidity), feeGrowthGlobal0X128: BigInt(c.fg0), feeGrowthGlobal1X128: BigInt(c.fg1),
    ticks: c.ticks.map((x) => ({ tick: Number(x.tick), liquidityGross: BigInt(x.liquidityGross), liquidityNet: BigInt(x.liquidityNet), feeGrowthOutside0X128: BigInt(x.feeGrowthOutside0X128), feeGrowthOutside1X128: BigInt(x.feeGrowthOutside1X128) })),
    words: c.bitmap.map((w) => ({ word: Number(w.word), bitmap: BigInt(w.bitmap) })),
    positions: c.positions.map((q) => ({ owner: q.owner, tickLower: Number(q.tickLower), tickUpper: Number(q.tickUpper), salt: q.salt, liquidity: BigInt(q.liquidity), feeGrowthInside0LastX128: BigInt(q.feeGrowthInside0LastX128), feeGrowthInside1LastX128: BigInt(q.feeGrowthInside1LastX128) })),
  }]);
}

/** checkpoints/NNN.bin per checkpoint and checkpoints/index.bin = abi.encode(uint64[] blocks). */
export function writeCheckpointBins(tapeDir: string, cps: CheckpointJson[]): void {
  const dir = join(tapeDir, "checkpoints");
  mkdirSync(dir, { recursive: true });
  cps.forEach((c, i) => writeFileSync(join(dir, `${String(i).padStart(3, "0")}.bin`), Buffer.from(encodeCheckpoint(c).slice(2), "hex")));
  const idx = encodeAbiParameters([{ type: "uint64[]" }], [cps.map((c) => BigInt(c.block))]);
  writeFileSync(join(dir, "index.bin"), Buffer.from(idx.slice(2), "hex"));
}

type SvFn = "getSlot0" | "getLiquidity" | "getFeeGrowthGlobals" | "getTickInfo" | "getTickBitmap" | "getPositionInfo";
interface SvCall {
  fn: SvFn;
  args: readonly unknown[];
}

/** floor division for negative ticks */
const floorDiv = (a: number, b: number) => Math.floor(a / b);
export const wordOf = (tick: number, spacing: number) => floorDiv(floorDiv(tick, spacing), 256);

export class ArchiveError extends Error {}

async function multiRead(rpc: Rpc, stateView: Hex, calls: SvCall[], block: bigint, multicall3: Hex = MULTICALL3): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let i = 0; i < calls.length; i += BATCH) {
    const part = calls.slice(i, i + BATCH);
    const data = encodeFunctionData({
      abi: multicall3Abi,
      functionName: "aggregate3",
      args: [part.map((c) => ({ target: stateView, allowFailure: false, callData: encodeFunctionData({ abi: STATE_VIEW_ABI, functionName: c.fn, args: c.args as never }) }))],
    });
    let raw: Hex | undefined;
    for (let attempt = 0; raw === undefined; attempt++) {
      try {
        raw = await rpc.call(multicall3, data, block);
      } catch (e) {
        const msg = errorMessage(e);
        if (/missing trie node|header not found|state.*not available|historical state/i.test(msg)) throw new ArchiveError(`RPC lacks archive state at ${block}: ${msg}`);
        if (attempt >= 8) throw e;
        await new Promise((r) => setTimeout(r, 2 ** attempt * 250));
      }
    }
    const res = decodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", data: raw });
    res.forEach((r, j) => {
      const c = part[j] as SvCall;
      out.push(decodeFunctionResult({ abi: STATE_VIEW_ABI, functionName: c.fn, data: r.returnData }));
    });
  }
  return out;
}

/** Deterministic sample of up to n items via keccak(tapeHash, i) (blueprint checkpoints.ts spec). */
export function sample<T>(items: T[], n: number, tapeHash: Hex): T[] {
  if (items.length <= n) return [...items];
  const picked = new Set<number>();
  for (let i = 0; picked.size < n; i++) {
    const h = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [tapeHash, BigInt(i)])));
    picked.add(Number(h % BigInt(items.length)));
  }
  return [...picked].sort((a, b) => a - b).map((i) => items[i] as T);
}

export interface CheckpointPlan {
  block: bigint;
  afterEventIndex: number;
  ticks: number[];
  words: number[];
  positions: { owner: Hex; tl: number; tu: number; salt: Hex }[];
}

/** Checkpoints after every `every` events (end of that event's block) plus the tape's last block. */
export function planCheckpoints(events: TapeLine[], every: number, toBlock: bigint, spacing: number, tapeHash: Hex, nPositions = 50): CheckpointPlan[] {
  const blocks: bigint[] = [];
  for (let i = every; i <= events.length; i += every) blocks.push((events[i - 1] as TapeLine).bn);
  blocks.push(toBlock);
  const uniq = [...new Set(blocks)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const plans: CheckpointPlan[] = [];
  const ticks = new Set<number>();
  const pos = new Map<string, { owner: Hex; tl: number; tu: number; salt: Hex; liq: bigint }>();
  let idx = 0;
  for (const b of uniq) {
    while (idx < events.length && (events[idx] as TapeLine).bn <= b) {
      const e = events[idx] as TapeLine;
      if (e.k === Kind.MODIFY) {
        ticks.add(e.tl as number);
        ticks.add(e.tu as number);
        const key = `${e.sender}|${e.tl}|${e.tu}|${e.salt}`;
        const p = pos.get(key) ?? { owner: e.sender, tl: e.tl as number, tu: e.tu as number, salt: e.salt as Hex, liq: 0n };
        p.liq += e.ld as bigint;
        pos.set(key, p);
      }
      idx++;
    }
    const sortedTicks = [...ticks].sort((x, y) => x - y);
    const live = [...pos.entries()].filter(([, p]) => p.liq > 0n).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, p]) => ({ owner: p.owner, tl: p.tl, tu: p.tu, salt: p.salt }));
    plans.push({
      block: b,
      afterEventIndex: idx - 1,
      ticks: sortedTicks,
      words: [...new Set(sortedTicks.map((t) => wordOf(t, spacing)))].sort((x, y) => x - y),
      positions: sample(live, nPositions, tapeHash),
    });
  }
  return plans;
}

export async function buildCheckpoints(rpc: Rpc, tapeDir: string, every = 500) {
  const meta = JSON.parse(readFileSync(join(tapeDir, "meta.json"), "utf8"));
  const events = readFileSync(join(tapeDir, "tape.jsonl"), "utf8").replace(/\n$/, "").split("\n").map(parseLine);
  const spacing = Number(meta.poolKey.tickSpacing);
  const poolId = meta.poolId as Hex;
  const sv = meta.stateView as Hex;
  const chain = chainById(Number(meta.chainId));
  const chainId = await rpc.chainId();
  if (chainId !== chain.chainId) throw new Error(`RPC chainId ${chainId} != tape chainId ${chain.chainId}`);
  const mc = chain.multicall3;
  const plans = planCheckpoints(events, every, BigInt(meta.toBlock), spacing, meta.tapeHash as Hex);
  log("checkpoints.plan", { checkpoints: plans.length, every });

  // archive probe at the Initialize block (blueprint: exit 3 if archive state is missing)
  const svCode = await rpc.getCode(sv, BigInt(meta.fromBlock));
  if (svCode === "0x") throw new Error(`StateView has no code at ${meta.fromBlock}; the extsload fallback is not implemented (blueprint: unproven)`);
  await multiRead(rpc, sv, [{ fn: "getSlot0", args: [poolId] }], BigInt(meta.fromBlock), mc);

  const out = [];
  for (const p of plans) {
    const calls: SvCall[] = [
      { fn: "getSlot0", args: [poolId] },
      { fn: "getLiquidity", args: [poolId] },
      { fn: "getFeeGrowthGlobals", args: [poolId] },
      ...p.ticks.map((t) => ({ fn: "getTickInfo" as const, args: [poolId, t] })),
      ...p.words.map((w) => ({ fn: "getTickBitmap" as const, args: [poolId, w] })),
      ...p.positions.map((q) => ({ fn: "getPositionInfo" as const, args: [poolId, q.owner, q.tl, q.tu, q.salt] })),
    ];
    const r = await multiRead(rpc, sv, calls, p.block, mc);
    const [s0, liq, fg] = r as [[bigint, number, number, number], bigint, [bigint, bigint]];
    let k = 3;
    const ticks = p.ticks.map((t) => {
      const [lg, ln, o0, o1] = r[k++] as [bigint, bigint, bigint, bigint];
      return { tick: String(t), liquidityGross: lg.toString(), liquidityNet: ln.toString(), feeGrowthOutside0X128: o0.toString(), feeGrowthOutside1X128: o1.toString() };
    });
    const bitmap = p.words.map((w) => ({ word: String(w), bitmap: (r[k++] as bigint).toString() }));
    const positions = p.positions.map((q) => {
      const [l, f0, f1] = r[k++] as [bigint, bigint, bigint];
      return { owner: q.owner, tickLower: String(q.tl), tickUpper: String(q.tu), salt: q.salt, liquidity: l.toString(), feeGrowthInside0LastX128: f0.toString(), feeGrowthInside1LastX128: f1.toString() };
    });
    out.push({
      block: p.block.toString(),
      afterEventIndex: String(p.afterEventIndex),
      slot0: { sqrtPriceX96: s0[0].toString(), tick: String(s0[1]), protocolFee: String(s0[2]), lpFee: String(s0[3]) },
      liquidity: liq.toString(),
      fg0: fg[0].toString(),
      fg1: fg[1].toString(),
      ticks,
      bitmap,
      positions,
    });
    log("checkpoint", { block: p.block, ticks: ticks.length, words: bitmap.length, positions: positions.length, calls: Math.ceil(calls.length / BATCH) });
  }
  writeFileSync(join(tapeDir, "checkpoints.json"), JSON.stringify(out, null, 1) + "\n");
  writeCheckpointBins(tapeDir, out as CheckpointJson[]);
  return { checkpoints: out.length, every, file: join(tapeDir, "checkpoints.json") };
}
