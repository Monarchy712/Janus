```
[A] Tape Builder (TS/viem, read-only RPC) → tapes/<id>/{tape.jsonl, tape.bin.NNN, meta.json, checkpoints.json}
[B] Replay Engine (Foundry): fresh PoolManager; mock tokens at original addresses; Background + Strategy ReplayRouters; Ledger
    → calibration (hookless key) and twin runs (hook × strategy) → reports/raw/<run>.jsonl
[C] Hooks and Strategies: deployCodeTo at hook-flag addresses; IStrategy called once per tape block
[D] Metrics and Reports (TS bigint) → reports/results.json → reports/index.html
```

How data moves between systems:
- TypeScript to Foundry: `tape.bin` files, plus `JANUS_RUN_JSON` for each benchmark run.
- Foundry to TypeScript: raw JSONL records written with `vm.writeLine`.
