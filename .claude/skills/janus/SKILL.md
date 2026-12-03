---
name: janus
description: Use this skill whenever the user wants to test, benchmark or compare a Uniswap v4 hook or LP strategy against real historical pool data, rebuild or calibrate a pool from on-chain history, add their own hook to Janus, or understand a Janus report (labels like EXACT, ESTIMATED, REANCHORING, Δ hedged LP PnL, LVR proxy, tearsheet hashes) — even if they don't say "Janus". Also use it when someone asks whether a hook would work with Janus, or how Janus proves its replay is exact.
---

# Janus: benchmark Uniswap v4 hooks on real pool history

Janus rebuilds a real, hookless Uniswap v4 pool from its on-chain events on a fresh local PoolManager, proves the
rebuild is exact (every swap, every checkpoint, no tolerances), then replays the same event tape against a
dynamic-fee **twin** pool carrying a hook and an LP strategy. It is a Foundry library plus a TypeScript CLI. It never
sends transactions and needs no private keys.

You drive the CLI for the user. Every command runs from the repo root as `npm run janus -- <command>`. The CLI writes
JSON-line logs to stderr and its result to stdout.

## Hard rules (never break these)

1. **No transactions, no keys.** Never send a transaction, never ask for or accept a private key or seed phrase, and
   never deploy anything. Janus is read-only: RPC is used only for `eth_call`, `eth_getLogs` and block reads.
2. **Never print, echo, log or commit an RPC URL.** It lives only in the uncommitted `.env`
   (`RPC_UNICHAIN=`, `RPC_BASE=`). Don't `cat .env`. To check that a variable is set, run
   `grep -c '^RPC_UNICHAIN=.\+' .env` (it prints a count, not the URL). Never put a URL in a command line.
3. **Never claim a result you didn't run.** Run the command, show its output (or the relevant lines), then
   interpret it. If a command can't run here (no Foundry, no RPC), say so. Don't guess what it would print.
4. **Never present ESTIMATED or REANCHORING numbers as exact.** Quote every number with its label and unit. The
   headline Δ hedged LP PnL is `REANCHORING`, a proxy valued at the pool's own historical price.
5. **Calibration gates everything.** If `calibrate` exits non-zero, reports any `FAIL` (`modeHistogram.FAIL` ≠ "0")
   or any `checkpointMismatches` ≠ "0", **stop and report**. Never benchmark on an unverified pool.
6. **Never edit engine code to make a user's hook work.** That means `src/`, `test/`, `cli/`, `schemas/`,
   `foundry.toml`, `remappings.txt`, `package.json` and `lib/`. If a change there seems needed, explain why and ask.
   Engine changes need an ADR (`docs/DECISIONS.md`) and change the canonical hashes.
7. **Never assume pool metadata** (tokens, decimals, fee, tick spacing). Use only what `pool validate` output and
   the tape's `meta.json` show.
8. Only two chains are supported: `--chain unichain` (default) and `--chain base`. Anything else needs engine
   changes, so stop and say so.

## Prerequisites (check once per session, before the first forge or janus command)

```bash
forge --version          # Foundry 1.9.0 expected (foundryup --install v1.9.0)
node --version           # >= 22.12
ls lib/v4-core/src/PoolManager.sol lib/forge-std/src/Test.sol lib/v4-core/lib/solmate/src >/dev/null && echo submodules-ok
ls node_modules/.bin/tsx >/dev/null && echo npm-ok
```

If submodules are missing, run:
`git submodule update --init --depth 1 lib/forge-std lib/v4-core && git -C lib/v4-core submodule update --init --depth 1 lib/solmate`.
If `node_modules` is missing, run `npm ci`. Run `forge build --no-lint` once (about 20 s) if `out/` is missing or
Solidity changed. Plain `forge build` also prints about 2,300 lines of forge-lint style warnings for Janus' own code;
the compiled output is identical, so use `--no-lint` and keep compile errors readable.

## Workflow 1: Quick tour (no RPC needed)

Use this for "show me Janus", "how does it prove the rebuild is exact", or first-time users. Everything below is
offline and uses the committed tapes.

1. **Verify the tape** (hash, ordering, counts, chunk bytes):
   `npm run janus -- tape verify --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0`
2. **Calibrate** (hookless replay with the swap classifier, run twice; about 15–60 s):
   `npm run janus -- calibrate --tape tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0`
   Show `passed`, `swaps`, `modeHistogram`, `checkpointsCompared`, `checkpointMismatches`, `rawHash`. Expected:
   7,478 swaps, EXACT_IN 6,673, EXACT_OUT 805, FAIL 0, 15 checkpoints, 0 mismatches, rawHash `0x2191f069…a311`.
3. **Explain the proof in plain language** (adapt; keep it short):
   - The tape is every event the real pool emitted (Initialize, ModifyLiquidity, Swap, …), with every block hash checked.
   - Janus replays them one by one, in (block, tx index, log index) order, on a brand-new PoolManager with mock tokens
     at the real token addresses.
   - Each swap is only recorded on-chain as its *result*. The classifier tries "exact input", then "exact output",
     then "price limit", and a swap passes only if the local result matches the on-chain Swap event in **every**
     field: amounts, price, liquidity, tick, fee. No tolerances. Any mismatch is a FAIL and halts the run.
   - Every 500 events the full pool state (slot0, liquidity, fee growth, tick records, bitmap words, positions) is
     compared with an on-chain StateView snapshot. All must match exactly.
   - Two runs give the same raw hash, so the replay is deterministic.
4. **Benchmark** (5 forge runs, about 25 s; prints the canonical tearsheet hash):
   `npm run janus -- benchmark --config janus.config.json`
   Expected hash: `0x4e3e97e87cb27ee34cc742f3579684598e072dd7eb1ac8cf1a6c033f449a59e0`, but only while no code or
   config has changed. Any edit to `src/ cli/ test/ examples/ schemas/`, `janus.config.json` and similar, committed or
   not, changes it by design (ADR-022). Docs-only edits don't.
5. **Render** `npm run janus -- report` → `reports/index.html`, and `npm run janus -- site` → `site/index.html`
   (both pools) and `site/base-weth-vior.html`. Give the user the paths. Both work straight from disk (`file://`).
   Offer to open one with `xdg-open` (Linux) or `open` (macOS) if they want.
6. Optional pool 2 (Base, protocol-fee stress test): the same steps with
   `tapes/0xa06fe0abc6419e4059e56db2c78ce38ebe941af0932e52213a2a95d1bbad52ea`, `--config janus.base.config.json`
   (hash `0x4ebe2ece…7cbf`), and
   `npm run janus -- report --input reports/pool2/results.json --output reports/pool2/index.html`.

Note: `benchmark` rewrites `reports/tearsheet.json` (its informational `gitCommit` field) even when nothing else changes.
If the user only wanted a demo, mention that `git checkout -- reports site` restores the committed files.

## Workflow 2: Benchmark the user's own hook (main workflow)

### Step A: Compatibility check FIRST

Read the hook's source before anything else. It is **unsupported** if any of these is true. If so, say so plainly,
name the line(s) that cause it, explain why, and **stop**. Don't run anything and don't offer engine edits as a workaround.

- It needs `hookData`. Janus always passes empty hookData, so anything that decodes it fails (signed permits,
  allowlist proofs, per-swap parameters).
- It returns deltas: any `*ReturnDelta` permission (bits `0x0008`, `0x0004`, `0x0002`, `0x0001`), a non-zero
  `BeforeSwapDelta`, or a non-zero `int128`/`BalanceDelta` hook delta.
- It checks signatures (`ecrecover`, ECDSA, EIP-712, `SignatureChecker`, permits) or uses `tx.origin`.
- It calls external oracles, keepers, lending or other protocols, or needs an off-chain actor to call it during the
  replay. Nobody calls the hook except the PoolManager, plus `setBand` at the benchmark start if configured.
- It holds or moves tokens itself (`take`/`settle`/`sync`/`mint`/`burn` on the manager, async or custom accounting).
- It is a proxy or needs initialising after deployment (`delegatecall`, `initialize()`, UUPS/transparent proxy).

Also check these. They are often fixable *in the user's hook* (with their consent), never in Janus:

- **Fee override.** The twin key is dynamic-fee (`0x800000`) and its stored LP fee is 0. `beforeSwap` must return
  `fee | 0x400000` (`LPFeeLibrary.OVERRIDE_FEE_FLAG`). Without it the pool charges **0** (ADR-010).
- **Imports.** Only `v4-core/`, `solmate/` and `forge-std/` are remapped (`remappings.txt`). Hooks that extend
  v4-periphery's `BaseHook` or import OpenZeppelin won't compile. Adding dependencies or remappings is an engine change
  (ADR-023): explain this and ask. Porting the hook to implement the `IHooks` functions directly, like
  `examples/hooks/StepFeeHook.sol`, is an option only if the user approves. Keep the logic identical and tell them
  the benchmark then tests the port.
- **Compiler.** `solc_version = "0.8.26"`. The pragma must accept 0.8.26.
- **Constructor args.** Allowed types are `address`, `bool`, `uintN`/`intN`, `bytesN` and arrays `T[]` of these.
  `string` and dynamic `bytes` are rejected (`unsupported constructor arg type`).
- **Liquidity allowlists.** If `beforeAddLiquidity` restricts senders, the constructor must accept the router list
  (`$routers`) so historical LPs and the strategy can add liquidity.
- **Untested but allowed:** beforeInitialize/afterInitialize, remove-liquidity and donate callbacks. Warn the user
  that Janus has no test covering them, ask before proceeding, and repeat the caveat with the results.

Full matrix with examples: read [references/compatibility.md](references/compatibility.md) whenever a hook isn't
obviously a plain beforeSwap/afterSwap fee hook, or the user asks "can Janus test X?".

### Step B: Determine the permission flags from the code

The `flags` value must equal **exactly** the permission bits the hook implements and validates. The hook is
deployed with `deployCodeTo` at `flags ^ ((0x4444 + n) << 144)` (`src/TapeReplay.sol:754-756`). Read them from
`Hooks.validateHookPermissions(...)` in the constructor, or `getHookPermissions()`. If neither exists, use the hook
functions it implements. Bits (`lib/v4-core/src/libraries/Hooks.sol:28-46`):

| Permission | Bit | | Permission | Bit |
|---|---|---|---|---|
| beforeInitialize | `0x2000` | | beforeSwap | `0x0080` |
| afterInitialize | `0x1000` | | afterSwap | `0x0040` |
| beforeAddLiquidity | `0x0800` | | beforeDonate | `0x0020` |
| afterAddLiquidity | `0x0400` | | afterDonate | `0x0010` |
| beforeRemoveLiquidity | `0x0200` | | *ReturnDelta bits `0x0008`–`0x0001`* | unsupported |
| afterRemoveLiquidity | `0x0100` | | | |

OR the bits together and write the result as 4-digit hex. For example, StepFeeHook = `0x0080` and
FixedFeeHook/CuratedRangeHook = `0x0800|0x0080|0x0040` = `0x08C0`. Show the user the arithmetic.

### Step C: Place the hook and write the config

1. Copy the hook into `examples/hooks/<Name>.sol` (compiled with the project via `script = "examples"`). Run
   `forge build --no-lint` (about 20 s: adding a file recompiles the examples) and fix only compile errors in
   **their** file.
2. Prefer a **separate config** so the committed evidence (`reports/results.json`, `reports/tearsheet.json`) stays
   untouched. Create `janus.<name>.config.json` in the repo root with the same top-level fields as
   `janus.config.json`, an `outputs` block, the baseline run and the user's run:

```json
{
  "tape": "tapes/0x91891dfdad067e0b5e35d0ed2e8d965568c46e484619bda77ce6342a74dfb0e0",
  "benchFrom": "0", "withdrawalBlock": "64238616", "anchored": true,
  "budgetBps": "1000", "gasPriceWei": "1000000", "refPriceCsv": null,
  "outputs": { "results": "reports/<name>/results.json", "tearsheet": "reports/<name>/tearsheet.json" },
  "runs": [
    { "id": "fixed-static",
      "hook": { "name": "FixedFeeHook", "artifact": "FixedFeeHook.sol:FixedFeeHook", "flags": "0x08C0",
        "constructorArgs": { "types": ["address", "uint24", "address[]"], "values": ["$manager", "2500", "$routers"] } },
      "strategy": "StaticRange", "strategyArgs": { "width": "250" } },
    { "id": "<name>-static",
      "hook": { "name": "<Name>", "artifact": "<Name>.sol:<Name>", "flags": "0x0080",
        "constructorArgs": { "types": ["address", "..."], "values": ["$manager", "..."] } },
      "strategy": "StaticRange", "strategyArgs": { "width": "250" } }
  ]
}
```

   Copy the baseline run byte for byte from the config of the pool you are testing on, since its fee must be that
   pool's fee. Use a run `id` that doesn't already exist (raw exports go to `reports/raw/<tape>/<id>.jsonl`). The
   alternative documented in the README is adding the run to `janus.config.json` itself. That overwrites the committed
   results and changes the committed canonical hash. Do it only if the user asks.
   Placeholders: `$manager`, `$curator`, `$backgroundRouter`, `$strategyRouter`, `$routers`. Field-by-field schema and
   the StepFeeHook example: read [references/config.md](references/config.md) before writing any config.
3. Every non-baseline hook is compared with the FixedFeeHook run **with the same strategy**. Keep one per strategy.

### Step D: Run, render, explain

```bash
npm run janus -- benchmark --config janus.<name>.config.json
npm run janus -- report --input reports/<name>/results.json --output reports/<name>/index.html
```

`benchmark` needs pool calibration output (`reports/calibration/<tape>/swaps.jsonl`, committed for both pools). If it
reports `run calibration first`, run Workflow 1 step 2. Show the printed `canonicalTearsheetHash`, then read the
headline from `results.json` (`headlines[]`, where `candidate` is your run id):

- Report `deltaHedgedLpPnl` for every segment (`full`, plus `preWithdrawal`/`postWithdrawal` on pool 1), in token
  units. Values are wei-scale decimal strings with 18 decimals for both pool-1 tokens; check `unit` and the tape's
  `meta.json` for decimals. Decompose it into `dFees` − `dLvrProxy`, and give `dGas` (EXACT, local-EVM gas).
- Say the labels out loud: **REANCHORING** (valued at the pool's own historical price; LVR is a proxy),
  **counterfactual**, **orderFlowFixed**, **anchored**.
- State the main limitations: orderFlowFixed overstates fee-raising hooks; on pool 1 almost all of the difference
  comes after the ~91% liquidity withdrawal at block 64,238,616; one tape, one regime; no CEX reference price.
- Check `arbAccountingIdentity.violations` is "0" for the user's run. The benchmark itself fails if not.

Reference result for the bundled example (`step-static` in `janus.config.json`): Δ hedged LP PnL **+0.974 UNI**
vs fixed-static (pre −0.492 / post +1.466), REANCHORING.

### Clean up after a test

The separate-config flow changes no tracked file: it only adds untracked files, and re-running `fixed-static`
rewrites its raw export byte for byte. But while the hook file is in `examples/hooks/`, the committed configs give a
**different** canonical hash (the code binding includes `examples/`, ADR-022). When the user is done, offer to remove
what the test added (show the list and ask first; `<tape>` is the config's tape directory name):

```bash
git status --short                      # expect only ?? lines for the files below
rm examples/hooks/<Name>.sol janus.<name>.config.json
rm -r reports/<name>
rm reports/raw/<tape>/<name>-*.jsonl reports/raw/<tape>/<name>-*.run.json
git checkout -- reports site            # only if a tracked file shows as modified (e.g. tearsheet gitCommit)
git status --short                      # must print nothing
```

Checked on 2026-12-01 with a copy of StepFeeHook: with the file present, `benchmark --config janus.config.json`
printed `0x63e1181b…97dc`; after this cleanup it printed the committed hash again.

## Workflow 3: A new pool (needs an archive RPC in `.env`)

Requirements: archive `eth_call` (state at old blocks) and pool-filtered `eth_getLogs`. Janus was run with 1,000-block
log windows (Unichain) and 50,000 (Base). It adapts to smaller limits, but tape builds then get much slower and
rate-limited. History-span rule (ADR-008/024): the pool's Initialize must be within **5,200,000 blocks** (Unichain,
~60 days) or **2,592,000 blocks** (Base) of the finalized block. Older pools are rejected. Ask the user to put the URL
in `.env` themselves (`cp .env.example .env`, then edit). Never ask them to paste it in chat.

Run in order, add `--chain base` for Base, and stop at the first failure:

1. `npm run janus -- rpc probe [--pool <poolId>]`. Needs `chainIdOk: true`, a non-null
   `largestPoolFilteredGetLogsRange`, and archive ok. Exit 3 = RPC lacks a needed capability.
2. `npm run janus -- pool validate --pool <poolId>` → `reports/validation/<poolId>.json`. Needs `pass: true`.
   Show each failing `checks[]` entry. Rules: hooks == 0, static fee, ERC20/ERC20 (no native ETH), PoolId recomputes,
   span limit. `meetsSelectionRule` also wants 2,000–30,000 swaps. If false, warn that this tape size is outside
   what Janus was tested with, and ask.
3. `npm run janus -- tape build --pool <poolId>` → `tapes/<poolId>/`. Resumable via `.cache/`. Can take many minutes;
   run it in the background.
4. `npm run janus -- tape verify --tape tapes/<poolId> --rpc`
5. `npm run janus -- checkpoints build --tape tapes/<poolId>` (default every 500 events)
6. `npm run janus -- calibrate --tape tapes/<poolId>`. **Must be exit 0, FAIL 0, `checkpointMismatches` "0".**
   Otherwise stop, show `modeHistogram`, `failReasons` and the first entries of
   `reports/calibration/<tape>/fails.jsonl`, and report. Don't continue.
7. `npm run janus -- params --tape tapes/<poolId> --emit-config janus.<label>.config.json --results reports/<label>/results.json --tearsheet reports/<label>/tearsheet.json`
   derives CuratedRangeHook/BandRebalance parameters from pre-benchmark swaps (ADR-027) and writes a 2×2 config
   with the right baseline fee.
8. `npm run janus -- benchmark --config janus.<label>.config.json`, then
   `npm run janus -- report --input reports/<label>/results.json --output reports/<label>/index.html`.

Commands, exit codes and RPC errors: read [references/troubleshooting.md](references/troubleshooting.md) when any
command exits non-zero.

## Workflow 4: Reading a report

When the user asks what a number or label means, answer from
[references/report-glossary.md](references/report-glossary.md). It has every label (EXACT / ESTIMATED /
REANCHORING / RATIO, counterfactual, orderFlowFixed, anchored), every metric, how to read Δ hedged LP PnL and the
limitations. Quote the user's actual numbers from `results.json` rather than the README's if they ran their own.
Short version:

- **EXACT**: counted or measured in the local EVM. **ESTIMATED**: modelled, depends on a stated assumption.
  **REANCHORING**: valued against the pool's own historical price, not a market price (LVR is a proxy).
  **RATIO**: website-only presentation ratio (÷ the strategy's initial capital), not a metric or return.
- **Δ hedged LP PnL** = (hook's fees − LVR proxy) − (baseline's fees − LVR proxy). Positive means the hook left
  the LP better off *on this tape, under these assumptions*. It is not a forecast.

## Exit codes

0 ok · 1 usage error · 2 validation failed / other error · 3 RPC lacks a needed capability · 4 calibration FAIL ·
5 tearsheet schema invalid.

## Further reading in the repo

`README.md` (evidence, limitations, compatibility) · `docs/DEVELOPER_GUIDE.md` (every command and flag) ·
`docs/DECISIONS.md` (ADRs) · `docs/CALIBRATION_SPEC.md` · `docs/METRICS_SPEC.md` · `examples/hooks/StepFeeHook.sol`.
