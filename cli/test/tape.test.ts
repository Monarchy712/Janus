import { describe, expect, it } from "vitest";
import { canonicalLine, decodeChunk, encodeChunk, Kind, parseLine, sortDedupe, tapeHash, toStruct, toTapeLine, ZERO_ADDRESS } from "../lib/tape.js";
import { fixtureLogs } from "./fixtures.js";

const events = () => fixtureLogs().map((l) => toTapeLine(l));

describe("tape decoding (U-01, TypeScript side)", () => {
  it("decodes all five event types", () => {
    const e = events();
    expect(e.map((x) => x.k)).toEqual([Kind.INIT, Kind.MODIFY, Kind.SWAP, Kind.SWAP, Kind.DONATE, Kind.PFEE, Kind.MODIFY, Kind.MODIFY]);
    expect(e[0]).toMatchObject({ fee: 3000, tsp: 60, tick: 69726, sender: ZERO_ADDRESS });
    expect(e[1]).toMatchObject({ tl: -887220, tu: 887220, ld: 10n ** 18n });
    expect(e[2]).toMatchObject({ a0: -1000n, a1: 997n, tick: -887272, liq: 123456789n, fee: 3000 });
    expect(e[4]).toMatchObject({ d0: 5n, d1: 7n });
    expect(e[5]).toMatchObject({ pf: (100 << 12) | 50, sender: ZERO_ADDRESS });
    expect(e[0]?.ts).toBe(1_730_748_359n + 100n);
  });

  it("canonical lines have a fixed key order and decimal-string integers, and round-trip", () => {
    const lines = events().map(canonicalLine);
    expect(lines[2]).toBe(
      JSON.stringify({ k: "2", bn: "101", ts: "1730748460", ti: "1", li: "1", tx: events()[2]?.tx, bh: events()[2]?.bh, sender: "0x4529a01c7a0410167c5740c487a8de60232617bf", a0: "-1000", a1: "997", sqrtP: "2587650330974814143950190292037", liq: "123456789", tick: "-887272", fee: "3000" }),
    );
    for (const l of lines) expect(canonicalLine(parseLine(l))).toBe(l);
    expect(() => parseLine(lines[2]?.replace('"k":"2","bn"', '"bn"') ?? "")).toThrow();
  });
});

describe("sort and dedupe on shuffled fixtures", () => {
  it("restores (block, txIndex, logIndex) order and removes duplicates", () => {
    const e = events();
    const shuffled = [e[6], e[3], e[0], e[5], e[2], e[7], e[1], e[4], e[3], e[0]].filter((x) => x !== undefined);
    const r = sortDedupe(shuffled);
    expect(r.duplicates).toBe(2);
    expect(r.events.map(canonicalLine)).toEqual(e.map(canonicalLine));
  });
});

describe("tape hash stability (U-06)", () => {
  it("is the same for the same events regardless of input order, and changes with any field", () => {
    const lines = events().map(canonicalLine);
    const h1 = tapeHash(lines);
    const h2 = tapeHash(sortDedupe([...events()].reverse()).events.map(canonicalLine));
    expect(h1).toBe(h2);
    expect(h1).toBe(tapeHash(events().map(canonicalLine)));
    const changed = [...lines];
    changed[3] = (changed[3] ?? "").replace('"a0":"2000"', '"a0":"2001"');
    expect(tapeHash(changed)).not.toBe(h1);
  });
});

describe("tape.bin chunk", () => {
  it("abi-encodes TapeEvent[] and decodes back to the same structs", () => {
    const e = events();
    const decoded = decodeChunk(encodeChunk(e));
    expect(decoded).toEqual(e.map(toStruct));
  });
});
