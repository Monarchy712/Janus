#!/usr/bin/env node
import { Command } from "commander";
import { pathToFileURL } from "node:url";
import { discoverPools } from "./commands/pool-discover.js";
import { probeRpc, validatePool } from "./commands/pool-validate.js";
import { ArchiveError, buildCheckpoints } from "./commands/checkpoints.js";
import { buildTape } from "./commands/tape-build.js";
import { runBenchmark, SchemaError } from "./commands/benchmark.js";
import { renderReport } from "./commands/report.js";
import { buildSite } from "./site/build.js";
import { DEFAULT_POOLS, type PoolSpec } from "./site/data.js";
import { deriveParams, matrixConfig } from "./lib/params.js";
import { runCalibrate } from "./commands/calibrate.js";
import { verifyTape } from "./commands/tape-verify.js";
import { loadDotEnv, rpcUrlFromEnv, UsageError } from "./lib/env.js";
import { writeJson } from "./lib/files.js";
import { errorMessage, log } from "./lib/log.js";
import { benchmarkSummary, calibrateSummary, conclude, paramsSummary, probeSummary, reportSummary, siteSummary, validateSummary, verifySummary } from "./lib/summary.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newFetcherState } from "./lib/logs.js";
import { makeRpc, type Hex, type Rpc } from "./lib/rpc.js";
import { chainByName, CHAIN_NAMES, maxHistorySpan, type ChainCfg } from "./lib/chains.js";
import { ArchiveTokenError, windowGuard } from "./lib/window.js";
import type { FetcherState } from "./lib/logs.js";

import { VERSION } from "./version.js";
export { VERSION };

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

/** ADR-024: --chain <name> → chain config (unichain, base). */
function chainArg(v: string): ChainCfg {
  if (!(CHAIN_NAMES as string[]).includes(v)) throw new UsageError(`--chain must be one of ${CHAIN_NAMES.join(", ")}, got ${v}`);
  return chainByName(v);
}

/** Read-only RPC for a chain; the URL comes from the chain's env var and is registered as a secret. */
function rpcFor(c: ChainCfg): Rpc {
  const r = makeRpc(rpcUrlFromEnv(c.rpcEnv), c.viemChain);
  return c.archiveWindowOnly ? windowGuard(r, maxHistorySpan(c)) : r; // ADR-024: every call inside the window
}
/** Fetcher state for a chain: first range tried = the provider maximum (ADR-024). */
function stateFor(c: ChainCfg): FetcherState {
  const s = newFetcherState();
  if (c.maxLogRange !== undefined) s.maxRange = c.maxLogRange;
  return s;
}
const CHAIN_OPT = ["--chain <name>", `chain (${CHAIN_NAMES.join(", ")})`, "unichain"] as const;

async function run(fn: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await fn();
  } catch (e) {
    if (e instanceof ArchiveTokenError) {
      log("error", { message: "STOP: the provider refused an archive request (personal token required)", call: errorMessage(e) });
      process.exitCode = ExitCode.RPC_CAPABILITY;
      return;
    }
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
    .description("Probe the chain's RPC: chainId, heads, contract code, archive eth_call, largest pool-filtered eth_getLogs range")
    .option(...CHAIN_OPT)
    .option("--pool <poolId>", "PoolId for the filtered getLogs probe (default: the most active pool in the last 200 blocks)")
    .option("--out <path>", "write the probe result here (default reports/rpc-probe.json; other chains reports/rpc-probe-<chain>.json)")
    .action((o: { chain: string; pool?: string; out?: string }) =>
      run(async () => {
        const c = chainArg(o.chain);
        const r = await probeRpc(rpcFor(c), o.pool ? poolArg(o.pool) : null, c);
        o.out ??= c.name === "unichain" ? "reports/rpc-probe.json" : `reports/rpc-probe-${c.name}.json`;
        writeJson(o.out, r);
        process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        conclude(probeSummary(r));
        if (!r.chainIdOk) return ExitCode.VALIDATION_FAILED;
        if (r.largestPoolFilteredGetLogsRange === null || (r.archive && !r.archive.ok)) return ExitCode.RPC_CAPABILITY;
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
        const c = chainArg(o.chain);
        const id = poolArg(o.pool);
        const r = await validatePool(rpcFor(c), id, stateFor(c), { cacheDir: ".cache", chain: c });
        writeJson(o.out ?? `reports/validation/${id}.json`, r);
        process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        conclude(validateSummary(r));
        if (r.archive && !r.archive.ok) return ExitCode.RPC_CAPABILITY;
        return r.pass ? ExitCode.OK : ExitCode.VALIDATION_FAILED;
      }),
    );

  pool
    .command("discover")
    .description("Find hookless static-fee ERC20/ERC20 pools initialized recently with 2,000-30,000 swaps")
    .option(...CHAIN_OPT)
    .option("--days <n>", "how many days back to scan Initialize events", "30")
    .option("--exclude <ids>", "comma-separated PoolIds to skip", "")
    .option("--require-protocol-fee", "keep pools with a non-zero ProtocolFeeUpdated followed by swaps; rank by swaps under it", false)
    .option("--out <path>", "output file (default reports/discovery.json; other chains reports/discovery-<chain>.json)")
    .action((o: { chain: string; days: string; exclude: string; requireProtocolFee: boolean; out?: string }) =>
      run(async () => {
        const c = chainArg(o.chain);
        o.out ??= c.name === "unichain" ? "reports/discovery.json" : `reports/discovery-${c.name}.json`;
        const days = Number(o.days);
        if (!Number.isInteger(days) || days <= 0) throw new UsageError("--days must be a positive integer");
        const exclude = new Set(o.exclude.split(",").filter(Boolean).map((x) => poolArg(x)));
        const r = await discoverPools(rpcFor(c), days, stateFor(c), exclude, ".cache", { chain: c, requireProtocolFee: o.requireProtocolFee });
        writeJson(o.out, r);
        process.stdout.write(JSON.stringify({ ...r, all: `${r.all.length} pools (see ${o.out})`, ...("closest" in r ? { closest: `${r.closest?.length} pools (see ${o.out})` } : {}) }, null, 2) + "\n");
        return r.ranked.length ? ExitCode.OK : ExitCode.VALIDATION_FAILED;
      }),
    );

  const tape = program.command("tape").description("Event tapes");
  tape
    .command("build")
    .description("Build tape.jsonl, tape.bin.NNN and meta.json from Initialize to a finalized block")
    .option("--chain <name>", "chain", "unichain")
    .requiredOption("--pool <poolId>", "PoolId (must have passed `pool validate`)")
    .option("--to <block>", "last block (default: finalized)")
    .option("--out <dir>", "output dir (default tapes/<poolId>)")
    .option("--validation <path>", "validation file (default reports/validation/<poolId>.json)")
    .option("--concurrency <n>", "initial parallel eth_getLogs requests", "4")
    .action((o: { chain: string; pool: string; to?: string; out?: string; validation?: string; concurrency: string }) =>
      run(async () => {
        const c = chainArg(o.chain);
        const id = poolArg(o.pool);
        const meta = await buildTape(rpcFor(c), id, stateFor(c), {
          chain: c,
          validationPath: o.validation ?? `reports/validation/${id}.json`,
          outDir: o.out ?? `tapes/${id}`,
          cacheDir: ".cache",
          toBlock: o.to !== undefined ? BigInt(o.to) : undefined,
          concurrency: Number(o.concurrency),
        });
        process.stdout.write(JSON.stringify(meta, null, 2) + "\n");
        return ExitCode.OK;
      }),
    );
  tape
    .command("verify")
    .description("Verify a tape offline (hash, ordering, counts, chunks); --rpc also re-checks block hashes")
    .requiredOption("--tape <dir>", "tape directory")
    .option("--rpc", "re-check every block hash against the chain's RPC (RPC_UNICHAIN, RPC_BASE)", false)
    .option(...CHAIN_OPT)
    .action((o: { tape: string; rpc: boolean; chain: string }) =>
      run(async () => {
        const c = chainArg(o.chain);
        const r = await verifyTape(o.tape, o.rpc ? rpcFor(c) : undefined);
        process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        conclude(verifySummary(r));
        return r.ok ? ExitCode.OK : ExitCode.VALIDATION_FAILED;
      }),
    );

  program
    .command("checkpoints")
    .description("Checkpoints")
    .command("build")
    .description("Read StateView at every N tape events plus the last block (archive eth_call via Multicall3)")
    .requiredOption("--tape <dir>", "tape directory")
    .option(...CHAIN_OPT)
    .option("--every <n>", "events between checkpoints", "500")
    .action((o: { tape: string; every: string; chain: string }) =>
      run(async () => {
        try {
          const r = await buildCheckpoints(rpcFor(chainArg(o.chain)), o.tape, Number(o.every));
          process.stdout.write(JSON.stringify(r, null, 2) + "\n");
          return ExitCode.OK;
        } catch (e) {
          if (e instanceof ArchiveError) {
            log("error", { message: "RPC lacks archive state", detail: errorMessage(e) });
            return ExitCode.RPC_CAPABILITY;
          }
          throw e;
        }
      }),
    );

  program
    .command("params")
    .description("Derive CuratedRangeHook and BandRebalance parameters from a tape's pre-benchmark swaps (ADR-027, offline)")
    .requiredOption("--tape <dir>", "tape directory")
    .option("--out <path>", "output file (default reports/params/<tape>.json)")
    .option("--emit-config <path>", "also write an anchored {FixedFee, CuratedRange} x {StaticRange, BandRebalance} benchmark config")
    .option("--results <path>", "results file named in the emitted config", "reports/results.json")
    .option("--tearsheet <path>", "tearsheet file named in the emitted config", "reports/tearsheet.json")
    .action((o: { tape: string; out?: string; emitConfig?: string; results: string; tearsheet: string }) =>
      run(async () => {
        const tapeDir = o.tape.replace(/\/+$/, "");
        const p = deriveParams(tapeDir);
        const out = o.out ?? `reports/params/${p.tape}.json`;
        writeJson(out, p);
        if (o.emitConfig) writeJson(o.emitConfig, matrixConfig(tapeDir, p, { results: o.results, tearsheet: o.tearsheet }));
        process.stdout.write(JSON.stringify(p, null, 2) + "\n");
        conclude(paramsSummary(p, out, o.emitConfig));
        return ExitCode.OK;
      }),
    );

  program
    .command("calibrate")
    .description("Hookless calibration of a tape with the CALIBRATION_SPEC classifier (forge, offline); exit 4 on FAIL")
    .requiredOption("--tape <dir>", "tape directory")
    .action((o: { tape: string }) =>
      run(async () => {
        const r = runCalibrate(o.tape);
        const s = r.summary;
        process.stdout.write(
          JSON.stringify(
            s
              ? { passed: r.passed, report: r.report, swaps: s.swaps, modeHistogram: s.modeHistogram, checkpointsCompared: s.checkpointsCompared, checkpointMismatches: s.checkpointMismatches, rawHash: s.rawHash }
              : { passed: r.passed },
            null,
            2,
          ) + "\n",
        );
        if (!r.passed) {
          process.stderr.write(r.stdout.slice(-3000));
          conclude(calibrateSummary(false, s, r.report));
          return ExitCode.CALIBRATION_FAIL;
        }
        conclude(calibrateSummary(true, s, r.report));
        return ExitCode.OK;
      }),
    );
  program
    .command("benchmark")
    .description("Run every configured hook x strategy through forge and write reports/results.json + tearsheet.json")
    .option("--config <path>", "config file", "janus.config.json")
    .option("--skip-forge", "reuse existing raw exports (metrics + tearsheet only)", false)
    .action((o: { config: string; skipForge: boolean }) =>
      run(async () => {
        try {
          const { results, tearsheet } = runBenchmark(o.config, { skipForge: o.skipForge });
          process.stdout.write(JSON.stringify({ canonicalTearsheetHash: tearsheet.hashes.canonicalTearsheetHash }) + "\n");
          if (process.stderr.isTTY) {
            // token1's decimals, for a readable amount: from the tape's meta.json, the file the benchmark itself read
            const meta = JSON.parse(readFileSync(join(results.config.tape, "meta.json"), "utf8")) as { tokens: { decimals: string }[] };
            const resultsPath = results.config.outputs?.results ?? "reports/results.json";
            conclude(benchmarkSummary(results, Number(meta.tokens[1]!.decimals), resultsPath));
          }
          return ExitCode.OK;
        } catch (e) {
          if (e instanceof SchemaError) {
            log("error", { message: errorMessage(e) });
            return ExitCode.SCHEMA_INVALID;
          }
          throw e;
        }
      }),
    );
  program
    .command("report")
    .description("Render reports/index.html (static, inline SVG) from results.json and the raw exports")
    .option("--input <path>", "results file", "reports/results.json")
    .option("--output <path>", "HTML file", "reports/index.html")
    .action((o: { input: string; output: string }) =>
      run(async () => {
        renderReport(o.input, o.output);
        process.stdout.write(o.output + "\n");
        conclude(reportSummary(o.output));
        return ExitCode.OK;
      }),
    );

  program
    .command("site")
    .description("Build the static website (site/index.html + one page per further pool) from the committed results and tearsheets (ADR-028)")
    .option("--out <dir>", "output directory", "site")
    .option("--results <paths...>", "results files, main pool first (default: reports/results.json reports/pool2/results.json)")
    .action((o: { out: string; results?: string[] }) =>
      run(async () => {
        const specs: PoolSpec[] = o.results ? o.results.map((r, i) => ({ results: r, role: i === 0 ? "main" : "stress" })) : DEFAULT_POOLS;
        const pages = buildSite(o.out, specs);
        for (const pg of pages) {
          log("info", { message: "site page", file: pg.file, bytes: pg.bytes, pool: pg.pool });
          process.stdout.write(pg.file + "\n");
        }
        conclude(siteSummary(pages.map((pg) => pg.file), o.out));
        return ExitCode.OK;
      }),
    );

  return program;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotEnv();
  await buildProgram().parseAsync(process.argv);
}
