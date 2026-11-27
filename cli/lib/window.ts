import { errorMessage, log } from "./log.js";
import type { Rpc } from "./rpc.js";

/** The provider refused an archive request without a personal token (STOP condition; never retried). */
export class ArchiveTokenError extends Error {}
/** A call would have gone below the archive window start (a bug: callers must stay inside the window). */
export class WindowError extends Error {}

const PERSONAL_TOKEN = /personal token/i;
export const isArchiveTokenError = (msg: string) => PERSONAL_TOKEN.test(msg);

/**
 * ADR-024 (endpoint constraint): every block-addressed call through the returned Rpc must be at or above the window
 * start (finalized − ADR-008 span), resolved once on first use. getLogs below it, eth_call/getCode/getBlock below it
 * throw WindowError before reaching the provider. A "personal token" refusal becomes ArchiveTokenError naming the call.
 */
export function windowGuard(rpc: Rpc, span: bigint): Rpc & { windowStart(): Promise<bigint> } {
  let start: Promise<bigint> | undefined;
  const windowStart = () => (start ??= rpc.blockNumber("finalized").then((f) => {
    const s = f - span;
    log("window.start", { finalized: f, span, windowStart: s });
    return s;
  }));
  const check = async (what: string, block: bigint | "latest") => {
    if (block === "latest") return;
    const s = await windowStart();
    if (block < s) throw new WindowError(`${what} at block ${block} is below the archive window start ${s}`);
  };
  const wrap = async <T>(what: string, f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      const msg = errorMessage(e);
      if (isArchiveTokenError(msg)) throw new ArchiveTokenError(`${what}: ${msg.slice(0, 200)}`);
      throw e;
    }
  };
  return {
    windowStart,
    chainId: () => rpc.chainId(),
    blockNumber: (tag) => rpc.blockNumber(tag),
    async getBlockHeader(n) {
      await check("eth_getBlockByNumber", n);
      return wrap(`eth_getBlockByNumber(${n})`, () => rpc.getBlockHeader(n));
    },
    async getLogs(f, from, to) {
      await check("eth_getLogs", from);
      return wrap(`eth_getLogs(${from}-${to})`, () => rpc.getLogs(f, from, to));
    },
    async call(to, data, block) {
      await check("eth_call", block);
      return wrap(`eth_call(to ${to}, data ${data.slice(0, 10)}, block ${block})`, () => rpc.call(to, data, block));
    },
    async getCode(addr, block) {
      await check("eth_getCode", block);
      return wrap(`eth_getCode(${addr}, block ${block})`, () => rpc.getCode(addr, block));
    },
  };
}

/** The guard's window start if `rpc` is window-guarded, else undefined (callers clamp their lowest block to it). */
export async function windowStartOf(rpc: Rpc): Promise<bigint | undefined> {
  const g = rpc as Partial<{ windowStart(): Promise<bigint> }>;
  return typeof g.windowStart === "function" ? g.windowStart() : undefined;
}
