import { errorMessage, log } from "./log.js";
import type { Rpc } from "./rpc.js";

/** Depth used when the RPC cannot serve the `finalized` tag (ADR-006): 12 h of 1-second Unichain blocks (ADR-024: per chain via finalityFallbackDepth). */
export const FINALITY_FALLBACK_DEPTH = 43_200n;

export interface Finalized {
  block: bigint;
  source: "finalized" | `latest-${string}`;
}

/** The `finalized` block, or `latest - FINALITY_FALLBACK_DEPTH` if the tag is unsupported (ADR-006). */
export async function finalizedBlock(rpc: Rpc, depth: bigint = FINALITY_FALLBACK_DEPTH): Promise<Finalized> {
  try {
    return { block: await rpc.blockNumber("finalized"), source: "finalized" };
  } catch (e) {
    const latest = await rpc.blockNumber("latest");
    const block = latest - depth;
    log("finality.fallback", { reason: errorMessage(e).slice(0, 160), latest, block });
    return { block, source: `latest-${depth}` };
  }
}
