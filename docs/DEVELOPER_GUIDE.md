# Developer guide

Everything below exists and was run on 2026-11-28 (`site`: 2026-12-01). Commands are `npm run janus -- <command>`; the CLI logs JSON lines
to stderr and prints its result to stdout. In a terminal (stderr is a TTY), `tape verify`, `calibrate`, `benchmark`, `report`, `site`,
`params`, `pool validate` and `rpc probe` also end with a plain ✔/✘ conclusion line on stderr, built from the values they
return (`cli/lib/summary.ts`); piped, in CI or in tests nothing extra is printed and stdout is byte-identical.

## Setup

```bash
git clone https://github.com/Monarchy712/Janus.git janus && cd janus
git submodule update --init --depth 1 lib/forge-std lib/v4-core   # only these and v4-core's solmate are needed
git -C lib/v4-core submodule update --init --depth 1 lib/solmate
forge build                                  # Foundry 1.9.0, solc 0.8.26; remappings only from remappings.txt (ADR-023)
                                             # prints ~2,300 lines of forge-lint style warnings; --no-lint hides them (same output)
npm ci                                       # Node >= 22.12
cp .env.example .env                         # only for commands marked RPC; never commit .env
```

`.env` holds `RPC_UNICHAIN=<archive RPC URL>` (Unichain mainnet, chain 130) and, for `--chain base`,
`RPC_BASE=<archive RPC URL>` (Base mainnet, chain 8453). Each needs archive `eth_call` and pool-filtered
`eth_getLogs`; the CLI adapts to the provider's block-range limit (ADR-004, ADR-007). The URLs are never printed,
written to a file or passed to forge.

Every RPC command takes `--chain unichain|base` (default `unichain`, ADR-024). The chain map in `cli/lib/chains.ts`
holds chainId, PoolManager, StateView, Multicall3, block time, the RPC env var and the timestamp cross-check
(Unichain: `ts = bn + 1730748359`; Base: none known, so the cross-check is skipped and `meta.json` says so). Block
counts derived from days (discovery window, ADR-008 span, finality fallback) use the chain's block time.

## Commands

| Command | Network | What it does |
|---|---|---|
| `rpc probe [--chain unichain] [--pool <poolId>] [--out reports/rpc-probe[-<chain>].json]` | RPC | chainId, latest/finalized block, code at PoolManager and StateView, `StateView.poolManager()`, archive `eth_call` at the ADR-008 span limit, largest pool-filtered `eth_getLogs` range (default pool: the most active in the last 200 blocks) |
| `pool validate --pool <poolId> [--chain unichain] [--out reports/validation/<poolId>.json]` | RPC | finds Initialize by archive binary search, recomputes the PoolId, checks hooks = 0, ERC20/ERC20, static fee, history span ≤ 5,200,000 blocks (Base: 2,592,000), then counts swaps (capped at 30,001) and ProtocolFeeUpdated events |
| `pool discover [--chain unichain] [--days 30] [--exclude <ids>] [--require-protocol-fee] [--out reports/discovery[-<chain>].json]` | RPC | scans recent Initialize events and ranks hookless static-fee pools with 2,000–30,000 swaps; `--require-protocol-fee` keeps pools whose swaps ran under a non-zero ProtocolFeeUpdated (direction-aware) and ranks by that count |
| `tape build --pool <poolId> [--chain unichain] [--to <block>] [--out tapes/<poolId>] [--validation <path>] [--concurrency 4]` | RPC | downloads all five event types from Initialize to `--to` (default: finalized), checks every block hash, writes `tape.jsonl`, `tape.bin.NNN`, `meta.json`, `ledger.json`; resumable via `.cache/` |
| `tape verify --tape <dir> [--rpc] [--chain unichain]` | offline (RPC with `--rpc`) | recomputes the tape hash, ordering, counts and chunk bytes; `--rpc` also re-checks block hashes |
| `checkpoints build --tape <dir> [--chain unichain] [--every 500]` | RPC | StateView snapshots every N events plus the last block → `checkpoints.json`, `checkpoints/NNN.bin` |
| `params --tape <dir> [--out reports/params/<tape>.json] [--emit-config <path> --results <path> --tearsheet <path>]` | offline | derives CuratedRangeHook and BandRebalance parameters from the tape's pre-benchmark swaps (ADR-027: EWMA percentiles, k, EWMA_ref, excursion, width, margin) and optionally writes a {FixedFeeHook, CuratedRangeHook} × {StaticRange, BandRebalance} anchored config; on the ADR-005 tape it reproduces `janus.config.json`'s hook and strategy arguments |
| `calibrate --tape <dir>` | offline | runs `forge test --match-contract CalibrateTest` on the tape (hookless, swap classifier, two runs) → `reports/calibration/<tape>/{calibration.json, swaps.jsonl, checkpoints.jsonl, fails.jsonl}` |
| `benchmark [--config janus.config.json] [--skip-forge]` | offline | one forge process per configured run (`BenchmarkTest`, replaying the config's `tape`), then metrics, headline and tearsheet → the config's `outputs` (default `reports/results.json`, `reports/tearsheet.json`; pool 2: `janus.base.config.json` → `reports/pool2/`); prints the canonical tearsheet hash. `--skip-forge` reuses existing raw exports |
| `report [--input reports/results.json] [--output reports/index.html]` | offline | static HTML report with inline SVG |
| `site [--out site] [--results <paths...>]` | offline | the static website (ADR-028) from the committed results, tearsheets, calibration, tape and raw exports: `site/index.html` (main pool) plus one page per further pool (`site/base-weth-vior.html`); default results `reports/results.json reports/pool2/results.json`, main pool first; deterministic (two builds are byte-identical) |

`npm run fixture` regenerates `tapes/fixture` (the synthetic tape used by Solidity unit tests).

Exit codes: 0 ok · 1 usage error · 2 validation failed / other error · 3 RPC lacks a needed capability · 4 calibration
FAIL · 5 tearsheet schema invalid.

## Benchmark configuration (`janus.config.json`)

| Field | Meaning |
|---|---|
| `tape` | tape directory (the committed one is `tapes/0x91891dfd…b0e0`) |
| `benchFrom` | first benchmark block; `"0"` = the block of the event at 50% of the tape |
| `withdrawalBlock` | block at which metrics are split into preWithdrawal / postWithdrawal segments |
| `anchored` | `true`: residual re-anchoring arbitrageur after each block (ADR-015); `false`: orderFlowFixed-only |
| `budgetBps` | strategy liquidity at entry as bps of active pool liquidity (default 1000 = 10%) |
| `gasPriceWei` | assumption used only for `rebalanceCostWei` |
| `refPriceCsv` | must be `null` (external reference prices are not implemented) |
| `runs[]` | `{ id, hook, strategy, strategyArgs }` |
| `runs[].hook` | `{ name, artifact: "File.sol:Contract", flags: "0x…", constructorArgs: { types, values }, setBandAtBench? }`; `name: "FixedFeeHook"` marks the baseline; values may use `$manager`, `$curator`, `$backgroundRouter`, `$strategyRouter`, `$routers` |
| `runs[].strategy` | `StaticRange` (`width`) or `BandRebalance` (`width`, `margin`, `cooldown`); `width` must be a multiple of the tick spacing |

Every non-baseline hook is compared with the FixedFeeHook run that has the same strategy, so keep one per strategy.

## Adding a hook

Put the contract in `examples/hooks/` (compiled with the project via `script = "examples"` in `foundry.toml`), add a
run as above, run `benchmark` and `report`. Requirements: the permission bits in `flags` must match what the
constructor validates (the hook is deployed with `deployCodeTo` at an address with exactly those bits), and the hook
must not need hookData, return deltas, its own token balances or external protocols. See the compatibility matrix in
the README. Example: `examples/hooks/StepFeeHook.sol`.

## Outputs

| Path | Content |
|---|---|
| `reports/calibration/<tape>/calibration.json` | mode histogram, FAILs, checkpoint results, raw hash (deterministic; runtime is in the ignored `calibration-runtime.json`) |
| `reports/calibration/<tape>/swaps.jsonl` | the classifier's mode, amountSpecified and price limit per swap (the TWIN input) |
| `reports/raw/<tape>/<runId>.jsonl` | header with labels, then one record per tape block from `benchFrom` |
| `reports/raw/<tape>/<runId>.run.json` | deployed hook/strategy codehashes and the raw-export hash recorded by forge |
| `reports/results.json` | metrics per run and segment, arbitrage identity, headlines |
| `reports/tearsheet.json` | schema `janus.tearsheet/0.1` (`schemas/tearsheet-v0.1.json`), canonical hash; binds code content via `tool.codeBinding`, `gitCommit` is informational (ADR-022) |
| `reports/index.html` | the report |
| `site/index.html`, `site/base-weth-vior.html` | the website (`npm run janus -- site`); CI's Pages workflow refuses a stale `site/` |

## Tests

```bash
forge test --no-match-contract Benchmark     # BenchmarkTest only runs when the CLI sets JANUS_RUN_JSON
npm run lint && npm test
```

Environment variables used by tests: `JANUS_TAPE_DIR` (CalibrateTest, NaiveReplayTest; defaults to the committed
tape / fixture) and `JANUS_RUN_JSON` (BenchmarkTest, set by the CLI).

## Not implemented (future work)

- Packaging Janus as a forge-installable library with a `JanusTest` base contract (cut in ADR-002).
- The curated-only background-liquidity counterfactual for CuratedRangeHook.
- External reference prices (`refPriceCsv`), trace validation, chains other than Unichain and Base.
- Base's `blockTimeSec` in `cli/lib/chains.ts` is 2 s, but the tape's timestamps show ~0.2 s per block (ADR-029).
