# Troubleshooting

Read this when a `npm run janus -- …` or `forge` command exits non-zero or prints something unexpected. Always show
the user the actual error lines (the CLI logs JSON lines to stderr, e.g. `{"t":"…","event":"error","message":"…"}`), then the
likely cause and fix. **Never paste or echo an RPC URL**, even if an error message contains one. Redact it as
`<RPC_URL>`. Never fix a user's problem by editing `src/`, `test/`, `cli/`, `schemas/`, `foundry.toml`,
`remappings.txt` or `lib/`. Explain the cause and ask.

## Exit codes (`cli/index.ts` `ExitCode`)

| Code | Meaning | First thing to check |
|---|---|---|
| 0 | ok | |
| 1 | usage error | flag spelling, `--pool` must be a 32-byte hex PoolId, `--chain` must be `unichain` or `base`, `RPC_… is not set (put it in .env; see .env.example)` |
| 2 | validation failed / other error | the `message` in the stderr JSON line |
| 3 | RPC lacks a needed capability | archive state or `eth_getLogs`; see below |
| 4 | calibration FAIL | see "Calibration FAIL" |
| 5 | tearsheet schema invalid | a malformed config or results; see "Benchmark" |

## Hook placement and flags

**`HookAddressNotValid(address)`** (`lib/v4-core/src/libraries/Hooks.sol:67`) in the forge output of a benchmark
run (`forge run <id> failed …`).
- Cause: the `flags` in the config don't match the permissions the hook validates in its constructor
  (`Hooks.validateHookPermissions`) or `getHookPermissions()`. The hook is deployed at an address whose low 14 bits are
  exactly `flags` (`src/TapeReplay.sol:754`), and v4-core rejects any mismatch.
- Fix: recompute `flags` from the permission struct (bits table in SKILL.md, `Hooks.sol:28-46`), e.g. beforeSwap +
  afterSwap = `0x00C0`. Edit only the config.

**Flags include a callback the hook doesn't implement** → the PoolManager calls a missing function and the
event reverts (raised `revertsPerBlock_e6`, or a failing forge run). Remove the bit.

**Flags omit a callback the hook relies on** (e.g. afterSwap updating state) → no error, but the callback is never
called and results are wrong. Always derive flags from the code, never by trial.

**Fee is 0 / LP fees near zero for the hook run** → `beforeSwap` doesn't return `fee | 0x400000`. The twin is
dynamic-fee with stored LP fee 0, so without the override flag every swap is free (ADR-010). This is the user's hook's
issue, so explain it and ask before changing their hook.

**`artifact X missing at out/File.sol/Contract.json; run forge build`** → run `forge build`. Check that `artifact` is
`"File.sol:Contract"` and the file is under `examples/hooks/` (or `src/hooks/`).

**Compile errors: `Source "…BaseHook.sol" not found` / `@openzeppelin/…` not found** → only `v4-core/`, `solmate/`,
`forge-std/` are remapped (`remappings.txt`, ADR-023). See references/compatibility.md ("Fixable with consent").

**`hook <name>: unsupported constructor arg type <t>`** or **`<n> types but <m> values`** → fix `constructorArgs`
(allowed: `address`, `bool`, `uintN`, `intN`, `bytesN`, `T[]`). Placeholders: `$manager`, `$curator`,
`$backgroundRouter`, `$strategyRouter`, `$routers`.

**`NotAllowed()` or other reverts on liquidity adds** → the hook's allowlist doesn't include Janus' routers. Pass
`$routers` (type `address[]`) to its constructor.

## Benchmark

- **`no FixedFeeHook baseline for strategy <S>`** → add a FixedFeeHook run with the same `strategy` (copy it from the
  pool's committed config so its fee matches the pool).
- **`run calibration first: swaps.jsonl missing`** (in forge output) → `npm run janus -- calibrate --tape <tape>`.
- **`run <id>: raw file hash … != forge-recorded …`** → two processes wrote the same `reports/raw/<tape>/<id>.jsonl`
  (e.g. two benchmarks at once, or two configs reusing a run id with different settings). Run benchmarks one at a
  time, and use unique run ids.
- **`run <id>: N arbitrage blocks break the accounting identity (ADR-019)`** → a real accounting inconsistency,
  usually a hook that moves tokens or returns deltas. Stop and report. Don't present results.
- **`tearsheet invalid: …` (exit 5)** → config field types are wrong (numbers must be decimal strings, `refPriceCsv`
  must be `null`).
- **Canonical hash differs from the README's** → expected after *any* change to `src cli test examples schemas`, the
  config, `foundry.toml`, `remappings.txt`, `package*.json`, the tape or the submodule pins, committed or not
  (ADR-022). Run `git status --short` to see which. Also check Foundry is 1.9.0 and submodules are at their pins
  (`git submodule status`).
- **`tearsheet.json` shows as modified after a re-run** → only its informational `gitCommit` changed. Normal.

## Calibration FAIL (exit 4)

The CLI prints `passed`, `modeHistogram`, `checkpointsCompared`, `checkpointMismatches`, `rawHash`, plus the last
3,000 chars of forge output. Details: `reports/calibration/<tape>/calibration.json` (`failReasons`) and `fails.jsonl`.

| `failReasons` key | Meaning (`docs/CALIBRATION_SPEC.md`, `src/TapeReplay.sol:946`) |
|---|---|
| `NO_MATCH` | no trial (EXACT_IN, EXACT_OUT, LIMIT, ZERO_MOVE) reproduced every field. Usually missing/extra events in the tape, or wrong pre-swap state |
| `FEE_STATE` | the swap's recorded fee differs from what the replayed fee state implies (e.g. a protocol-fee change missing from the tape) |
| `NO_MOVE_ZERO` | both amounts zero and the price didn't move |
| `COMMIT` | the committed call's Swap log differs from the winning trial |
| `BOUNDARY` | swap ended at MIN/MAX price; cannot be reproduced (documented limitation) |

Checkpoint mismatches name the field (slot0, liquidity, fee growth, tick, bitmap, position). **In every case: stop,
report the evidence, and don't benchmark.** Useful checks: `npm run janus -- tape verify --tape <dir>` (offline), and
`--rpc` to re-check block hashes. If the tape was built from a different RPC or interrupted, rebuilding it is the
user's decision.

## RPC problems (only for probe / validate / discover / tape build / checkpoints / `tape verify --rpc`)

Check the variable is set without printing it: `grep -c '^RPC_UNICHAIN=.\+' .env` (or `RPC_BASE`).

- **`RPC_UNICHAIN is not set (put it in .env; see .env.example)`** (exit 1) → the user must add it to `.env`
  themselves. Never ask them to paste the URL in chat.
- **`RPC chainId X != --chain …`** → the URL is for another network. Use `--chain base` for Base, or fix `.env`.
- **Range errors** (`block range greater than 1000 max`, "query returned more than …", "range too large") → handled
  automatically. The fetcher halves the window (`logs.halve` lines) and remembers the largest size that worked.
  Not an error unless it reaches window 1. `rpc probe` reports `largestPoolFilteredGetLogsRange`. Below ~1,000 a tape
  build becomes very slow; suggest a better provider.
- **Rate limits** (`429`, "request limit reached", "too many requests") → retried with exponential backoff
  (`logs.retry` lines, up to 6 retries per window), then `eth_getLogs failed at A-B: …` (exit 2). Re-run with
  `--concurrency 1` for `tape build`. Tape builds are resumable via `.cache/`, so re-running continues where it stopped.
- **Archive errors** (`missing trie node`, `header not found`, "historical state … not available") →
  `RPC lacks archive state at <block>` (exit 3). The provider is not an archive node for that block. Use an archive RPC.
- **`STOP: the provider refused an archive request (personal token required)`** (exit 3) → the provider serves
  archive data only for recent blocks (Base PublicNode: ~60 days). The pool is too old for this endpoint.
- **History span** → `pool validate` check `history span <= 5200000 blocks (ADR-008)` (Base: 2,592,000) fails, and
  `swapCount: "not counted"`. The pool is older than the span limit (Unichain ~60 days; Base 2,592,000 blocks, ≈6 days
  at the observed 0.2 s block time, ADR-029), so Janus won't build it. Pick a younger pool
  (`npm run janus -- pool discover`).
- **`pool validation did not pass; run \`pool validate\` first`** (tape build) → run validate. It must show `pass: true`.
- **`StateView has no code at <block>; the extsload fallback is not implemented`** (checkpoints) → the pool predates
  StateView on that chain. Unsupported.
- **Validation checks failing**: `hooks == 0` (the pool already has a hook, so Janus only rebuilds hookless pools),
  `static fee` (dynamic-fee pools are unsupported), `currency0 non-zero (ERC20/ERC20)` (native-ETH pools are
  unsupported). All are "unsupported pool": stop.

## Environment

- `forge: command not found` / wrong version → `foundryup --install v1.9.0`. Other versions may build, but hashes
  are only reproducible with 1.9.0.
- `Cannot find module 'tsx'` → `npm ci` (Node ≥ 22.12).
- Missing `lib/...` sources → `git submodule update --init --depth 1 lib/forge-std lib/v4-core` and
  `git -C lib/v4-core submodule update --init --depth 1 lib/solmate`.
