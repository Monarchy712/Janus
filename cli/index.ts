#!/usr/bin/env node
import { Command } from "commander";
import { pathToFileURL } from "node:url";
import { probeRpc, validatePool } from "./commands/pool-validate.js";
import { loadDotEnv, rpcUrlFromEnv, UsageError } from "./lib/env.js";
import { writeJson } from "./lib/files.js";
import { errorMessage, log } from "./lib/log.js";
import { newFetcherState } from "./lib/logs.js";
import { makeRpc, type Hex } from "./lib/rpc.js";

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

const POOL_ID = /^0x[0-9a-fA-F]{64}$/;
function poolArg(v: string): Hex {
  if (!POOL_ID.test(v)) throw new UsageError(`--pool must be a 32-byte hex PoolId, got ${v}`);
  return v.toLowerCase() as Hex;
}

function chainArg(v: string): void {
  if (v !== "unichain") throw new UsageError(`only --chain unichain is supported, got ${v}`);
}

async function run(fn: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await fn();
  } catch (e) {
    log("error", { message: errorMessage(e) });
    process.exitCode = e instanceof UsageError ? ExitCode.USAGE : ExitCode.VALIDATION_FAILED;
  }
}

export function buildProgram(): Command {
  const program = new Command();
  program
    .name("janus")
    .description("Replay a real Uniswap v4 pool from chain history and benchmark hooks against it.")
    .version(VERSION);

  const rpc = program.command("rpc").description("RPC utilities");
  rpc
    .command("probe")
    .description("Probe RPC_UNICHAIN: chainId, heads, largest pool-filtered eth_getLogs range")
    .requiredOption("--pool <poolId>", "PoolId used for the filtered getLogs probe")
    .option("--out <path>", "write the probe result here", "reports/rpc-probe.json")
    .action((o: { pool: string; out: string }) =>
      run(async () => {
        const r = await probeRpc(makeRpc(rpcUrlFromEnv()), poolArg(o.pool));
        writeJson(o.out, r);
        process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        if (!r.chainIdOk) return ExitCode.VALIDATION_FAILED;
        if (r.largestPoolFilteredGetLogsRange === null) return ExitCode.RPC_CAPABILITY;
        return ExitCode.OK;
      }),
    );

  const pool = program.command("pool").description("Pool validation");
  pool
    .command("validate")
    .description("Validate a hookless v4 pool (Initialize, PoolId, fee, tokens, archive, swap count)")
    .option("--chain <name>", "chain", "unichain")
    .requiredOption("--pool <poolId>", "PoolId")
    .option("--out <path>", "output file (default reports/validation/<poolId>.json)")
    .action((o: { chain: string; pool: string; out?: string }) =>
      run(async () => {
        chainArg(o.chain);
        const id = poolArg(o.pool);
        const r = await validatePool(makeRpc(rpcUrlFromEnv()), id, newFetcherState());
        writeJson(o.out ?? `reports/validation/${id}.json`, r);
        process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        if (r.archive && !r.archive.ok) return ExitCode.RPC_CAPABILITY;
        return r.pass ? ExitCode.OK : ExitCode.VALIDATION_FAILED;
      }),
    );

  return program;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotEnv();
  await buildProgram().parseAsync(process.argv);
}
