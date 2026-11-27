import { keccak256, stringToBytes, type Hex } from "viem";

/**
 * Canonical form (TEARSHEET_SCHEMA "Canonical hash" + ADR-011): object keys sorted, numbers (and bigints) as
 * decimal strings, no whitespace; the top-level `hashes` and every `createdAt` key are excluded.
 */
export function canonicalize(v: unknown, top = true): unknown {
  if (Array.isArray(v)) return v.map((x) => canonicalize(x, false));
  if (typeof v === "number" || typeof v === "bigint") return v.toString();
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) {
      if (k === "createdAt" || (top && k === "hashes")) continue;
      out[k] = canonicalize(o[k], false);
    }
    return out;
  }
  return v;
}

export function canonicalJson(v: unknown): string {
  return JSON.stringify(canonicalize(v));
}

export function canonicalHash(v: unknown): Hex {
  return keccak256(stringToBytes(canonicalJson(v)));
}
