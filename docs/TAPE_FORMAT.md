**Two files per tape.**
- `tape.jsonl` is the canonical record. It is human-readable and is what gets hashed.
- `tape.bin.NNN` files hold the same events as `abi.encode(TapeEvent[])` chunks of 2,000 events. Solidity reads them with `vm.readFileBinary` and `abi.decode`.
- Don't parse JSON line by line with `vm.parseJson` for more than 10,000 events; it is unproven at that size.

**JSONL line format.** Keys always appear in a fixed order. Hex is lowercase and integers are decimal strings.
- Fields on every line: `k, bn, ts, ti, li, tx, bh, sender`.
- Initialize adds: `c0, c1, fee, tsp, hooks, sqrtP, tick`.
- ModifyLiquidity adds: `tl, tu, ld, salt`.
- Swap adds: `a0, a1, sqrtP, liq, tick, fee`.
- Donate adds: `d0, d1`.
- ProtocolFeeUpdated adds: `pf`.

```solidity
struct TapeEvent { uint8 kind; uint64 blockNumber; uint64 timestamp; uint32 txIndex; uint32 logIndex; address sender;
  int24 tickLower; int24 tickUpper; int256 liquidityDelta; bytes32 salt; int128 amount0; int128 amount1;
  uint160 sqrtPriceX96; uint128 liquidity; int24 tick; uint24 fee; uint256 donate0; uint256 donate1; uint24 protocolFee; }
// kind: 0 INIT, 1 MODIFY, 2 SWAP, 3 DONATE, 4 PFEE
```

**Integrity checks:**
- Sort by block number, transaction index, log index. Remove duplicates on (transaction hash, log index).
- Each log's `blockHash` must equal the hash returned by `getBlock(bn)`.
- `toBlock` must be at or before the `finalized` block.
- A ledger of fetched block ranges must show no gaps.
- `tapeHash = keccak256(utf8(lines.join("\n")))`.

**meta.json** contains: schema `janus.tape/0.1`, chainId, poolManager, poolId, poolKey, token details (address, decimals, symbol), from/to blocks and their hashes, event counts by type, tapeHash, the RPC's probed capabilities, toolVersion, v4CorePin and createdAt. `createdAt` is excluded from the hash.

**checkpoints.json** is a list of `{block, slot0, liquidity, fg0, fg1, ticks[], bitmap[], positions[]}`.

The tape must start at the pool's Initialize block. The benchmark window (`benchFrom`) is set separately in config. Transaction tracing is optional enrichment; replay never depends on it.
