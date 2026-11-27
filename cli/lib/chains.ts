import { base, unichain, type Chain } from "viem/chains";
import type { Hex } from "./rpc.js";

/**
 * ADR-024: per-chain configuration. Every RPC-using command takes `--chain <name>` (default unichain).
 * Addresses come from docs/VERIFICATION_LEDGER.md (Finding 18) and are re-checked on-chain by `rpc probe`
 * (code present at PoolManager and StateView, StateView.poolManager() == PoolManager, chainId).
 */
export interface ChainCfg {
  name: "unichain" | "base";
  chainId: number;
  poolManager: Hex;
  stateView: Hex;
  multicall3: Hex;
  /** seconds per block (viem chains: unichain 1000 ms, base 2000 ms) */
  blockTimeSec: number;
  /** env var holding the archive RPC URL; a secret, never printed */
  rpcEnv: string;
  /** timestamp = blockNumber + offset, or null when no formula is known (the cross-check is skipped) */
  timestampOffset: bigint | null;
  viemChain: Chain;
  /** first eth_getLogs range tried by the adaptive fetcher (provider maximum); undefined = the full range */
  maxLogRange?: bigint;
  /** the endpoint serves archive state only inside the ADR-008 window: guard every call (cli/lib/window.ts) */
  archiveWindowOnly: boolean;
}

export const CHAINS: Record<ChainCfg["name"], ChainCfg> = {
  unichain: {
    name: "unichain",
    chainId: 130,
    poolManager: "0x1f98400000000000000000000000000000000004",
    stateView: "0x86e8631a016f9068c3f085faf484ee3f5fdee8f2",
    multicall3: "0xca11bde05977b3631167028862be2a173976ca11", // viem chains/unichain: blockCreated 0
    blockTimeSec: 1,
    rpcEnv: "RPC_UNICHAIN",
    // measured 2026-11-27 at blocks 1, 16,000,000, 40,000,000, 65,029,916 (ADR-008 note)
    timestampOffset: 1_730_748_359n,
    viemChain: unichain,
    archiveWindowOnly: false,
  },
  base: {
    name: "base",
    chainId: 8453,
    poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
    stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
    multicall3: "0xca11bde05977b3631167028862be2a173976ca11", // viem chains/base: blockCreated 5022
    blockTimeSec: 2,
    rpcEnv: "RPC_BASE",
    timestampOffset: null, // Base launched with 2-second blocks; no verified linear formula — cross-check skipped
    viemChain: base,
    maxLogRange: 50_000n, // PublicNode's stated eth_getLogs maximum; the fetcher halves on refusal
    archiveWindowOnly: true, // PublicNode: "Archive requests require a personal token" outside ~60 days
  },
};

export const CHAIN_NAMES = Object.keys(CHAINS) as ChainCfg["name"][];

export function chainByName(name: string): ChainCfg {
  const c = (CHAINS as Record<string, ChainCfg | undefined>)[name];
  if (!c) throw new Error(`unknown chain ${name} (known: ${CHAIN_NAMES.join(", ")})`);
  return c;
}

export function chainById(id: number): ChainCfg {
  const c = Object.values(CHAINS).find((x) => x.chainId === id);
  if (!c) throw new Error(`unsupported chain ${id}`);
  return c;
}

/** Blocks in `days` days at the chain's block time (ADR-008 span, discovery window). */
export function blocksPerDays(c: ChainCfg, days: number): bigint {
  return (BigInt(days) * 86_400n) / BigInt(c.blockTimeSec);
}

/** Finality fallback depth (ADR-006): 12 hours of blocks. */
export function finalityFallbackDepth(c: ChainCfg): bigint {
  return 43_200n / BigInt(c.blockTimeSec);
}

/** ADR-008 history-span limit: Unichain keeps its committed 5,200,000; other chains get 60 days of blocks. */
export function maxHistorySpan(c: ChainCfg): bigint {
  return c.name === "unichain" ? 5_200_000n : blocksPerDays(c, 60);
}

/** Every chain's RPC env var: removed from forge child processes (they never need RPC). */
export const RPC_ENV_VARS = Object.values(CHAINS).map((c) => c.rpcEnv);
