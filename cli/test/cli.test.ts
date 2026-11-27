import { describe, expect, it } from "vitest";
import { buildProgram, ExitCode, VERSION } from "../index.js";

describe("janus CLI scaffold", () => {
  it("is named janus and reports its version", () => {
    const program = buildProgram();
    expect(program.name()).toBe("janus");
    expect(program.version()).toBe(VERSION);
  });

  it("exposes the documented exit codes", () => {
    expect(ExitCode).toEqual({
      OK: 0,
      USAGE: 1,
      VALIDATION_FAILED: 2,
      RPC_CAPABILITY: 3,
      CALIBRATION_FAIL: 4,
      SCHEMA_INVALID: 5,
    });
  });
});
