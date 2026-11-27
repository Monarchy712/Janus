import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import Ajv2020Module from "ajv/dist/2020.js";
import { encodeAbiParameters, getAddress, keccak256, slice, stringToBytes, type Hex } from "viem";
import { canonicalHash } from "../lib/canonical.js";
import { RPC_ENV_VARS } from "../lib/chains.js";
import { CODE_PATHS, codeBinding } from "../lib/codebinding.js";
import { log } from "../lib/log.js";
import { arbIdentity, computeSegment, headline, type Headline, type IdentityReport, type Metrics } from "../metrics/compute.js";
import { readRaw } from "../metrics/raw.js";
import { VERSION } from "../version.js";

/** ADR-020: any hook, configured by artifact, flag bits and constructor args (with placeholders). */
export interface HookCfg {
  name: string; // "FixedFeeHook" marks the baseline
  artifact: string; // forge artifact "File.sol:Contract" (src/ or examples/)
  flags: string; // hook permission bits, e.g. "0x08C0"
  constructorArgs: { types: string[]; values: (string | string[])[] };
  setBandAtBench?: boolean; // call setBand(tick ± 20·spacing) at benchFrom (CuratedRangeHook)
}
export interface RunCfg {
  id: string;
  hook: HookCfg;
  strategy: "StaticRange" | "BandRebalance";
  strategyArgs: Record<string, string>;
}

/** address(uint160(uint256(keccak256("janus.placeholder.<name>")))) — the harness swaps these for real addresses */
export function placeholder(name: string): Hex {
  return getAddress(slice(keccak256(stringToBytes(`janus.placeholder.${name}`)), 12));
}

const PLACEHOLDERS: Record<string, string> = {
  $manager: "manager",
  $curator: "curator",
  $backgroundRouter: "backgroundRouter",
  $strategyRouter: "strategyRouter",
};

/** ABI-encode configured constructor args; `$routers` = [background router, strategy router]. */
export function encodeHookArgs(h: HookCfg): Hex {
  const { types, values } = h.constructorArgs;
  if (types.length !== values.length) throw new Error(`hook ${h.name}: ${types.length} types but ${values.length} values`);
  const conv = (type: string, v: string): unknown => {
    const ph = PLACEHOLDERS[v];
    if (ph) return placeholder(ph);
    if (type === "address") return getAddress(v);
    if (type === "bool") return v === "true";
    if (/^u?int\d*$/.test(type)) return BigInt(v);
    if (/^bytes\d+$/.test(type)) return v as Hex;
    throw new Error(`hook ${h.name}: unsupported constructor arg type ${type}`);
  };
  const vals = values.map((v, i) => {
    const type = types[i] as string;
    if (v === "$routers") return [placeholder("backgroundRouter"), placeholder("strategyRouter")];
    if (Array.isArray(v)) return v.map((x) => conv(type.replace(/\[\]$/, ""), x));
    return conv(type, v);
  });
  return encodeAbiParameters(types.map((type) => ({ type })), vals as never);
}
export interface BenchCfg {
  tape: string;
  benchFrom: string;
  /** block splitting pre/post-withdrawal segments; null = no split (only the "full" segment) */
  withdrawalBlock: string | null;
  /** ADR-027: output files (default reports/results.json, reports/tearsheet.json) */
  outputs?: { results: string; tearsheet: string };
  anchored: boolean;
  budgetBps: string;
  gasPriceWei: string;
  refPriceCsv: string | null;
  runs: RunCfg[];
}

export class SchemaError extends Error {}

// ajv ships CJS: under NodeNext the default import is the module object; the class is its `.default`
type AjvCtor = new (o: { allErrors: boolean; strict: boolean }) => {
  compile: (s: unknown) => ((d: unknown) => boolean) & { errors?: unknown };
  errorsText: (e: unknown) => string;
};
const Ajv2020 = ((Ajv2020Module as unknown as { default?: AjvCtor }).default ?? (Ajv2020Module as unknown as AjvCtor)) as AjvCtor;

/** "File.sol:Contract" → out/File.sol/Contract.json */
function artifactPath(artifact: string): string {
  const [file, contract] = artifact.split(":");
  return `out/${file}/${contract}.json`;
}

/** keccak256 of the artifact's compiler metadata (compiler, optimizer, evm, relative source paths) — ADR-003 #30. */
function metadataHash(artifact: string): Hex {
  const p = artifactPath(artifact);
  if (!existsSync(p)) throw new Error(`artifact ${artifact} missing at ${p}; run forge build`);
  return keccak256(stringToBytes((JSON.parse(readFileSync(p, "utf8")) as { rawMetadata: string }).rawMetadata));
}

function sh(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

/** Env for forge: the parent env minus secrets (no RPC URL of any chain is needed or passed). */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const k of RPC_ENV_VARS) delete env[k];
  return env;
}

/** Run one configured run through forge (explicit args, no shell). */
export function runForge(cfg: BenchCfg, run: RunCfg): void {
  const runJson = JSON.stringify({
    id: run.id,
    hook: {
      artifact: run.hook.artifact,
      flags: BigInt(run.hook.flags).toString(),
      argsHex: encodeHookArgs(run.hook),
      setBandAtBench: run.hook.setBandAtBench ?? false,
    },
    strategy: run.strategy,
    strategyArgs: run.strategyArgs,
    anchored: cfg.anchored,
    budgetBps: cfg.budgetBps,
    benchFrom: cfg.benchFrom,
    tape: cfg.tape, // ADR-027: the harness replays this tape (default: the ADR-005 tape)
  });
  const args = ["test", "--match-contract", "BenchmarkTest", "--match-test", "test_benchmark_run"];
  log("benchmark.forge", { run: run.id, args });
  const r = spawnSync("forge", args, { encoding: "utf8", env: childEnv({ JANUS_RUN_JSON: runJson }), maxBuffer: 64 << 20 });
  if (r.status !== 0 || !/\[PASS\] test_benchmark_run/.test(r.stdout)) {
    throw new Error(`forge run ${run.id} failed (exit ${r.status}):\n${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`);
  }
}

const SEGMENTS = ["full", "preWithdrawal", "postWithdrawal"] as const;
type Segment = (typeof SEGMENTS)[number];
/** Segments of a config: the withdrawal split only when a withdrawal block is configured. */
export function segmentsOf(cfg: BenchCfg): Segment[] {
  return cfg.withdrawalBlock === null || cfg.withdrawalBlock === undefined ? ["full"] : [...SEGMENTS];
}

/** ADR-019 identity report as decimal strings (token1 wei at the historical price). */
function identityJson(i: IdentityReport) {
  return {
    rule: "per token: arb delta + LP ex-fee change + LP owed-fee change + protocol fee accrued = dust, |dust| <= 9n+3 wei; valued: LP ex-fee loss = arb net profit + fees paid to LPs + fees paid to the protocol (ADR-026)",
    arbBlocks: String(i.arbBlocks), violations: String(i.violations), maxAbsDustWei: i.maxAbsDust.toString(),
    lpExFeeLoss: i.lpExFeeLoss.toString(), arbNetProfit: i.arbNetProfit.toString(), arbFeesPaid: i.arbFeesPaid.toString(),
    arbProtocolFeesPaid: i.arbProtocolFeesPaid.toString(),
    arbGrossProfit: i.arbGrossProfit.toString(), valuedResidualWei: i.valuedResidual.toString(), maxAbsBlockResidualWei: i.maxAbsBlockResidual.toString(),
  };
}

export function computeResults(cfg: BenchCfg) {
  const tapeName = basename(cfg.tape);
  const meta = JSON.parse(readFileSync(join(cfg.tape, "meta.json"), "utf8"));
  const toBlock = BigInt(meta.toBlock);
  const segs = segmentsOf(cfg);
  const sym = { sym0: String(meta.tokens?.[0]?.symbol ?? "token0"), sym1: String(meta.tokens?.[1]?.symbol ?? "token1") };
  const runs = cfg.runs.map((run) => {
    const { header, recs } = readRaw(join("reports/raw", tapeName, `${run.id}.jsonl`));
    const bind = JSON.parse(readFileSync(join("reports/raw", tapeName, `${run.id}.run.json`), "utf8"));
    const bench = BigInt(header.benchFrom);
    const base = { budget0: BigInt(header.budget0), budget1: BigInt(header.budget1), gasPriceWei: BigInt(cfg.gasPriceWei), ...sym };
    const metrics: Partial<Record<Segment, Metrics>> = { full: computeSegment(recs, { ...base, from: bench, to: toBlock, isFullWindow: true }) };
    if (cfg.withdrawalBlock !== null && cfg.withdrawalBlock !== undefined) {
      const w = BigInt(cfg.withdrawalBlock);
      metrics.preWithdrawal = computeSegment(recs, { ...base, from: bench, to: w - 1n, isFullWindow: true });
      metrics.postWithdrawal = computeSegment(recs, { ...base, from: w, to: toBlock, isFullWindow: false });
    }
    // integrity: the raw file must be exactly what the forge run hashed (catches files overwritten by another writer)
    let chain: Hex = `0x${"0".repeat(64)}`;
    for (const line of readFileSync(join("reports/raw", tapeName, `${run.id}.jsonl`), "utf8").replace(/\n$/, "").split("\n")) {
      chain = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "string" }], [chain, line]));
    }
    if (chain !== bind.rawExportHash) throw new Error(`run ${run.id}: raw file hash ${chain} != forge-recorded ${bind.rawExportHash}`);
    const identity = arbIdentity(recs);
    if (identity.violations > 0) throw new Error(`run ${run.id}: ${identity.violations} arbitrage blocks break the accounting identity (ADR-019)`);
    return { run, header, bind, metrics, identity };
  });
  const headlines: Headline[] = [];
  for (const c of runs) {
    if (c.run.hook.name === "FixedFeeHook") continue;
    const b = runs.find((x) => x.run.hook.name === "FixedFeeHook" && x.run.strategy === c.run.strategy);
    if (!b) throw new Error(`no FixedFeeHook baseline for strategy ${c.run.strategy}`);
    for (const seg of segs) headlines.push(headline(c.metrics[seg] as Metrics, b.metrics[seg] as Metrics, c.run.id, b.run.id, seg));
  }
  return { tapeName, meta, runs, headlines, segs };
}

export function buildTearsheet(cfg: BenchCfg, res: ReturnType<typeof computeResults>, configPath = "janus.config.json") {
  const cal = JSON.parse(readFileSync(join("reports/calibration", res.tapeName, "calibration.json"), "utf8"));
  const mh = cal.modeHistogram as Record<string, string>;
  const fidelity = {
    exactIn: mh["EXACT_IN"], exactOut: mh["EXACT_OUT"], limit: mh["LIMIT"], zeroMove: mh["ZERO_MOVE"], ambiguous: "0",
    fail: mh["FAIL"], checkpointMismatches: cal.checkpointMismatches, calibrationRawHash: cal.rawHash,
  };
  const configHash = canonicalHash(cfg);
  const m = res.meta;
  const ts = {
    schema: "janus.tearsheet/0.1",
    tool: {
      version: VERSION,
      gitCommit: sh("git", ["rev-parse", "HEAD"]), // informational only, excluded from the canonical hash (ADR-022)
      // a config other than janus.config.json (already a code path) is bound too (ADR-027)
      codeBinding: codeBinding((CODE_PATHS as readonly string[]).includes(configPath) ? [cfg.tape] : [cfg.tape, configPath]),
      forgeVersion: sh("forge", ["--version"]).split("\n")[0],
      solc: "0.8.26",
      v4CorePin: m.v4CorePin,
      compilerSettings: { optimizer: true, optimizerRuns: "200", viaIr: false, evmVersion: "cancun" },
    },
    tape: {
      chainId: m.chainId, poolManager: m.poolManager, poolId: m.poolId, fromBlock: m.fromBlock, toBlock: m.toBlock,
      fromBlockHash: m.fromBlockHash, toBlockHash: m.toBlockHash, events: m.events, tapeHash: m.tapeHash,
      refPrice: { source: "historical tape price (end-of-block sqrtPriceX96 of the last recorded Swap)", sha256: "n/a (no CSV, ADR-002)" },
    },
    runs: res.runs.map((r) => {
      const flat: Record<string, unknown> = {};
      for (const seg of res.segs) for (const [k, v] of Object.entries(r.metrics[seg] as Metrics)) flat[`${seg}.${k}`] = v;
      return {
        id: r.run.id,
        hook: {
          name: r.run.hook.name, artifact: r.run.hook.artifact, runtimeCodehash: r.bind.hookRuntimeCodehash,
          buildInfoHash: metadataHash(r.run.hook.artifact), address: r.bind.hookAddress, permissions: r.run.hook.flags,
          constructorArgs: r.run.hook.constructorArgs,
        },
        strategy: {
          name: r.run.strategy, runtimeCodehash: r.bind.strategyRuntimeCodehash,
          buildInfoHash: metadataHash(`${r.run.strategy}.sol:${r.run.strategy}`),
          params: r.run.strategyArgs,
        },
        config: {
          mode: cfg.anchored ? "TWIN anchored" : "TWIN orderFlowFixed-only", budget0: r.header.budget0, budget1: r.header.budget1,
          budgetBps: cfg.budgetBps, gasPriceWei: cfg.gasPriceWei, benchFrom: r.header.benchFrom, withdrawalBlock: cfg.withdrawalBlock, configHash,
        },
        fidelity,
        rawExportHash: r.bind.rawExportHash,
        labels: r.header.labels,
        arbAccountingIdentity: identityJson(r.identity),
        metrics: flat,
      };
    }),
    comparison: {
      baselineRunId: "FixedFeeHook run with the same strategy (ADR-003 #27)",
      headline: res.headlines.map((h) => ({ candidate: h.candidate, baseline: h.baseline, segment: h.segment, deltaHedgedLpPnl: h.deltaHedgedLpPnl })),
      decomposition: res.headlines.map((h) => ({ candidate: h.candidate, segment: h.segment, ...h.decomposition })),
    },
    labels: {
      counterfactual: true, backgroundLiquidityExogenous: true, referencePriceEndogenous: true, orderFlowFixed: true,
      anchored: cfg.anchored, lvr: "REANCHORING (LVR proxy vs historical pool price, not true LVR)",
    },
    hashes: { canonicalTearsheetHash: "" as Hex },
  };
  ts.hashes.canonicalTearsheetHash = canonicalHash(ts);
  validateTearsheet(ts);
  return ts;
}

/** Ajv (draft 2020-12) against schemas/tearsheet-v0.1.json; throws SchemaError (exit code 5). */
export function validateTearsheet(ts: unknown, schemaPath = "schemas/tearsheet-v0.1.json"): void {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(JSON.parse(readFileSync(schemaPath, "utf8")));
  if (!validate(ts)) throw new SchemaError(`tearsheet invalid: ${ajv.errorsText(validate.errors)}`);
}

export function runBenchmark(configPath: string, opts: { skipForge?: boolean } = {}) {
  const cfg = JSON.parse(readFileSync(configPath, "utf8")) as BenchCfg;
  if (!opts.skipForge) for (const run of cfg.runs) runForge(cfg, run);
  const res = computeResults(cfg);
  const results = {
    schema: "janus.results/0.1",
    config: cfg,
    runs: res.runs.map((r) => ({
      id: r.run.id, hook: r.run.hook.name, strategy: r.run.strategy, labels: r.header.labels, bindings: r.bind, metrics: r.metrics,
      arbAccountingIdentity: identityJson(r.identity),
    })),
    headlines: res.headlines,
  };
  const out = cfg.outputs ?? { results: "reports/results.json", tearsheet: "reports/tearsheet.json" };
  mkdirSync(dirname(out.results), { recursive: true });
  mkdirSync(dirname(out.tearsheet), { recursive: true });
  writeFileSync(out.results, JSON.stringify(results, null, 2) + "\n");
  const ts = buildTearsheet(cfg, res, relative(process.cwd(), resolve(configPath)));
  writeFileSync(out.tearsheet, JSON.stringify(ts, null, 2) + "\n");
  return { results, tearsheet: ts };
}
