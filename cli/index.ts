#!/usr/bin/env node
import { Command } from "commander";
import { pathToFileURL } from "node:url";

export const VERSION = "0.1.0";

/** Exit codes from docs/DEVELOPER_GUIDE.md. */
export const ExitCode = {
  OK: 0,
  USAGE: 1,
  VALIDATION_FAILED: 2,
  RPC_CAPABILITY: 3,
  CALIBRATION_FAIL: 4,
  SCHEMA_INVALID: 5,
} as const;

export function buildProgram(): Command {
  const program = new Command();
  program
    .name("janus")
    .description("Replay a real Uniswap v4 pool from chain history and benchmark hooks against it.")
    .version(VERSION);
  // Subcommands (pool validate, tape build, ...) are added from P1-T1 onwards.
  return program;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildProgram().parse(process.argv);
}
