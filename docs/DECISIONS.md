# DECISIONS

Format (from docs/IMPLEMENTATION_PLAN.md): `## ADR-NNN Title — Date — Status — Context — Decision — Evidence (file@commit) — Consequences`

## ADR-000 Project renamed from HookTape to Janus
- **Date:** 2026-11-27
- **Status:** Accepted
- **Context:** The blueprint (docs/research/JANUS_BLUEPRINT.md) was written under the name "HookTape". The project is now called "Janus".
- **Decision:** Project renamed from HookTape to Janus; mapping as above. The mapping applied to every document split from the blueprint:
  - HookTape → Janus
  - hooktape → janus (CLI name, package name, repo name, config file name, remapping)
  - hooktape.tape/0.1 → janus.tape/0.1
  - hooktape.tearsheet/0.1 → janus.tearsheet/0.1
  - HOOKTAPE_TAPE_DIR → JANUS_TAPE_DIR
  - HOOKTAPE_RUN_JSON → JANUS_RUN_JSON
  - HookTapeTest → JanusTest
  - HT.BG.v1 → JANUS.BG.v1
  - HT.ST.v1 → JANUS.ST.v1

  "tape" is kept as a technical term (tape.jsonl, TapeReader, TapeReplay, "tape build").
- **Evidence (file@commit):** docs/research/JANUS_BLUEPRINT.md (unchanged, still uses the old name); not yet committed (repository HEAD is `84f665e first commit`; the split docs are untracked).
- **Consequences:** docs/research/ keeps the old name and is excluded from the rename check. The background and strategy salt namespaces (`bytes32("JANUS.BG.v1")`, `bytes32("JANUS.ST.v1")`) produce different `nsSalt` values from the blueprint's originals; nothing has been computed with the old values.
