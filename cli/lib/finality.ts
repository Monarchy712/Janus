import { errorMessage, log } from "./log.js";
import type { Rpc } from "./rpc.js";

/** Depth used when the RPC cannot serve the `finalized` tag (ADR-006): 12 h of 1-second Unichain blocks. */
export const FINALITY_FALLBACK_DEPTH = 43_200n;

export interface Finalized {
  block: bigint;
  source: "finalized" | `latest-${string}`;
}

/** The `finalized` block, or `latest - FINALITY_FALLBACK_DEPTH` if the tag is unsupported (ADR-006). */
export async function finalizedBlock(rpc: Rpc): Promise<Finalized> {
  try {
    return { block: await rpc.blockNumber("finalized"), source: "finalized" };
  } catch (e) {
    const latest = await rpc.blockNumber("latest");
    const block = latest - FINALITY_FALLBACK_DEPTH;
    log("finality.fallback", { reason: errorMessage(e).slice(0, 160), latest, block });
    return { block, source: `latest-${FINALITY_FALLBACK_DEPTH}` };
  }
}
