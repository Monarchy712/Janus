import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyTape } from "../commands/tape-verify.js";
import { writeFixture } from "../tools/make-fixture.js";

describe("tapes/fixture (input to the Solidity TapeReader test)", () => {
  it("is exactly what make-fixture.ts produces and verifies offline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janus-fx-"));
    mkdirSync(dir, { recursive: true });
    writeFixture(dir);
    for (const f of ["meta.json", "tape.jsonl", "tape.bin.000", "checkpoint-sample.bin"])
      expect(readFileSync(join(dir, f)).equals(readFileSync(join("tapes/fixture", f)))).toBe(true);
    const r = await verifyTape("tapes/fixture");
    expect(r.errors).toEqual([]);
  });
});
