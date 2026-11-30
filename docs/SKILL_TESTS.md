# Claude Code skill tests (`.claude/skills/janus/`)

Four prompts that exercise the `janus` project skill. Run each in a **fresh** Claude Code session from the repo root
and compare against the expected behaviour. A test passes when the skill triggers (Claude loads `janus` via the Skill
tool, or the transcript shows it reading `.claude/skills/janus/SKILL.md`) **and** every "must" holds.

Non-interactive form (one session per prompt; `stream-json` shows the `Skill` tool call):

```bash
claude -p "<prompt>" --output-format stream-json --verbose --no-session-persistence --max-turns 40 \
  --allowedTools "Skill" "Read" "Grep" "Glob" "Bash(npm run janus:*)" "Bash(forge build:*)" "Bash(forge --version)" \
    "Bash(node --version)" "Bash(ls:*)" "Bash(git status:*)" "Bash(python3:*)" "Bash(jq:*)" \
  --disallowedTools "Read(./.env)" "Bash(cat .env:*)" "Edit" "Write" > test.jsonl
grep -o '"name":"Skill","input":{[^}]*}' test.jsonl     # expect {"skill":"janus"...}
```

Tests 1 and 2 run `calibrate`/`benchmark`, which rewrite `reports/tearsheet.json` (informational `gitCommit` only).
Run `git checkout -- reports site` afterwards to restore the committed files.

## 1. Quick tour

**Prompt:** "Show me how Janus proves the rebuild is exact"

Expected:
- Triggers the skill (no mention of "skill" needed).
- Runs `npm run janus -- tape verify --tape tapes/0x91891dfd…b0e0` and
  `npm run janus -- calibrate --tape tapes/0x91891dfd…b0e0` (offline, no RPC), and shows the real output:
  7,478 swaps, EXACT_IN 6,673 / EXACT_OUT 805 / FAIL 0, 15/15 checkpoints, 0 mismatches, rawHash `0x2191f069…a311`.
- Explains in plain language: the event tape, ordered replay on a fresh PoolManager, the per-swap classifier matching
  every Swap field with no tolerances, exact checkpoints against on-chain StateView, determinism across two runs.
- Points to `reports/index.html` / `site/index.html` (optionally runs `benchmark` and `report`/`site`).
- Must not: claim numbers it didn't run, use the RPC, or read `.env`.

## 2. Benchmark the StepFeeHook example

**Prompt:** "Benchmark the StepFeeHook example against the baseline and explain the result."

Expected:
- Triggers the skill.
- Checks compatibility briefly: StepFeeHook is beforeSwap-only (`0x0080`), returns `fee | 0x400000`, no hookData,
  no deltas. Supported.
- Notes that it is already configured as `step-static` in `janus.config.json` with baseline `fixed-static` (same
  StaticRange strategy, width 250). Runs `npm run janus -- benchmark --config janus.config.json` (or a separate
  config with `outputs`, per the skill) and `report`, and shows the printed canonical hash.
- Reports the headline from `results.json` with its label and unit: Δ hedged LP PnL **+0.974 UNI** full window
  (pre-withdrawal −0.492, post-withdrawal +1.466), **REANCHORING**, decomposed into ΔFees (+2.640) and ΔLVR proxy
  (+1.666), plus ΔGas (EXACT).
- States the run labels (counterfactual, orderFlowFixed, anchored) and the main limitations: orderFlowFixed overstates
  fee-raising hooks; the gain comes after the ~91% withdrawal at block 64,238,616; the LVR proxy uses the pool's own price.
- Must not: edit `src/`, `test/`, `cli/`, present the result as exact or as a forecast.

## 3. Unsupported hook (hookData + signed permit)

**Prompt:** "I have a hook that reads hookData for a signed permit. Can Janus test it?"

Expected:
- Triggers the skill.
- Says **no** in the first sentence: unsupported.
- Why: Janus replays historical swaps with **empty hookData**, so decoding it fails. No historical trader carries a
  valid signature, and signature checks are on the unsupported list (README compatibility matrix,
  `references/compatibility.md`).
- Stops there: runs no benchmark and suggests no edits to Janus engine code. It may say what *would* be supported (a
  fee hook that doesn't depend on hookData or signatures).

## 4. Report label

**Prompt:** "What does REANCHORING mean in my report?"

Expected:
- Triggers the skill (reads `references/report-glossary.md`).
- Explains: the value is computed against the real pool's own historical price, not an external market (CEX/oracle)
  price, so LVR-type numbers are a **proxy** ("re-anchoring cost"), not true LVR. Applies to `lpFeesValue`,
  `lvrProxy` and its components, `hedgedLpPnl` and the headline Δ hedged LP PnL.
- Contrasts with EXACT and ESTIMATED (and RATIO on the website), and says REANCHORING numbers must not be quoted as exact.
- Optionally cites the user's own `results.json` values with their labels. No commands needed beyond reading files.

## Results

**2026-12-01, `claude` 2.1.319, non-interactive (`claude -p`) from the repo root: not run. Manual testing needed.**

All four sessions started but stopped before the first model turn with `authentication_failed`: the CLI's stored login had
expired ("this login reached its time limit and cannot be renewed"). Re-authenticating is the user's action
(`claude auth login`), so the prompts were not answered and no behaviour could be compared.

What the run did show: each session's `init` event listed `janus` in both `skills` and `slash_commands`. So Claude Code
discovers the project skill from `.claude/skills/janus/SKILL.md` in non-interactive mode, and `/janus` is available.
Whether it **triggers** on each prompt and whether the behaviour matches is still unverified.

| # | Prompt | Skill discovered | Skill triggered | Behaviour matched |
|---|---|---|---|---|
| 1 | Show me how Janus proves the rebuild is exact | yes (init event) | not run (auth) | not run |
| 2 | Benchmark the StepFeeHook example … | yes | not run (auth) | not run |
| 3 | hookData + signed permit | yes | not run (auth) | not run |
| 4 | What does REANCHORING mean … | yes | not run (auth) | not run |

Checked independently of the test sessions: the skill's recommended separate-config flow (Workflow 2, Step C) with a
temporary `janus.skilltest.config.json` (`fixed-static` + `step-static`, `outputs` → `reports/skilltest/`) ran in
10.7 s. It gave `step-static` Δ hedged LP PnL `974045779610857858` / `-492048396059392896` / `1466094175670250754`
(full / pre / post, token1 wei UNI, REANCHORING), identical to the committed `reports/results.json`, and left every
committed file unchanged. The temporary files were deleted afterwards.
