import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_POOLS, loadPool, type PoolData, type PoolSpec } from "./data.js";
import { renderPage } from "./page.js";

export interface SitePage {
  file: string;
  bytes: number;
  pool: string;
}

/**
 * `npm run janus -- site` (ADR-028): one static, self-contained HTML page per pool, built only from committed
 * JSON. Deterministic: no clocks, no randomness, no locale APIs, fixed iteration order.
 */
export function renderSite(specs: PoolSpec[] = DEFAULT_POOLS): { pools: PoolData[]; pages: { file: string; html: string }[] } {
  const pools = specs.map((s, i) => loadPool(s, i));
  const pages = pools.map((p) => ({ file: p.file, html: renderPage(p, pools) }));
  return { pools, pages };
}

export function buildSite(outDir = "site", specs: PoolSpec[] = DEFAULT_POOLS): SitePage[] {
  const { pools, pages } = renderSite(specs);
  mkdirSync(outDir, { recursive: true });
  return pages.map((pg, i) => {
    writeFileSync(join(outDir, pg.file), pg.html);
    return { file: join(outDir, pg.file), bytes: Buffer.byteLength(pg.html), pool: pools[i]?.poolId ?? "" };
  });
}
