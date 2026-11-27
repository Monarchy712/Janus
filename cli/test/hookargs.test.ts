import { decodeAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { encodeHookArgs, placeholder } from "../commands/benchmark.js";

describe("configured hook constructor args (ADR-020)", () => {
  it("placeholders are the low 20 bytes of keccak256('janus.placeholder.<name>') — same as StrategyHarness._placeholder", () => {
    // the same values are pinned in test/unit/Placeholder.t.sol
    expect(placeholder("manager")).toBe("0x52Daee964969763eFD384CC0Df2aE51FFDa21745");
    expect(placeholder("curator")).toBe("0x12dF2962972f226df3a8578b633F29253E55FD1a");
    expect(placeholder("backgroundRouter")).toBe("0x87770a8595632aE00529c582Bc5d9c1593c80FED");
    expect(placeholder("strategyRouter")).toBe("0x0cBfa05234B113D32011831E4D2a9bB67E88F981");
  });

  it("encodes types/values with $routers expanded to [background, strategy]", () => {
    const hex = encodeHookArgs({
      name: "FixedFeeHook", artifact: "FixedFeeHook.sol:FixedFeeHook", flags: "0x08C0",
      constructorArgs: { types: ["address", "uint24", "address[]"], values: ["$manager", "2500", "$routers"] },
    });
    const [m, f, r] = decodeAbiParameters([{ type: "address" }, { type: "uint24" }, { type: "address[]" }], hex);
    expect(m).toBe(placeholder("manager"));
    expect(f).toBe(2500);
    expect(r).toEqual([placeholder("backgroundRouter"), placeholder("strategyRouter")]);
  });

  it("encodes signed ints and rejects mismatched lengths", () => {
    const hex = encodeHookArgs({
      name: "StepFeeHook", artifact: "StepFeeHook.sol:StepFeeHook", flags: "0x0080",
      constructorArgs: { types: ["address", "int24", "uint24", "uint24"], values: ["$manager", "-25800", "2000", "3500"] },
    });
    const [, mid] = decodeAbiParameters([{ type: "address" }, { type: "int24" }, { type: "uint24" }, { type: "uint24" }], hex);
    expect(mid).toBe(-25800);
    expect(() =>
      encodeHookArgs({ name: "x", artifact: "a:b", flags: "0x0080", constructorArgs: { types: ["address"], values: ["$manager", "1"] } }),
    ).toThrow(/types/);
  });
});
