import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Metric } from "../metrics/compute.js";
import { E18, readRaw, type Rec } from "../metrics/raw.js";

interface Pt {
  x: number;
  y: number;
}
interface Series {
  name: string;
  cls: string;
  pts: Pt[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const uni = (wei: bigint | string, d = 4) => (Number(BigInt(wei)) / 1e18).toFixed(d);
const priceF = (sqrtP: bigint) => {
  const s = Number(sqrtP) / 2 ** 96;
  return s * s;
};

/** keep at most n points (first, last and evenly spaced), for plotting only */
function thin(pts: Pt[], n = 500): Pt[] {
  if (pts.length <= n) return pts;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push(pts[Math.round((i * (pts.length - 1)) / (n - 1))] as Pt);
  return out;
}

function lineChart(title: string, series: Series[], opts: { markerX?: number; markerLabel?: string; yFmt?: (v: number) => string; yLabel: string }) {
  const W = 760;
  const H = 260;
  const L = 64;
  const R = 12;
  const T = 16;
  const B = 34;
  const all = series.flatMap((s) => s.pts);
  const xmin = Math.min(...all.map((p) => p.x));
  const xmax = Math.max(...all.map((p) => p.x));
  let ymin = Math.min(...all.map((p) => p.y));
  let ymax = Math.max(...all.map((p) => p.y));
  if (ymin === ymax) {
    ymin -= 1;
    ymax += 1;
  }
  const pad = (ymax - ymin) * 0.05;
  ymin -= pad;
  ymax += pad;
  const sx = (x: number) => L + ((x - xmin) / (xmax - xmin || 1)) * (W - L - R);
  const sy = (y: number) => T + (1 - (y - ymin) / (ymax - ymin)) * (H - T - B);
  const fmt = opts.yFmt ?? ((v: number) => v.toPrecision(4));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ymin + f * (ymax - ymin));
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`;
  for (const v of ticks) {
    svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text class="ax" x="${L - 6}" y="${sy(v) + 4}" text-anchor="end">${esc(fmt(v))}</text>`;
  }
  svg += `<text class="ax" x="${L}" y="${H - 8}">block ${xmin}</text><text class="ax" x="${W - R}" y="${H - 8}" text-anchor="end">block ${xmax}</text>`;
  svg += `<text class="ax" x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle">${esc(opts.yLabel)}</text>`;
  if (opts.markerX !== undefined && opts.markerX >= xmin && opts.markerX <= xmax) {
    svg += `<line class="marker" x1="${sx(opts.markerX)}" x2="${sx(opts.markerX)}" y1="${T}" y2="${H - B}"/><text class="mk" x="${sx(opts.markerX) + 4}" y="${T + 12}">${esc(opts.markerLabel ?? "")}</text>`;
  }
  for (const s of series) {
    const d = thin(s.pts).map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join("");
    svg += `<path class="ln ${s.cls}" d="${d}"><title>${esc(s.name)}</title></path>`;
  }
  svg += "</svg>";
  const legend = series.map((s) => `<span class="lg"><i class="sw ${s.cls}"></i>${esc(s.name)}</span>`).join("");
  return `<figure><figcaption>${esc(title)}</figcaption>${svg}<div class="legend">${legend}</div></figure>`;
}

function barChart(title: string, groups: { name: string; bars: { name: string; cls: string; v: number }[] }[], unit: string) {
  const W = 760;
  const rowH = 22;
  const headH = 22;
  const L = 150;
  const R = 90;
  const H = groups.reduce((h, g) => h + headH + g.bars.length * rowH + 8, 0) + 24;
  const maxAbs = Math.max(1e-18, ...groups.flatMap((g) => g.bars.map((b) => Math.abs(b.v))));
  const x0 = L + (W - L - R) / 2;
  const sx = (v: number) => x0 + (v / maxAbs) * ((W - L - R) / 2);
  let y = 4;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`;
  for (const g of groups) {
    svg += `<text class="gh" x="8" y="${y + 15}">${esc(g.name)}</text>`;
    y += headH;
    for (const b of g.bars) {
      const x = Math.min(sx(0), sx(b.v));
      svg += `<text class="ax" x="${L - 8}" y="${y + 15}" text-anchor="end">${esc(b.name)}</text>`;
      svg += `<rect class="bar ${b.cls}" x="${x}" y="${y + 4}" width="${Math.max(1, Math.abs(sx(b.v) - sx(0)))}" height="${rowH - 8}"/>`;
      svg += `<text class="ax" x="${W - R + 6}" y="${y + 15}">${b.v >= 0 ? "+" : ""}${b.v.toFixed(4)}</text>`;
      y += rowH;
    }
    svg += `<line class="zero" x1="${x0}" x2="${x0}" y1="${y - g.bars.length * rowH}" y2="${y}"/>`;
    y += 8;
  }
  svg += `<text class="ax" x="${x0}" y="${H - 4}" text-anchor="middle">${esc(unit)} (bars scaled to the largest |value|)</text></svg>`;
  return `<figure><figcaption>${esc(title)}</figcaption>${svg}</figure>`;
}

export function renderReport(input: string, output: string): void {
  const res = JSON.parse(readFileSync(input, "utf8"));
  const cfg = res.config;
  const tapeName = String(cfg.tape).split("/").pop() as string;
  // ADR-027: token symbols from the tape; the withdrawal marker and split only when configured
  const meta = JSON.parse(readFileSync(join(String(cfg.tape), "meta.json"), "utf8"));
  const S0 = String(meta.tokens?.[0]?.symbol ?? "token0");
  const S1 = String(meta.tokens?.[1]?.symbol ?? "token1");
  const hasW = cfg.withdrawalBlock !== null && cfg.withdrawalBlock !== undefined;
  const w = hasW ? Number(cfg.withdrawalBlock) : undefined;
  const segs = hasW ? ["full", "preWithdrawal", "postWithdrawal"] : ["full"];
  const tsPath = String(cfg.outputs?.tearsheet ?? "reports/tearsheet.json");
  const CLS = ["s1", "s2", "s3", "s4"];
  const raws = (res.runs as { id: string }[]).map((r) => ({ id: r.id, ...readRaw(join("reports/raw", tapeName, `${r.id}.jsonl`)) }));

  const histPts = (raws[0]?.recs ?? []).map((r: Rec) => ({ x: Number(r.bn), y: priceF(r.histSqrtP) }));
  const price = lineChart(
    "Twin vs historical price (token1 per token0)",
    [{ name: "historical (tape)", cls: "hist", pts: histPts }, ...raws.map((r, i) => ({ name: `${r.id} twin`, cls: CLS[i] as string, pts: r.recs.map((x) => ({ x: Number(x.bn), y: priceF(x.sqrtP) })) }))],
    { markerX: w, markerLabel: `withdrawal ${w}`, yLabel: "price", yFmt: (v) => (Math.abs(v) >= 1e5 ? v.toPrecision(4) : v.toFixed(3)) },
  );
  const liq = lineChart(
    "Strategy liquidity over time",
    raws.map((r, i) => ({ name: r.id, cls: CLS[i] as string, pts: r.recs.map((x) => ({ x: Number(x.bn), y: Number(x.posLiq) / 1e21 })) })),
    { markerX: w, markerLabel: "withdrawal", yLabel: "liquidity (×1e21)", yFmt: (v) => v.toFixed(2) },
  );
  const fees = lineChart(
    "Cumulative fees per run (collected + uncollected, valued at the historical price)",
    raws.map((r, i) => ({
      name: r.id,
      cls: CLS[i] as string,
      pts: r.recs.map((x) => ({ x: Number(x.bn), y: Number(((x.fees0Cum + x.unc0) * x.p18) / E18 + x.fees1Cum + x.unc1) / 1e18 })),
    })),
    { markerX: w, markerLabel: "withdrawal", yLabel: S1, yFmt: (v) => v.toFixed(2) },
  );
  const groups = (res.headlines as { candidate: string; baseline: string; segment: string; deltaHedgedLpPnl: Metric; decomposition: Record<string, Metric> }[]).map((h) => ({
    name: `${h.candidate} vs ${h.baseline} [${h.segment}]`,
    bars: [
      { name: "Δ hedged LP PnL", cls: "s1", v: Number(BigInt(h.deltaHedgedLpPnl.value)) / 1e18 },
      { name: "Δ fees", cls: "s2", v: Number(BigInt(h.decomposition["dFees"]?.value ?? "0")) / 1e18 },
      { name: "− Δ LVR proxy", cls: "s3", v: -Number(BigInt(h.decomposition["dLvrProxy"]?.value ?? "0")) / 1e18 },
    ],
  }));
  const bars = barChart("Headline: Δ hedged LP PnL vs FixedFeeHook with the same strategy, decomposed", groups, S1);
  const lvrGroups = (res.runs as { id: string; metrics: Record<string, Record<string, Metric>> }[]).map((r) => ({
    name: `${r.id} — LVR proxy ${uni(r.metrics["full"]?.["lvrProxy"]?.value ?? "0", 3)} ${S1} (full window)`,
    bars: [
      { name: "from arbitrage", cls: "s3", v: Number(BigInt(r.metrics["full"]?.["lvrFromArbitrage"]?.value ?? "0")) / 1e18 },
      { name: "from historical trades", cls: "s2", v: Number(BigInt(r.metrics["full"]?.["lvrFromHistoricalTrades"]?.value ?? "0")) / 1e18 },
      { name: "from strategy steps", cls: "s1", v: Number(BigInt(r.metrics["full"]?.["lvrFromStrategySteps"]?.value ?? "0")) / 1e18 },
    ],
  }));
  const lvrBars = barChart("LVR proxy decomposition per run (where the strategy's ex-fee losses come from)", lvrGroups, S1);
  const idRows = (res.runs as { id: string; arbAccountingIdentity: Record<string, string> }[])
    .map((r) => {
      const i = r.arbAccountingIdentity;
      return `<tr><td>${esc(r.id)}</td><td class="num">${esc(i["arbBlocks"] ?? "")}</td><td class="num">${esc(i["violations"] ?? "")}</td><td class="num">${esc(i["maxAbsDustWei"] ?? "")}</td><td class="num">${uni(i["lpExFeeLoss"] ?? "0")}</td><td class="num">${uni(i["arbNetProfit"] ?? "0")}</td><td class="num">${uni(i["arbFeesPaid"] ?? "0")}</td><td class="num">${uni(i["arbProtocolFeesPaid"] ?? "0")}</td><td class="num">${uni(i["arbGrossProfit"] ?? "0")}</td><td class="num">${esc(i["maxAbsBlockResidualWei"] ?? "")}</td></tr>`;
    })
    .join("");
  const idTable = `<figure><figcaption>Arbitrage accounting identity (all LPs): LP ex-fee loss = arb net profit + fees paid to LPs + fees paid to the protocol</figcaption><div class="tw"><table><thead><tr><th>run</th><th>arb blocks</th><th>violations</th><th>max dust (wei)</th><th>LP ex-fee loss</th><th>arb net profit</th><th>fees to LPs</th><th>fees to protocol</th><th>arb gross</th><th>max residual/block (wei)</th></tr></thead><tbody>${idRows}</tbody></table></div><p class="sub">${esc(S1)} at the historical price. A higher fee lowers the arbitrageur's net profit but widens the no-arbitrage band, so repricing moves are larger and LPs' gross ex-fee loss (the LVR proxy) rises; most of it returns to LPs as fees.</p></figure>`;

  const keys = ["lpFeesValue", "lvrProxy", "lvrFromArbitrage", "lvrFromHistoricalTrades", "lvrFromStrategySteps", "hedgedLpPnl", "netLpPnl", "ilVsHodl", "timeInRangeBps", "missedFeesValue", "rebalances", "rebalanceGas", "idleShareAvgBps", "swapGas", "markout_1b", "markout_10b", "markout_60b", "diag_arbProfit"];
  const fmtM = (mt: Metric | undefined) => {
    if (!mt) return "";
    if (mt.unit.startsWith("token1") || mt.unit.startsWith("token0")) return uni(mt.value);
    return BigInt(mt.value).toLocaleString("en-US");
  };
  let tables = "";
  for (const seg of segs) {
    tables += `<h3>${esc(seg)}</h3><div class="tw"><table><thead><tr><th>metric</th><th>unit</th><th>label</th>${(res.runs as { id: string }[]).map((r) => `<th>${esc(r.id)}</th>`).join("")}</tr></thead><tbody>`;
    for (const k of keys) {
      const first = (res.runs[0].metrics[seg] as Record<string, Metric>)[k];
      tables += `<tr><td>${esc(k)}</td><td>${esc(first?.unit.startsWith("token1") ? S1 : first?.unit.startsWith("token0") ? S0 : first?.unit ?? "")}</td><td><span class="tag ${first?.label}">${first?.label}</span></td>`;
      for (const r of res.runs) tables += `<td class="num">${esc(fmtM((r.metrics[seg] as Record<string, Metric>)[k]))}</td>`;
      tables += "</tr>";
    }
    tables += "</tbody></table></div>";
  }

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Janus benchmark</title>
<style>
:root{--bg:#fbfbfa;--fg:#1d1d1f;--muted:#6b6b70;--card:#fff;--line:#e4e4e7;--grid:#ececee;--s1:#2563eb;--s2:#d97706;--s3:#059669;--s4:#c026d3;--hist:#111827;--mark:#dc2626;--warn-bg:#fff7ed;--warn-fg:#9a3412}
@media (prefers-color-scheme:dark){:root{--bg:#111113;--fg:#ececee;--muted:#a1a1aa;--card:#18181b;--line:#2e2e33;--grid:#25252a;--s1:#60a5fa;--s2:#fbbf24;--s3:#34d399;--s4:#e879f9;--hist:#f4f4f5;--mark:#f87171;--warn-bg:#2a1a0e;--warn-fg:#fdba74}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px 16px 64px}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px}h3{font-size:15px;margin:20px 0 6px;color:var(--muted)}
.sub{color:var(--muted);margin:0 0 16px}.labels{display:flex;flex-wrap:wrap;gap:8px;padding:12px;border-radius:10px;background:var(--warn-bg);color:var(--warn-fg);margin:12px 0 4px}
.labels b{font-weight:600}.pill{border:1px solid currentColor;border-radius:999px;padding:2px 10px;font-size:13px}
figure{margin:16px 0;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}figcaption{font-weight:600;margin-bottom:6px}
svg{width:100%;height:auto;display:block}.grid{stroke:var(--grid)}.ax{fill:var(--muted);font-size:11px}.gh{fill:var(--fg);font-size:12px;font-weight:600}.zero{stroke:var(--muted)}
.ln{fill:none;stroke-width:1.4}.hist{stroke:var(--hist);stroke-width:2;stroke-dasharray:4 3}.marker{stroke:var(--mark);stroke-dasharray:3 3}.mk{fill:var(--mark);font-size:11px}
.ln.s1{stroke:var(--s1)}.ln.s2{stroke:var(--s2)}.ln.s3{stroke:var(--s3)}.ln.s4{stroke:var(--s4)}.bar.s1{fill:var(--s1)}.bar.s2{fill:var(--s2)}.bar.s3{fill:var(--s3)}
.legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--muted);margin-top:6px}.sw{display:inline-block;width:14px;height:3px;margin-right:6px;vertical-align:middle;background:var(--muted)}
.sw.s1{background:var(--s1)}.sw.s2{background:var(--s2)}.sw.s3{background:var(--s3)}.sw.s4{background:var(--s4)}.sw.hist{background:var(--hist)}
.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid var(--line);padding:5px 8px;text-align:left;white-space:nowrap}td.num{text-align:right;font-variant-numeric:tabular-nums}
.tag{font-size:11px;border-radius:4px;padding:1px 6px;border:1px solid var(--line)}.tag.REANCHORING{color:var(--warn-fg);background:var(--warn-bg)}
code{font-size:12px;word-break:break-all}
</style></head><body><main>
<h1>Janus benchmark</h1>
<p class="sub">Tape <code>${esc(tapeName)}</code> · benchmark from block ${esc(String(res.runs[0]?.metrics?.full ? cfg.benchFrom === "0" ? "default (50% of tape)" : cfg.benchFrom : ""))}${hasW ? ` · withdrawal split at block ${w}` : ""}</p>
<div class="labels"><b>Read these results with their labels:</b>
<span class="pill">counterfactual</span><span class="pill">orderFlowFixed: historical trade sizes, regardless of the hook's fee</span>
<span class="pill">${cfg.anchored ? "anchored: residual re-anchoring arbitrageur" : "not anchored (orderFlowFixed-only)"}</span>
<span class="pill">REANCHORING: LVR proxy vs the historical pool price, not true LVR</span></div>
<h2>Prices</h2>${price}
<h2>Strategy liquidity</h2>${liq}
<h2>Fees</h2>${fees}
<h2>Headline</h2>${bars}
<h2>Where LVR comes from</h2>${lvrBars}${idTable}
<h2>Metrics</h2>${tables}
<p class="sub">Generated by <code>npm run janus -- report</code> from <code>${esc(input)}</code>; the tearsheet with its canonical hash is <code>${esc(tsPath)}</code>.</p>
</main></body></html>
`;
  writeFileSync(output, html);
}
