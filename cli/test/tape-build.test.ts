import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pad, toHex } from "viem";
import { describe, expect, it } from "vitest";
import { validatePool } from "../commands/pool-validate.js";
import { buildTape } from "../commands/tape-build.js";
import { verifyTape } from "../commands/tape-verify.js";
import { newFetcherState } from "../lib/logs.js";
import { fixtureLogs, ID } from "./fixtures.js";
import { mockChain } from "./mockchain.js";

/** mock chain whose headers agree with the fixture logs (hash = pad(7n+1), ts = 1730748359 + n) */
function chain() {
  const rpc = mockChain([...fixtureLogs()].reverse(), { finalized: 5_000n, maxRange: 2n });
  rpc.getBlockHeader = async (n) => ({ number: n, hash: pad(toHex(n * 7n + 1n)), timestamp: 1_730_748_359n + n });
  return rpc;
}

describe("tape build + offline verify (end to end on a mock chain)", () => {
  it("builds a tape that verifies offline, and detects tampering", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janus-tape-"));
    const rpc = chain();
    const v = await validatePool(rpc, ID, newFetcherState());
    expect(v.pass).toBe(true);
    const vp = join(dir, "validation.json");
    writeFileSync(vp, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
    const out = join(dir, "tape");
    const meta = await buildTape(rpc, ID, newFetcherState(), { validationPath: vp, outDir: out, cacheDir: join(dir, "cache"), toBlock: 200n });
    expect(meta.events).toMatchObject({ INIT: 1, MODIFY: 3, SWAP: 2, DONATE: 1, PFEE: 1, total: 8 });
    expect(meta.poolKey.fee).toBe("3000");

    const ok = await verifyTape(out);
    expect(ok.errors).toEqual([]);
    expect(ok.tapeHash).toBe(meta.tapeHash);

    // a rebuild from the on-disk cache reproduces the same hash
    const st = newFetcherState();
    const meta2 = await buildTape(rpc, ID, st, { validationPath: vp, outDir: join(dir, "tape2"), cacheDir: join(dir, "cache"), toBlock: 200n });
    expect(meta2.tapeHash).toBe(meta.tapeHash);

    const p = join(out, "tape.jsonl");
    writeFileSync(p, readFileSync(p, "utf8").replace('"a0":"-1000"', '"a0":"-1001"'));
    const bad = await verifyTape(out);
    expect(bad.ok).toBe(false);
    expect(bad.errors.join("\n")).toMatch(/tapeHash/);
  });

  it("refuses a toBlock after the finalized block", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janus-tape-"));
    const rpc = chain();
    const v = await validatePool(rpc, ID, newFetcherState());
    const vp = join(dir, "v.json");
    writeFileSync(vp, JSON.stringify(v));
    await expect(buildTape(rpc, ID, newFetcherState(), { validationPath: vp, outDir: dir, cacheDir: dir, toBlock: 9_999n })).rejects.toThrow(/finalized/);
  });
});
