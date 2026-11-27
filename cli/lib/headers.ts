import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { errorMessage, log } from "./log.js";
import type { BlockHeader, Hex, Rpc } from "./rpc.js";

/**
 * Fetch block headers with bounded concurrency (viem batches concurrent calls into JSON-RPC batches),
 * retrying with backoff, and caching to `cachePath` so the step is resumable.
 */
export async function fetchHeaders(
  rpc: Rpc,
  blocks: bigint[],
  opts: { concurrency?: number; cachePath?: string; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Map<bigint, BlockHeader>> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out = new Map<bigint, BlockHeader>();
  if (opts.cachePath && existsSync(opts.cachePath)) {
    for (const [n, h, t] of JSON.parse(readFileSync(opts.cachePath, "utf8")) as [string, Hex, string][])
      out.set(BigInt(n), { number: BigInt(n), hash: h, timestamp: BigInt(t) });
  }
  const todo = blocks.filter((b) => !out.has(b));
  if (todo.length > 500) process.stderr.write(`[headers] estimated ${todo.length} eth_getBlockByNumber calls, concurrency ${opts.concurrency ?? 25}\n`);
  let next = 0;
  let done = 0;
  const save = () => {
    if (opts.cachePath)
      writeFileSync(opts.cachePath, JSON.stringify([...out.values()].map((h) => [h.number.toString(), h.hash, h.timestamp.toString()])));
  };
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= todo.length) return;
      const b = todo[i] as bigint;
      for (let attempt = 0; ; attempt++) {
        try {
          out.set(b, await rpc.getBlockHeader(b));
          break;
        } catch (e) {
          if (attempt >= 8) throw new Error(`header ${b}: ${errorMessage(e)}`);
          await sleep(2 ** attempt * 250 + Math.random() * 250);
        }
      }
      if (++done % 1000 === 0) {
        save();
        log("headers.progress", { done, of: todo.length });
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 25 }, () => worker()));
  save();
  return out;
}
