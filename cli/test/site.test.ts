import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSite, renderSite } from "../site/build.js";

/**
 * ADR-028 site tests. The resolver below re-reads the committed JSON on its own (it does not use cli/site/data.ts)
 * and checks every number the page marks with data-check against it, within the displayed rounding.
 */

const RESULTS = ["reports/results.json", "reports/pool2/results.json"];
const E18 = 10n ** 18n;
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const jsonl = (p: string): Record<string, string>[] =>
  readFileSync(p, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

interface Ctx {
  slug: string;
  res: any;
  ts: any;
  cal: any;
  meta: any;
  tape: Record<string, string>[];
  twin: Record<string, string> | undefined;
  cpTape: any[];
  raw: Record<string, Record<string, string>[]>;
  capital: Record<string, bigint>;
}

/** independent re-implementation of price × 1e18 from sqrtPriceX96 and of the capital valuation */
const p18 = (sqrtP: string) => (BigInt(sqrtP) * BigInt(sqrtP) * E18) / (1n << 192n);

function loadCtx(resultsPath: string): Ctx {
  const res = json(resultsPath);
  const tapeDir: string = res.config.tape;
  const name = tapeDir.split("/").pop() as string;
  const meta = json(join(tapeDir, "meta.json"));
  const chain = ({ "130": "unichain", "8453": "base" } as Record<string, string>)[meta.chainId];
  const slug = `${chain}-${meta.tokens[0].symbol}-${meta.tokens[1].symbol}`.toLowerCase();
  const raw: Ctx["raw"] = {};
  const capital: Ctx["capital"] = {};
  for (const r of res.runs) {
    raw[r.id] = jsonl(join("reports/raw", name, `${r.id}.jsonl`)).slice(1);
    const entry = raw[r.id]?.[0] as Record<string, string>;
    capital[r.id] = (BigInt(r.bindings.budget0) * p18(entry["histSqrtP"] as string)) / E18 + BigInt(r.bindings.budget1);
  }
  return {
    slug,
    res,
    ts: json(res.config.outputs?.tearsheet ?? "reports/tearsheet.json"),
    cal: json(join("reports/calibration", name, "calibration.json")),
    meta,
    tape: jsonl(join(tapeDir, "tape.jsonl")),
    twin: jsonl(join("reports/calibration", name, "twin-fails.jsonl")).find((l) => l["type"] === "SUMMARY"),
    cpTape: json(join(tapeDir, "checkpoints.json")),
    raw,
    capital,
  };
}

type Expect = { kind: "int"; v: bigint } | { kind: "token"; v: bigint } | { kind: "pct"; num: bigint; den: bigint } | { kind: "bps"; v: bigint } | { kind: "hash"; v: string };

function resolve(key: string, ctxs: Ctx[]): Expect {
  const [kind, slug, ...rest] = key.split(".");
  const c = ctxs.find((x) => x.slug === slug);
  if (!c) throw new Error(`unknown pool in ${key}`);
  const run = (id: string) => c.res.runs.find((r: any) => r.id === id);
  const head = (cand: string, seg: string) => c.res.headlines.find((h: any) => h.candidate === cand && h.segment === seg);
  const capOfBaseline = (cand: string) => c.capital[head(cand, "full").baseline] as bigint;
  const int = (v: unknown): Expect => ({ kind: "int", v: BigInt(v as string) });
  const tok = (v: unknown): Expect => ({ kind: "token", v: BigInt(v as string) });
  const pct = (num: bigint, den: bigint): Expect => ({ kind: "pct", num, den });
  const r0 = rest[0] as string;
  const r1 = rest[1] as string;
  const r2 = rest[2] as string;
  const r3 = rest[3] as string;
  const modes = c.cal.modeHistogram;
  const w = c.res.config.withdrawalBlock;
  switch (kind) {
    case "cal":
      if (r0 === "exactSwaps") return int(["EXACT_IN", "EXACT_OUT", "LIMIT", "ZERO_MOVE"].reduce((s, m) => s + BigInt(modes[m]), 0n));
      if (r0 === "swaps" || r0 === "swaps2") return int(c.cal.swaps);
      if (r0 === "cpMatched" || r0 === "cpMatched2") return int(c.cal.checkpoints.filter((x: any) => x.match === true).length);
      if (r0 === "cpCompared") return int(c.cal.checkpointsCompared);
      if (r0 === "cpMismatches") return int(c.cal.checkpointMismatches);
      if (r0 === "runsCompared") return int(c.cal.runsCompared);
      if (r0 === "rawHash" || r0 === "rawHashShort") return { kind: "hash", v: c.cal.rawHash };
      if (r0 === "mode") return int(modes[r1]);
      break;
    case "ts":
      return { kind: "hash", v: c.ts.hashes.canonicalTearsheetHash };
    case "cap":
    case "cap2":
      return tok(c.capital[c.res.runs[0].id]);
    case "budget":
      return { kind: "bps", v: BigInt(c.res.config.budgetBps) };
    case "x":
    case "vd": {
      const v = BigInt(head(r0, "full").deltaHedgedLpPnl.value);
      return tok(kind === "vd" ? (v < 0n ? -v : v) : v);
    }
    case "xp":
    case "vdp":
      return pct(BigInt(head(r0, "full").deltaHedgedLpPnl.value), capOfBaseline(r0));
    case "vw":
    case "w":
      return int(w);
    case "vpre":
      return tok(head(r0, "preWithdrawal").deltaHedgedLpPnl.value);
    case "vpost":
      return tok(head(r0, "postWithdrawal").deltaHedgedLpPnl.value);
    case "wb":
    case "wa": {
      const recs = c.raw[c.res.runs[0].id] as Record<string, string>[];
      const wb = BigInt(w);
      const rec = kind === "wb" ? [...recs].reverse().find((r) => BigInt(r["bn"] as string) < wb) : recs.find((r) => BigInt(r["bn"] as string) >= wb);
      return { kind: "bps", v: (BigInt(rec?.["posLiq"] as string) * 10_000n) / BigInt(rec?.["poolLiq"] as string) };
    }
    case "ev":
      return int(r0 === "total" ? c.meta.events.total : c.meta.events[r0]);
    case "pc": {
      const s0 = BigInt(c.tape.find((e) => e["k"] === "0")?.["sqrtP"] as string);
      const s1 = BigInt([...c.tape].reverse().find((e) => e["k"] === "2")?.["sqrtP"] as string);
      return pct(s1 * s1 - s0 * s0, s0 * s0);
    }
    case "chain":
      return int(c.meta.chainId);
    case "fee":
      return int(c.meta.poolKey.fee);
    case "tsp":
      return int(c.meta.poolKey.tickSpacing);
    case "init":
      return int(c.tape[0]?.["bn"]);
    case "from":
      return int(c.meta.fromBlock);
    case "to":
      return int(c.meta.toBlock);
    case "bf":
      return int(c.res.runs[0].bindings.benchFrom);
    case "cpi": {
      const f = r0 === "words" ? "bitmap" : r0;
      return int(c.cpTape.reduce((s: number, x: any) => s + x[f].length, 0));
    }
    case "twin": {
      const t = c.twin as Record<string, string>;
      if (r0 === "match") return int(t["swapMatch"]);
      if (r0 === "swaps") return int(t["swaps"]);
      if (r0 === "cpMismatch") return int(t["checkpointMismatches"]);
      if (r0 === "rawHashShort") return { kind: "hash", v: t["rawHash"] as string };
      break;
    }
    case "pf": {
      // independent replay of the directional protocol fee over the tape (v4-core ProtocolFeeLibrary.sol:17-23, 38-45)
      let pf = 0n;
      let idx = -1;
      let blk = "";
      let before = 0;
      let under = 0;
      let z = 0;
      let o = 0;
      let ok = 0;
      const lp = BigInt(c.meta.poolKey.fee);
      const combined = new Set<bigint>();
      c.tape.forEach((e, i) => {
        if (e["k"] === "4") {
          pf = BigInt(e["pf"] as string);
          if (idx < 0) [idx, blk] = [i, e["bn"] as string];
        }
        if (e["k"] !== "2") return;
        const zf = (e["a0"] as string).startsWith("-");
        const dir = zf ? pf % 4096n : pf / 4096n;
        if (dir === 0n) return void before++;
        under++;
        if (zf) z++;
        else o++;
        const want = dir + lp - (dir * lp) / 1_000_000n;
        combined.add(want);
        if (BigInt(e["fee"] as string) === want) ok++;
      });
      const m: Record<string, unknown> = { eventIndex: idx, block: blk, z: pf % 4096n, o: pf / 4096n, underPf: under, zf: z, of: o, before, matching: ok, combined: [...combined][0], feeFails: jsonl(join("reports/calibration", (c.res.config.tape as string).split("/").pop() as string, "fails.jsonl")).find((l) => l["type"] === "SUMMARY")?.["fail_fee"] };
      return int(m[r0]);
    }
    case "d":
    case "dp": {
      const h = head(r0, r1);
      const v = r2 === "hedged" || r2 === "hedged2" ? BigInt(h.deltaHedgedLpPnl.value) : r2 === "dLvrProxyNeg" ? -BigInt(h.decomposition.dLvrProxy.value) : BigInt(h.decomposition[r2].value);
      if (kind === "dp") return pct(v, capOfBaseline(r0));
      return ["dGas", "dRebalanceCost", "dRevertRate"].includes(r2) ? int(v) : tok(v);
    }
    case "m": {
      const mt = run(r0).metrics[r1][r2];
      return { kind: mt.unit.startsWith("bps") ? "bps" : mt.unit.startsWith("token") ? "token" : "int", v: BigInt(mt.value) } as Expect;
    }
    case "mp":
      return pct(BigInt(run(r0).metrics[r1][r2].value), c.capital[r0] as bigint);
    case "cf":
      return tok(run(r0).metrics.full.lpFeesValue.value);
    case "ca":
      return int(run(r0).metrics.full.diag_arbTradeBlocks.value);
    case "cp":
      return tok(run(r0).metrics.full.diag_arbProfit.value);
    case "cv": {
      const recs = c.raw[r0] as Record<string, string>[];
      let s = 0n;
      for (const r of recs.slice(1)) {
        const a = BigInt(r["arbA0"] as string);
        s += ((a < 0n ? -a : a) * p18(r["histSqrtP"] as string)) / E18;
      }
      return tok(s);
    }
    case "id":
    case "idp": {
      const v = BigInt(run(r0).arbAccountingIdentity[r1]);
      if (kind === "idp") return pct(v, c.capital[r0] as bigint);
      return ["arbBlocks", "violations", "maxAbsDustWei"].includes(r1) ? int(v) : tok(v);
    }
    case "idt": {
      const ids = c.res.runs.map((r: any) => r.arbAccountingIdentity);
      if (r0 === "violations") return int(ids.reduce((s: bigint, i: any) => s + BigInt(i.violations), 0n));
      if (r0 === "blocks") return int(ids.reduce((s: bigint, i: any) => s + BigInt(i.arbBlocks), 0n));
      if (r0 === "maxDust") return int(ids.reduce((m: bigint, i: any) => (BigInt(i.maxAbsDustWei) > m ? BigInt(i.maxAbsDustWei) : m), 0n));
      break;
    }
    case "idle": {
      const band = c.res.runs.filter((r: any) => r.strategy === "BandRebalance");
      return { kind: "bps", v: BigInt(band[Number(r0)].metrics.full.idleShareAvgBps.value) };
    }
  }
  throw new Error(`unresolved check key ${key} (${r3 ?? ""})`);
}

/** "−1,234.56" → { n: -123456n, dp: 2 } */
function parseShown(text: string): { n: bigint; dp: number } {
  const t = text.replace(/−/g, "-").replace(/[+,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Error(`not a number: "${text}"`);
  const [i, f = ""] = t.split(".");
  return { n: BigInt((i as string) + f), dp: f.length };
}

function check(text: string, scale: string, e: Expect, key: string): void {
  if (e.kind === "hash" || scale === "hash") {
    const v = (e as { v: string }).v;
    if (text.includes("…")) {
      const [a, b] = text.split("…");
      expect(v.startsWith(a as string) && v.endsWith(b as string), `${key}: ${text} vs ${v}`).toBe(true);
    } else expect(text, key).toBe(v);
    return;
  }
  const { n, dp } = parseShown(text);
  const p10 = 10n ** BigInt(dp);
  const abs = (x: bigint) => (x < 0n ? -x : x);
  if (scale === "int" || scale === "wei") {
    expect(e.kind === "int" || e.kind === "token", key).toBe(true);
    expect(n, key).toBe((e as { v: bigint }).v);
  } else if (scale === "token") {
    expect(e.kind, key).toBe("token");
    // |shown·1e18 − v| ≤ ½·10^(18−dp)
    expect(abs(n * (E18 / p10) - (e as { v: bigint }).v) * 2n <= E18 / p10, `${key}: ${text}`).toBe(true);
  } else if (scale === "bps") {
    expect(e.kind, key).toBe("bps");
    // shown % = bps/100: |shown·100·10^dp − bps·10^dp|·2 ≤ 100
    expect(abs(n * 100n - (e as { v: bigint }).v * p10) * 2n <= 100n, `${key}: ${text}`).toBe(true);
  } else if (scale === "pct") {
    expect(e.kind, key).toBe("pct");
    const { num, den } = e as { num: bigint; den: bigint };
    // |shown − 100·num/den| ≤ ½·10^−dp  ⇔  |shown·den − 100·num·10^dp|·2 ≤ den
    expect(abs(n * den - 100n * num * p10) * 2n <= den, `${key}: ${text}`).toBe(true);
  } else throw new Error(`${key}: unknown scale ${scale}`);
}

/** Every resource the page loads must be inline or a data: URI (outbound <a href> links are fine). */
export function externalResources(html: string): string[] {
  const bad: string[] = [];
  const isLocal = (u: string) => u.startsWith("data:") || u.startsWith("#");
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) if (/\ssrc\s*=/i.test(m[0])) bad.push(m[0]);
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const href = /href\s*=\s*"([^"]*)"/i.exec(m[0])?.[1] ?? "";
    if (/rel\s*=\s*"[^"]*(stylesheet|preload|prefetch|modulepreload|import|preconnect|dns-prefetch)/i.test(m[0]) || !isLocal(href)) bad.push(m[0]);
  }
  for (const m of html.matchAll(/<(img|iframe|object|embed|video|audio|source|track|input)\b[^>]*>/gi)) {
    const src = /(src|data|srcset|poster)\s*=\s*"([^"]*)"/i.exec(m[0])?.[2];
    if (src === undefined || !isLocal(src)) bad.push(m[0]);
  }
  for (const m of html.matchAll(/<(image|use|feImage)\b[^>]*>/gi)) {
    const href = /(xlink:)?href\s*=\s*"([^"]*)"/i.exec(m[0])?.[2] ?? "";
    if (!isLocal(href)) bad.push(m[0]);
  }
  if (/@import/i.test(html)) bad.push("@import");
  if (/@font-face/i.test(html)) bad.push("@font-face");
  for (const m of html.matchAll(/url\(\s*['"]?([^'")]*)/gi)) if (!isLocal(m[1] ?? "")) bad.push(m[0]);
  for (const re of [/\bfetch\s*\(/, /XMLHttpRequest/, /\bimport\s*\(/, /new\s+WebSocket/, /EventSource/, /sendBeacon/, /\bimportScripts\b/]) if (re.test(html)) bad.push(String(re));
  return bad;
}

describe("site (ADR-028)", () => {
  let pages: { file: string; html: string }[] = [];
  let ctxs: Ctx[] = [];
  beforeAll(() => {
    pages = renderSite().pages;
    ctxs = RESULTS.map(loadCtx);
  }, 60_000);

  it("builds one page per pool, the main pool as index.html", () => {
    expect(pages.map((p) => p.file)).toEqual(["index.html", "base-weth-vior.html"]);
  });

  it("is deterministic: two builds are byte-identical, and equal the committed site/", () => {
    const a = mkdtempSync(join(tmpdir(), "janus-site-a-"));
    const b = mkdtempSync(join(tmpdir(), "janus-site-b-"));
    try {
      buildSite(a);
      buildSite(b);
      const files = readdirSync(a).sort();
      expect(files).toEqual(readdirSync(b).sort());
      for (const f of files) {
        const x = readFileSync(join(a, f));
        expect(x.equals(readFileSync(join(b, f))), f).toBe(true);
        expect(x.equals(readFileSync(join("site", f))), `site/${f} is stale: run npm run janus -- site`).toBe(true);
      }
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  }, 60_000);

  it("loads nothing from outside the page (no CDNs, fonts, external scripts, styles, images or fetch)", () => {
    for (const p of pages) expect(externalResources(p.html), p.file).toEqual([]);
    // the checker itself catches each kind of external load
    for (const bad of [
      '<script src="https://cdn.example/x.js"></script>',
      '<link rel="stylesheet" href="https://fonts.example/css">',
      '<link rel="icon" href="https://example.org/i.png">',
      '<img src="https://example.org/a.png">',
      "<style>@import url(https://x/y.css)</style>",
      "<style>@font-face{src:url(https://x/f.woff2)}</style>",
      "<style>body{background:url(//x/bg.png)}</style>",
      "<script>fetch('/data.json')</script>",
    ])
      expect(externalResources(bad).length, bad).toBeGreaterThan(0);
    expect(externalResources('<a href="https://github.com/x">ok</a><link rel="icon" href="data:image/svg+xml,x">')).toEqual([]);
  });

  it("stays under 2 MB per page", () => {
    for (const p of pages) expect(Buffer.byteLength(p.html), p.file).toBeLessThan(2 * 1024 * 1024);
  });

  it("has one h1 and never skips a heading level", () => {
    for (const p of pages) {
      const levels = [...p.html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
      expect(levels.filter((l) => l === 1).length, p.file).toBe(1);
      for (let i = 1; i < levels.length; i++) expect((levels[i] as number) <= (levels[i - 1] as number) + 1, `${p.file} heading ${i}`).toBe(true);
    }
  });

  it("is readable without JavaScript: every tab panel and chart is in the HTML, nothing hidden", () => {
    for (const p of pages) {
      expect(/class="panel"[^>]*\shidden/.test(p.html), p.file).toBe(false);
      expect((p.html.match(/<svg class="chart-svg"/g) ?? []).length, p.file).toBe(6);
      expect((p.html.match(/class="chart-summary"/g) ?? []).length, p.file).toBe(6);
      expect(p.html).toContain("How to read this chart");
    }
  });

  it("shows every number exactly as the JSON has it (within the displayed rounding)", () => {
    let n = 0;
    for (const p of pages) {
      for (const m of p.html.matchAll(/<span data-check="([^"]+)" data-scale="([a-z]+)">([^<]*)<\/span>/g)) {
        const [, key, scale, text] = m as unknown as [string, string, string, string];
        check(text.replace(/&amp;/g, "&"), scale, resolve(key, ctxs), key);
        n++;
      }
    }
    expect(n).toBeGreaterThan(1000);
  });

  it("the number check fails when a displayed value is wrong (mutation)", () => {
    const html = pages[0]?.html ?? "";
    const pick = (prefix: string) => {
      const m = new RegExp(`<span data-check="(${prefix}[^"]+)" data-scale="([a-z]+)">([^<]*)</span>`).exec(html);
      if (!m) throw new Error(`no ${prefix} check`);
      return m.slice(1) as [string, string, string];
    };
    for (const prefix of ["d\\.", "dp\\.", "mp\\.", "cal\\."]) {
      const [key, scale, text] = pick(prefix);
      expect(() => check(text, scale, resolve(key, ctxs), key)).not.toThrow();
      // bump the last digit by 2 units: always outside the ±½-unit rounding window
      const bumped = text.replace(/(\d)(?!.*\d)/, (d) => String((Number(d) + 2) % 10));
      expect(() => check(bumped, scale, resolve(key, ctxs), key), `${key}: ${text} → ${bumped}`).toThrow();
    }
  });

  it("covers every metric, headline, identity value and its % of initial capital", () => {
    for (const c of ctxs) {
      const html = pages.map((p) => p.html).join("\n");
      const has = (k: string) => html.includes(`data-check="${k}"`);
      for (const r of c.res.runs) {
        for (const [seg, ms] of Object.entries(r.metrics as Record<string, Record<string, { unit: string }>>)) {
          for (const [k, mt] of Object.entries(ms)) {
            expect(has(`m.${c.slug}.${r.id}.${seg}.${k}`), `m.${c.slug}.${r.id}.${seg}.${k}`).toBe(true);
            const raw = ["lpFees0", "lpFees1", "idleEnd0", "idleEnd1", "lvrDecompositionResidual"].includes(k);
            if (mt.unit.startsWith("token1 wei") && !raw) expect(has(`mp.${c.slug}.${r.id}.${seg}.${k}`), `mp ${k}`).toBe(true);
          }
        }
        for (const f of ["lpExFeeLoss", "arbNetProfit", "arbFeesPaid"]) expect(has(`idp.${c.slug}.${r.id}.${f}`), `idp ${r.id} ${f}`).toBe(true);
      }
      for (const h of c.res.headlines) {
        expect(has(`d.${c.slug}.${h.candidate}.${h.segment}.hedged`)).toBe(true);
        expect(has(`dp.${c.slug}.${h.candidate}.${h.segment}.hedged`)).toBe(true);
        expect(has(`dp.${c.slug}.${h.candidate}.${h.segment}.dFees`)).toBe(true);
        expect(has(`dp.${c.slug}.${h.candidate}.${h.segment}.dLvrProxyNeg`)).toBe(true);
      }
      expect(has(`ts.${c.slug}.canonical`)).toBe(true);
    }
  });

  it("highlights the protocol-fee proof on pool 2 and links each chain's explorer", () => {
    const [p1, p2] = pages as unknown as [{ html: string }, { html: string }];
    expect(p2.html).toContain("Protocol-fee proof on real data");
    expect(p1.html).not.toContain("Protocol-fee proof on real data");
    expect(p1.html).toContain('href="https://uniscan.xyz/tx/');
    expect(p2.html).toContain('href="https://basescan.org/tx/');
    expect(p1.html).not.toContain("basescan.org/tx");
  });
});
