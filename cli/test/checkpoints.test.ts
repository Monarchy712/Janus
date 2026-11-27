import { describe, expect, it } from "vitest";
import { planCheckpoints, sample, wordOf } from "../commands/checkpoints.js";
import { toTapeLine } from "../lib/tape.js";
import { fixtureLogs } from "./fixtures.js";

describe("checkpoint planning", () => {
  const events = fixtureLogs().map((l) => toTapeLine(l));
  it("places checkpoints every N events plus the last block, with ticks, words and live positions", () => {
    const plans = planCheckpoints(events, 3, 200n, 60, `0x${"11".repeat(32)}`);
    expect(plans.map((p) => p.block)).toEqual([101n, 103n, 200n]); // after events #3 (block 101) and #6 (block 103), then toBlock
    expect(plans[0]?.afterEventIndex).toBe(3); // block 101 has events 1..3
    expect(plans[2]?.ticks).toEqual([-887220, -60, 120, 887220]);
    expect(plans[2]?.words).toEqual([wordOf(-887220, 60), -1, 0, wordOf(887220, 60)]);
    // the -60/120 position was opened with a negative delta only, so it is not live
    expect(plans[2]?.positions).toHaveLength(1);
  });
  it("compresses negative ticks with floor division", () => {
    expect(wordOf(-60, 60)).toBe(-1);
    expect(wordOf(-1, 60)).toBe(-1);
    expect(wordOf(0, 60)).toBe(0);
    expect(wordOf(60 * 256, 60)).toBe(1);
  });
  it("samples deterministically and without repeats", () => {
    const xs = Array.from({ length: 200 }, (_, i) => i);
    const a = sample(xs, 50, `0x${"22".repeat(32)}`);
    expect(a).toEqual(sample(xs, 50, `0x${"22".repeat(32)}`));
    expect(new Set(a).size).toBe(50);
    expect(sample(xs, 50, `0x${"33".repeat(32)}`)).not.toEqual(a);
  });
});
