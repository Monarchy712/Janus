import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bytesToHex, keccak256 } from "viem";
import { fetchHeaders } from "../lib/headers.js";
import { lower } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { canonicalLine, cmpEvents, CHUNK_SIZE, countByKind, decodeChunk, encodeChunk, Kind, parseLine, TAPE_SCHEMA, tapeHash, toStruct } from "../lib/tape.js";

export interface VerifyResult {
  ok: boolean;
  errors: string[];
  events: number;
  tapeHash: Hex;
  counts: Record<string, number>;
  rpcChecked: boolean;
}

/** Offline verification (ADR-003 #16): hash, ordering, counts, chunk bytes. With `rpc`, also re-checks block hashes. */
export async function verifyTape(dir: string, rpc?: Rpc): Promise<VerifyResult> {
  const errors: string[] = [];
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  if (meta.schema !== TAPE_SCHEMA) errors.push(`schema ${meta.schema}`);
  const text = readFileSync(join(dir, "tape.jsonl"), "utf8");
  if (!text.endsWith("\n")) errors.push("tape.jsonl must end with a newline");
  const lines = text.replace(/\n$/, "").split("\n");
  const hash = tapeHash(lines);
  if (hash !== meta.tapeHash) errors.push(`tapeHash ${hash} != meta ${meta.tapeHash}`);
  const events = lines.map((l, i) => {
    try {
      return parseLine(l);
    } catch (e) {
      errors.push(`line ${i + 1}: ${(e as Error).message}`);
      return undefined;
    }
  });
  const ok = events.filter((e) => e !== undefined);
  for (let i = 1; i < ok.length; i++) if (cmpEvents(ok[i - 1]!, ok[i]!) >= 0) errors.push(`order not strictly increasing at line ${i + 1}`);
  const keys = new Set(ok.map((e) => `${e.tx}:${e.li}`));
  if (keys.size !== ok.length) errors.push("duplicate (tx, logIndex)");
  const counts = countByKind(ok);
  for (const k of Object.keys(counts)) if (String(counts[k]) !== String(meta.events?.[k])) errors.push(`count ${k} ${counts[k]} != meta ${meta.events?.[k]}`);
  if (ok.length !== Number(meta.events?.total)) errors.push(`total ${ok.length} != meta ${meta.events?.total}`);
  const first = ok[0];
  if (!first || first.k !== Kind.INIT || first.bn.toString() !== meta.fromBlock) errors.push("first event is not INIT at fromBlock");
  if (first && (first.c0 !== meta.poolKey.currency0 || first.c1 !== meta.poolKey.currency1 || String(first.fee) !== meta.poolKey.fee || String(first.tsp) !== meta.poolKey.tickSpacing || first.hooks !== meta.poolKey.hooks))
    errors.push("INIT line does not match meta.poolKey");
  for (const e of ok) if (e.bn < BigInt(meta.fromBlock) || e.bn > BigInt(meta.toBlock)) errors.push(`event at ${e.bn} outside [fromBlock, toBlock]`);

  // chunks: re-encode from JSONL, compare to file bytes and meta hashes, and decode the files
  for (let i = 0; i < meta.chunks.length; i++) {
    if (String(meta.chunks.length) !== String(meta.chunkCount)) errors.push("chunkCount mismatch");
    const c = meta.chunks[i];
    const p = join(dir, c.file);
    if (!existsSync(p)) {
      errors.push(`missing ${c.file}`);
      continue;
    }
    const fileHex = bytesToHex(readFileSync(p));
    const slice = ok.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    if (fileHex !== encodeChunk(slice)) errors.push(`${c.file} bytes differ from re-encoded JSONL`);
    if (keccak256(fileHex) !== c.keccak256) errors.push(`${c.file} keccak differs from meta`);
    const dec = decodeChunk(fileHex);
    if (dec.length !== slice.length || JSON.stringify(dec.map((x) => x.kind)) !== JSON.stringify(slice.map((e) => toStruct(e).kind)))
      errors.push(`${c.file} decodes to a different event list`);
  }
  if (meta.chunks.length !== Math.ceil(ok.length / CHUNK_SIZE)) errors.push("chunk count mismatch");
  void canonicalLine;

  if (rpc) {
    const chainId = await rpc.chainId();
    if (String(chainId) !== String(meta.chainId)) errors.push(`RPC chainId ${chainId} != tape chainId ${meta.chainId}`);
    const blocks = [...new Set(ok.map((e) => e.bn))];
    const headers = await fetchHeaders(rpc, blocks);
    for (const e of ok) {
      const h = headers.get(e.bn);
      if (!h || lower(h.hash) !== e.bh) errors.push(`block hash mismatch at ${e.bn}`);
    }
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 50), events: ok.length, tapeHash: hash, counts, rpcChecked: !!rpc };
}
