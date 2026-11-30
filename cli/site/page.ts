import type { Metric } from "../metrics/compute.js";
import { CSS, JS } from "./assets.js";
import { lineChart, runStyle, strategySwatch, swatch, type AxisKind, type ChartGeo } from "./charts.js";
import type { ChartData, Headline, PoolData, RunData } from "./data.js";
import { E18, esc, fmtBps, fmtDuration, fmtInt, fmtPct, fmtToken, MINUS, shortHash } from "./format.js";

/**
 * One static page per pool (ADR-028). Every number shown is a formatted JSON value wrapped in
 * <span data-check="key" data-scale="…">; cli/test/site.test.ts resolves each key against the JSON independently.
 */

export const REPO = "https://github.com/Monarchy712/Janus";
export const RELEASE = "v1.0.0-uhi11";

/* ---------------------------------------------------------------- helpers */

type Scale = "token" | "wei" | "int" | "bps" | "pct" | "hash" | "text";
const chk = (key: string, scale: Scale, text: string) => `<span data-check="${esc(key)}" data-scale="${scale}">${esc(text)}</span>`;
const signCls = (v: bigint) => (v > 0n ? "pos" : v < 0n ? "neg" : "");
const TINY = 10n ** 14n; // below 0.0001 token: show wei

function tokSpan(key: string, wei: bigint, signed = false): string {
  const a = wei < 0n ? -wei : wei;
  if (a !== 0n && a < TINY) return `${chk(key, "wei", fmtInt(wei, { signed }))} wei`;
  return chk(key, "token", fmtToken(wei, { signed }));
}
function pctDp(v: bigint, den: bigint): number {
  const a = v < 0n ? -v : v;
  if (a === 0n) return 0;
  return a * 1000n < den ? 3 : 2; // |ratio| < 0.1% → three decimals
}
/** "% of initial capital" presentation ratio (ADR-028) */
function pctSpan(key: string, v: bigint, capital: bigint, signed = true): string {
  return `${chk(key, "pct", fmtPct(v, capital, { signed, dp: pctDp(v, capital) }))}%`;
}

const LABEL_TIP: Record<string, string> = {
  EXACT: "EXACT: counted or measured exactly in the local replay (no model involved).",
  ESTIMATED: "ESTIMATED: modelled; depends on a stated assumption such as the valuation price.",
  REANCHORING: "REANCHORING: valued against the real pool's own historical price, not an external market price. LVR here is a proxy.",
  RATIO: "Presentation ratio: the value divided by the strategy's initial capital at entry. Not a metric, not a return.",
};
const chip = (label: string) => `<a class="chip ${esc(label)}" href="#label-${esc(label)}" data-tip="${esc(LABEL_TIP[label] ?? label)}">${esc(label === "RATIO" ? "RATIO" : label)}</a>`;

const GLOSSARY: { id: string; term: string; short: string; long: string; inline?: string }[] = [
  { id: "tick", term: "Tick", short: "A step on Uniswap's price scale; one tick is a 0.01% price move.", long: "Uniswap measures price in ticks: each tick is a 0.01% price move. Liquidity positions are placed between two ticks, and tick spacing says which ticks may be used." },
  { id: "sqrtpricex96", inline: "sqrtPriceX96", term: "sqrtPriceX96", short: "How Uniswap stores the price: √price × 2⁹⁶, as an integer.", long: "How Uniswap stores the pool price: the square root of the price, multiplied by 2⁹⁶ and kept as an integer. Janus compares it digit for digit." },
  { id: "hook", term: "Hook", short: "A contract attached to a v4 pool that runs custom code, e.g. to set the fee.", long: "A smart contract attached to a Uniswap v4 pool. The pool calls it at fixed points (for example before every swap), so it can change behaviour such as the fee. Which points it uses is fixed by permission bits in its address." },
  { id: "twin", term: "Twin pool", short: "A copy of the real pool with dynamic fees and a hook, replaying the same history.", long: "A copy of the real pool, with dynamic fees and a hook attached, that replays the same historical events. Comparing twins with different hooks isolates what the hook changes." },
  { id: "lp", inline: "LP", term: "LP (liquidity provider)", short: "Someone who deposits tokens into a pool and earns trading fees.", long: "A liquidity provider deposits tokens into the pool, between two ticks, and earns fees from traders. In Janus, the benchmarked LP is a strategy sized as a share of the pool's active liquidity at entry." },
  { id: "strategy", inline: "LP strategy", term: "LP strategy", short: "Rules for where the benchmarked LP places its position, run once per block.", long: "Rules for where the benchmarked LP places its liquidity. Janus calls the strategy once per block, after that block's events, and it never sees future data." },
  { id: "baseline", term: "Baseline", short: "FixedFeeHook with the same strategy: the run every other hook is compared with.", long: "The FixedFeeHook run with the same LP strategy. FixedFeeHook charges exactly the historical fee, so differences from the baseline come from the hook being tested." },
  { id: "fee-tier", term: "Fee tier", short: "The swap fee the pool charges, in pips: 2,500 pips = 0.25%.", long: "The swap fee the pool charges traders, in pips (millionths). The real pools here have static fees; twins use dynamic fees so a hook can set them." },
  { id: "pip", term: "Pip", short: "One millionth (0.0001%); Uniswap fees are in pips.", long: "One millionth, or 0.0001%. Uniswap v4 expresses fees in pips: 100 pips = 0.01%, 2,500 pips = 0.25%." },
  { id: "protocol-fee", term: "Protocol fee", short: "An extra fee share for the Uniswap protocol, set per pool and per direction.", long: "A share of swap fees that goes to the Uniswap protocol instead of LPs, switched on per pool by governance. It is stored as two 12-bit numbers, one per trade direction; a swap pays protocol fee + LP fee − protocol fee × LP fee / 1,000,000." },
  { id: "arbitrage-band", term: "Arbitrage band", short: "The price range around the market price where arbitrage does not pay because of the fee.", long: "With a fee f, arbitrage only pays once the pool price leaves roughly [P·(1−f), P/(1−f)] around the market price P. Higher fees widen the band, so prices drift further before arbitrageurs correct them." },
  { id: "lvr", inline: "LVR", term: "LVR (loss-versus-rebalancing)", short: "What LPs lose to arbitrageurs trading against stale prices.", long: "Loss-versus-rebalancing: what LPs lose because arbitrageurs trade against them at stale prices. Janus reports an LVR proxy measured against the real pool's price (label REANCHORING), not true LVR." },
  { id: "hedged-pnl", inline: "hedged PnL", term: "Hedged PnL", short: "Fees earned minus the LVR proxy: the LP's edge, with price direction removed.", long: "Fees earned minus the LVR proxy. It removes the effect of the price simply rising or falling, so it measures whether fees paid for the losses to arbitrage. The headline compares it between each hook and the baseline." },
  { id: "il-vs-hodl", inline: "IL vs HODL", term: "IL vs HODL", short: "How much less the position is worth than just holding the starting tokens.", long: "Impermanent loss versus holding: the value of the starting tokens held untouched, minus the value of the position (fees excluded), both at the end price." },
  { id: "markout", term: "Markout", short: "Value of the LP's trades a few blocks later; negative = prices moved against them.", long: "The LP's inventory change from each block's trades, valued 1, 10 or 60 blocks later. Negative markouts mean the LP traded at prices that then moved against it." },
  { id: "counterfactual", term: "Counterfactual", short: "What would have happened under different conditions, e.g. another hook.", long: "A result about what would have happened under different conditions (here: a different hook or strategy on the same history). It is a model of the past, not a forecast." },
  { id: "order-flow-fixed", term: "Order flow fixed", short: "Historical trade sizes are replayed unchanged, whatever fee the hook charges.", long: "Every historical trader is replayed with the same trade size, whatever fee the hook charges. Real traders might trade less at a higher fee, so fee-raising hooks are flattered." },
  { id: "anchored", term: "Anchored", short: "A modelled arbitrageur keeps the twin's price close to the real price.", long: "After each block, a modelled arbitrageur trades the twin back to the edge of its arbitrage band around the real pool's end-of-block price. Without it the twin price could drift away from the real market." },
  { id: "re-anchoring", inline: "re-anchoring", term: "Re-anchoring (REANCHORING)", short: "Label for values measured against the real pool's own price.", long: "The label for values measured against the real pool's own historical price rather than an external market price. LVR measured this way is a re-anchoring cost: a consistent yardstick, not true LVR." },
  { id: "tape", term: "Tape", short: "The pool's complete event history in on-chain order, with a hash.", long: "The pool's complete event history since creation (Initialize, liquidity changes, swaps, donations, protocol-fee changes), in (block, transaction, log) order, with every block hash checked and one hash over the whole tape." },
  { id: "checkpoint", term: "Checkpoint", short: "A snapshot of the real pool's on-chain state that the rebuild must match.", long: "A snapshot of the real pool's state read from the chain at a block: price, liquidity, fee growth, tick records, tick bitmap words and positions. The local rebuild must match every field exactly." },
  { id: "canonical-hash", term: "Canonical hash", short: "One hash over the result file: code, tape, config and every metric.", long: "One keccak256 hash over the tearsheet (with sorted keys): the code tree ids and dependency pins, compiler settings, the tape hash, the config and every metric. Same hash means same code, same data and the same results." },
  { id: "ewma", inline: "EWMA", term: "EWMA", short: "Exponentially weighted moving average; here, of the per-swap tick change.", long: "An exponentially weighted moving average. CuratedRangeHook keeps one of the absolute tick change per swap as its volatility estimate." },
];
const G = new Map(GLOSSARY.map((g) => [g.id, g]));
/** glossary link with a short tooltip */
function T(id: string, text?: string): string {
  const g = G.get(id);
  if (!g) throw new Error(`glossary: no term ${id}`);
  return `<a class="term" href="#g-${id}" data-tip="${esc(g.short)}">${esc(text ?? g.inline ?? g.term.toLowerCase())}</a>`;
}

const runName = (r: { hook: string; strategy: string }) => `${r.hook} + ${r.strategy}`;
const poolName = (p: PoolData) => `${p.sym0}/${p.sym1} on ${p.chain.label}`;
const roleName = (p: PoolData) => (p.role === "main" ? "main case" : "stress test");
const segLabel = (s: string) => (s === "full" ? "Full window" : s === "preWithdrawal" ? "Before withdrawal" : s === "postWithdrawal" ? "After withdrawal" : s);
const metric = (r: RunData, seg: string, k: string): Metric | undefined => r.metrics[seg]?.[k];
const mv = (r: RunData, seg: string, k: string): bigint => BigInt(metric(r, seg, k)?.value ?? "0");
const runById = (p: PoolData, id: string): RunData => {
  const r = p.runs.find((x) => x.id === id);
  if (!r) throw new Error(`${p.slug}: no run ${id}`);
  return r;
};
const xlink = (p: PoolData, kind: "tx" | "token" | "block" | "address", v: string, text?: string) =>
  `<a href="${esc(`${p.chain.explorer}/${kind}/${v}`)}" rel="noopener">${text ?? `<code>${esc(shortHash(v, 8, 6))}</code>`}</a>`;
const feePct = (pips: bigint) => `${fmtPct(pips, 1_000_000n, { dp: pips % 100n === 0n ? 2 : 4 })}%`;
const copyBtn = (text: string, label = "Copy") => `<button type="button" class="copy" data-copy="${esc(text)}" hidden aria-label="${esc(`${label}: ${text.length > 80 ? text.slice(0, 80) + "…" : text}`)}">${esc(label)}</button>`;
const topLink = `<a class="top-link" href="#top">↑ Back to top</a>`;

function section(id: string, num: number, title: string, body: string): string {
  return `<section id="${id}" aria-labelledby="${id}-h"><div class="sec-head"><span class="sec-num" aria-hidden="true">${String(num).padStart(2, "0")}</span><h2 id="${id}-h">${esc(title)}</h2></div>${body}${topLink}</section>`;
}

/* ---------------------------------------------------------------- headline helpers */

function headlineOf(p: PoolData, cand: string, seg: string): Headline | undefined {
  return p.headlines.find((h) => h.candidate === cand && h.segment === seg);
}
const candidates = (p: PoolData) => [...new Set(p.headlines.map((h) => h.candidate))];

/** Template verdict (ADR-028): built from the signs and sizes of the JSON deltas; never stronger than the numbers. */
function verdict(p: PoolData, cand: string): string {
  const full = headlineOf(p, cand, "full");
  if (!full) return "";
  const c = runById(p, cand);
  const b = runById(p, full.baseline);
  const v = BigInt(full.deltaHedgedLpPnl.value);
  const abs = v < 0n ? -v : v;
  const cap = b.capital;
  const k = `${p.slug}.${cand}`;
  let s = `${esc(runName(c))} ${v === 0n ? "earned the same" : `earned ${chk(`vd.${k}.full`, "token", fmtToken(abs))} ${esc(p.sym1)} ${v > 0n ? "more" : "less"}`} (${T("hedged-pnl", "hedged")}) than the fixed-fee ${T("baseline", "baseline")} with the same strategy, ${pctSpan(`vdp.${k}.full`, v, cap)} of its initial capital`;
  const pre = headlineOf(p, cand, "preWithdrawal");
  const post = headlineOf(p, cand, "postWithdrawal");
  if (pre && post && p.withdrawal) {
    const a = BigInt(pre.deltaHedgedLpPnl.value);
    const z = BigInt(post.deltaHedgedLpPnl.value);
    const absA = a < 0n ? -a : a;
    const absZ = z < 0n ? -z : z;
    if (v !== 0n && (z > 0n) === (v > 0n) && absZ * 10n >= abs * 9n && absA * 10n <= abs) {
      s += `; almost all of it after the liquidity withdrawal at block ${chk(`vw.${k}`, "int", fmtInt(p.withdrawal.block))} (${chk(`vpost.${k}`, "token", fmtToken(z, { signed: true }))} after, ${chk(`vpre.${k}`, "token", fmtToken(a, { signed: true }))} before)`;
    } else {
      s += `; before the withdrawal at block ${chk(`vw.${k}`, "int", fmtInt(p.withdrawal.block))} the difference was ${chk(`vpre.${k}`, "token", fmtToken(a, { signed: true }))} ${esc(p.sym1)}, after it ${chk(`vpost.${k}`, "token", fmtToken(z, { signed: true }))}`;
    }
  }
  return `${s}. ${T("counterfactual", "Counterfactual")}; LVR measured against the real pool's price.`;
}

/* ---------------------------------------------------------------- sections */

function header(p: PoolData, pools: PoolData[]): string {
  const sw =
    pools.length > 1
      ? `<nav class="switcher" aria-label="Choose a pool">${pools
          .map((q) => `<a href="${esc(q.file)}"${q === p ? ' aria-current="page"' : ""}><span class="k">Pool ${q.index + 1} · ${esc(roleName(q))}</span><span class="v">${esc(poolName(q))}</span></a>`)
          .join("")}</nav>`
      : "";
  return `<div class="hero" id="top"><h1>Janus</h1><p class="tagline">Test your Uniswap v4 hook against real market history before deploying it.</p>
<div class="hero-actions"><a class="btn primary" href="#reproduce">Reproduce the results</a><a class="btn" href="${REPO}" rel="noopener">${GH_ICON}<span>GitHub repository</span></a><a class="btn" href="#start">Start here</a></div>
${sw}<p class="small muted" style="margin-top:12px">You are viewing <strong>pool ${p.index + 1}: ${esc(poolName(p))}</strong> (${esc(roleName(p))}).${pools.length > 1 ? " The sections below describe this pool; use the switcher above for the other." : ""}</p></div>`;
}

function startHere(p: PoolData, pools: PoolData[]): string {
  const c = p.calibration;
  const matched = c.checkpoints.filter((x) => x.match).length;
  const sl = p.slug;
  const proofs = `<div class="grid3 proof">
<div class="card"><div class="big"><span class="check" aria-hidden="true">✓</span>${chk(`cal.${sl}.exactSwaps`, "int", fmtInt(BigInt(c.modeHistogram["EXACT_IN"] ?? "0") + BigInt(c.modeHistogram["EXACT_OUT"] ?? "0") + BigInt(c.modeHistogram["LIMIT"] ?? "0") + BigInt(c.modeHistogram["ZERO_MOVE"] ?? "0")))}<span class="of"> / ${chk(`cal.${sl}.swaps`, "int", fmtInt(c.swaps))}</span></div><div class="what">swaps reproduced exactly</div><div class="how">Every historical swap, replayed on a fresh local Uniswap v4, gives the same amounts, price, liquidity and tick. No tolerance.</div></div>
<div class="card"><div class="big"><span class="check" aria-hidden="true">✓</span>${chk(`cal.${sl}.cpMatched`, "int", fmtInt(matched))}<span class="of"> / ${chk(`cal.${sl}.cpCompared`, "int", fmtInt(c.checkpointsCompared))}</span></div><div class="what">on-chain ${T("checkpoint", "checkpoints")} match</div><div class="how">The rebuilt pool's full state equals the real pool's state read from the chain at those blocks, field for field.</div></div>
<div class="card"><div class="big"><span class="check" aria-hidden="true">✓</span>1 hash<span class="of"> from ${chk(`cal.${sl}.runsCompared`, "int", fmtInt(c.runsCompared))} runs</span></div><div class="what">identical results every run</div><div class="how">Rebuild hash <code>${chk(`cal.${sl}.rawHashShort`, "hash", shortHash(c.rawHash))}</code> both times; the benchmark's ${T("canonical-hash", "canonical hash")} <code>${chk(`ts.${sl}.canonicalShort`, "hash", shortHash(p.tearsheet.hashes.canonicalTearsheetHash))}</code> can be rebuilt by anyone (section 13).</div></div></div>`;

  const read30 = `<div class="callout read30"><h3 style="margin:0 0 8px;font-size:1.05rem">How to read this page in 30 seconds</h3><ol>
<li><strong>Trust the machinery first:</strong> section 5 shows the rebuild of the real pool is exact.</li>
<li><strong>Then read the results:</strong> section 7 shows, for each hook, how much more (or less) a liquidity provider would have kept than with the plain fixed fee. Positive = the hook helped.</li>
<li><strong>Check the labels:</strong> every number is ${chip("EXACT")}, ${chip("ESTIMATED")} or ${chip("REANCHORING")}, and every result is a ${T("counterfactual")}. Read section 11 before quoting one.</li>
<li><strong>Percentages</strong> next to token amounts are a ${chip("RATIO")}: the amount divided by the LP strategy's initial capital at entry (for example ${tokSpan(`cap.${sl}`, p.runs[0]?.capital ?? 0n)} ${esc(p.sym1)} here). They are for scale, not returns.</li></ol></div>`;

  return section(
    "start",
    2,
    "Start here",
    `<p class="lead">Janus takes the full on-chain history of a real Uniswap v4 pool and rebuilds that pool, swap by swap, on a private local copy of Uniswap. It proves the copy is exact, then replays the same history through a ${T("twin", "twin pool")} that runs your ${T("hook")}, so you see what the hook would have done for ${T("lp", "liquidity providers")} on real trading. You learn this before deploying anything, and every number says how far it can be trusted.</p>
<h3>The proof, for this pool</h3>${proofs}${read30}${crossPool(p, pools)}`,
  );
}

function crossPool(p: PoolData, pools: PoolData[]): string {
  if (pools.length < 2) return "";
  type Cell = { pool: PoolData; strategy: string; cand: string; v: bigint; cap: bigint };
  const cells: Cell[] = [];
  for (const q of pools)
    for (const r of q.runs.filter((x) => x.hook === "CuratedRangeHook")) {
      const h = headlineOf(q, r.id, "full");
      if (h) cells.push({ pool: q, strategy: r.strategy, cand: r.id, v: BigInt(h.deltaHedgedLpPnl.value), cap: runById(q, h.baseline).capital });
    }
  const strategies = [...new Set(cells.map((c) => c.strategy))];
  const rows = pools
    .map((q) => {
      const tds = strategies
        .map((s) => {
          const c = cells.find((x) => x.pool === q && x.strategy === s);
          if (!c) return `<td class="num">—</td>`;
          return `<td class="num"><span class="${signCls(c.v)}">${tokSpan(`x.${q.slug}.${c.cand}`, c.v, true)} ${esc(q.sym1)}</span><span class="pct">${pctSpan(`xp.${q.slug}.${c.cand}`, c.v, c.cap)} of capital</span></td>`;
        })
        .join("");
      return `<tr><th scope="row" style="text-transform:none;letter-spacing:0;font-size:.9rem;background:none;color:var(--text);white-space:normal">Pool ${q.index + 1} · ${esc(q.sym0)}/${esc(q.sym1)}<span class="sub">${esc(q.chain.label)}, ${esc(roleName(q))}</span></th>${tds}</tr>`;
    })
    .join("");
  const statics = pools.map((q) => cells.find((c) => c.pool === q && c.strategy === "StaticRange"));
  const a = statics[0];
  const b = statics[1];
  let sentence = "";
  if (a && b) {
    const word = (c: Cell) => (c.v > 0n ? "improved" : c.v < 0n ? "reduced" : "did not change");
    sentence = `With the same LP strategy (StaticRange), the same CuratedRangeHook rules <strong>${word(a)}</strong> hedged LP PnL on pool ${a.pool.index + 1} (${esc(a.pool.sym0)}/${esc(a.pool.sym1)}) and <strong>${word(b)}</strong> it on pool ${b.pool.index + 1} (${esc(b.pool.sym0)}/${esc(b.pool.sym1)}).`;
  }
  return `<div class="card" style="margin-top:18px"><h3 style="margin-top:0">Same hook, two markets</h3>
<p>${sentence} That is the point of Janus: a hook's value depends on the market it meets — here a volatility fee helped where volatility stayed high and hurt where it fell after entry — so test it against real history for your pool before deploying it.</p>
<div class="tw"><table><caption class="cap">CuratedRangeHook vs fixed fee: Δ hedged LP PnL <span class="sr-only">Δ hedged LP PnL of CuratedRangeHook versus FixedFeeHook, full window, per pool and strategy</span></caption><thead><tr><th scope="col">Pool</th>${strategies.map((s) => `<th scope="col" class="num">with ${esc(s)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
<p class="small muted" style="margin-top:8px">Δ ${T("hedged-pnl", "hedged LP PnL")}, full benchmark window, in each pool's quote token. Percentages: ${chip("RATIO")} of the baseline strategy's initial capital. Each pool's hook parameters were derived from that pool's own pre-benchmark swaps by the same code rules.</p></div>`;
}

const ICONS = {
  download: `<svg class="icon" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><rect class="fl" x="5" y="24" width="30" height="10" rx="3"/><path class="st" d="M20 5v18M13 16l7 7 7-7"/></svg>`,
  rebuild: `<svg class="icon" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><rect class="fl" x="5" y="25" width="13" height="10" rx="2"/><rect class="fl" x="22" y="25" width="13" height="10" rx="2"/><rect class="fl" x="13.5" y="12" width="13" height="10" rx="2"/><path class="st" d="M20 4v5"/></svg>`,
  prove: `<svg class="icon" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><path class="fl" d="M20 4l13 5v9c0 9-6 15-13 18C13 33 7 27 7 18V9z"/><path class="st" d="M14 20l4 4 8-9"/></svg>`,
  bench: `<svg class="icon" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><path class="st" d="M5 35h30"/><rect class="fl" x="8" y="20" width="6" height="12" rx="1"/><rect class="fl" x="17" y="12" width="6" height="20" rx="1"/><rect class="fl" x="26" y="16" width="6" height="16" rx="1"/></svg>`,
};
const GH_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.34c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.67.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.03 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.66 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0z"/></svg>`;

function howItWorks(): string {
  const steps = [
    ["download", "Download history", `Read every event of a real pool since it was created into a ${T("tape")}, checking every block hash. Read-only: nothing is ever sent to a chain.`],
    ["rebuild", "Rebuild the pool", "Deploy a fresh copy of Uniswap v4's core contract (the PoolManager) on a private local chain and replay the tape one event at a time, in exact on-chain order."],
    ["prove", "Prove the rebuild is exact", `Every swap must come out identical and the pool's state must equal on-chain ${T("checkpoint", "checkpoints")}. No tolerances: one mismatch fails the run.`],
    ["bench", "Benchmark hooks and strategies", `Replay the same tape through ${T("twin", "twin pools")} carrying each hook and an ${T("strategy", "LP strategy")}, then compare each with the fixed-fee ${T("baseline")}.`],
  ] as const;
  return section(
    "how",
    3,
    "How Janus works",
    `<ol class="flow" aria-label="Four steps">${steps
      .map(([icon, title, text], i) => `<li><div class="card">${ICONS[icon]}<div class="step">Step ${i + 1}</div><h3 style="margin:2px 0 6px;font-size:1.02rem">${esc(title)}</h3><p class="small" style="margin:0">${text}</p></div></li>`)
      .join("")}</ol>
<p class="small muted" style="margin-top:16px">Strategies run once per block, after that block's real events, and never see future data. Metrics are computed with exact integer arithmetic and every one carries a label.</p>`,
  );
}

const EVENT_NAMES: Record<string, string> = {
  INIT: "Initialize (pool created)",
  MODIFY: "ModifyLiquidity (liquidity added or removed)",
  SWAP: "Swap",
  DONATE: "Donate",
  PFEE: "ProtocolFeeUpdated",
};

function poolSection(p: PoolData): string {
  const sl = p.slug;
  const k = p.poolKey;
  const ev = p.meta.events;
  const evRows = Object.keys(EVENT_NAMES)
    .map((e) => `<tr><td>${esc(EVENT_NAMES[e] ?? e)}</td><td class="num">${chk(`ev.${sl}.${e}`, "int", fmtInt(ev[e] ?? 0))}</td></tr>`)
    .join("");
  const span = BigInt(p.meta.toBlock) - BigInt(p.meta.fromBlock);
  const pc = p.priceChange;
  const pcText = `${chk(`pc.${sl}`, "pct", fmtPct(pc.num, pc.den, { signed: true, dp: 1 }))}%`;
  const roleBox =
    p.role === "main"
      ? `<div class="callout"><strong>The main case.</strong> An ordinary hookless pool with ${chk(`ev.${sl}.MODIFY.r`, "int", fmtInt(ev["MODIFY"] ?? 0))} liquidity changes and ${chk(`ev.${sl}.SWAP.r`, "int", fmtInt(ev["SWAP"] ?? 0))} swaps over its whole life. Read its results first.</div>`
      : `<div class="callout warn"><strong>Read this pool as a stress test, not a typical market.</strong> It is a freshly launched memecoin pair (${esc(p.sym1)} is not a well-known token); all of its liquidity is ${p.modifyCount === 1 ? "a single LP position" : `${fmtInt(p.modifyCount)} liquidity events`} (${chk(`ev.${sl}.MODIFY.r`, "int", fmtInt(ev["MODIFY"] ?? 0))} liquidity event${(ev["MODIFY"] ?? 0) === 1 ? "" : "s"} on the tape), and its price changed by ${pcText} over the tape. It is here because it is the only pool in reach with swaps under a real ${T("protocol-fee")}, which lets Janus prove protocol-fee replay on real data. Its LP-strategy numbers say little about other pools.</div>`;
  return section(
    "pool",
    4,
    "The pool",
    `${roleBox}<dl class="kv">
<dt>Pair</dt><dd>${xlink(p, "token", k.currency0, esc(p.sym0))} / ${xlink(p, "token", k.currency1, esc(p.sym1))} <span class="muted small">(price is quoted in ${esc(p.sym1)} per ${esc(p.sym0)})</span></dd>
<dt>Chain</dt><dd>${esc(p.chain.label)} (chain id ${chk(`chain.${sl}`, "int", String(p.chain.chainId))}); explorer: <a href="${esc(p.chain.explorer)}" rel="noopener">${esc(p.chain.explorerName)}</a></dd>
<dt>Pool ID</dt><dd><code>${esc(p.poolId)}</code> ${copyBtn(p.poolId)}</dd>
<dt>${T("fee-tier", "Fee tier")}</dt><dd>${chk(`fee.${sl}`, "int", fmtInt(k.fee))} ${T("pip", "pips")} = ${esc(feePct(BigInt(k.fee)))}, static</dd>
<dt>${T("tick", "Tick")} spacing</dt><dd>${chk(`tsp.${sl}`, "int", fmtInt(k.tickSpacing))}</dd>
<dt>Hook on the real pool</dt><dd>none (<code>${esc(shortHash(k.hooks, 4, 4))}</code>): a plain pool, which is what makes an exact rebuild possible</dd>
<dt>Created</dt><dd>Initialize at block ${xlink(p, "block", p.init.bn, chk(`init.${sl}`, "int", fmtInt(p.init.bn)))}, transaction ${xlink(p, "tx", p.init.tx)}</dd>
<dt>History (${T("tape")})</dt><dd>blocks ${chk(`from.${sl}`, "int", fmtInt(p.meta.fromBlock))} → ${chk(`to.${sl}`, "int", fmtInt(p.meta.toBlock))} (${fmtInt(span)} blocks; ${esc(fmtDuration(p.lastTs - p.firstTs))} from first to last event, by block timestamps)</dd>
<dt>Price over the tape</dt><dd>${pcText} from creation to the last swap (tick ${fmtInt(p.init.tick)} → ${fmtInt(p.lastTick)})</dd>
<dt>Benchmark window</dt><dd>blocks ${chk(`bf.${sl}`, "int", fmtInt(p.benchFrom))} → ${fmtInt(p.tearsheet.tape.toBlock)} (the second half of the tape; the first half calibrates the hooks' parameters)</dd>
<dt>Tape hash</dt><dd><code>${esc(shortHash(p.meta.tapeHash, 10, 8))}</code> ${copyBtn(p.meta.tapeHash)}</dd>
</dl>
<h3>Events on the tape</h3><div class="tw"><table><caption class="sr-only">Event counts by type</caption><thead><tr><th scope="col">Event</th><th scope="col" class="num">Count</th></tr></thead><tbody>${evRows}<tr><td><strong>Total</strong></td><td class="num"><strong>${chk(`ev.${sl}.total`, "int", fmtInt(ev["total"] ?? 0))}</strong></td></tr></tbody></table></div>`,
  );
}

const MODES: [string, string][] = [
  ["EXACT_IN", "Replayed as “sell exactly this amount” (the historical input) — every output matched."],
  ["EXACT_OUT", "Replayed as “buy exactly this amount”: used only when exact-input replay is off by rounding."],
  ["LIMIT", "Replayed as “trade until this price”, for swaps that stopped at a price limit."],
  ["ZERO_MOVE", "A swap that moved nothing, reproduced as a no-op."],
  ["FAIL", "Not reproducible exactly in any mode. Janus allows no tolerance, so any failure would be counted here."],
];

function calibrationSection(p: PoolData): string {
  const sl = p.slug;
  const c = p.calibration;
  const total = BigInt(c.swaps);
  const hist = MODES.map(([m, expl]) => {
    const n = BigInt(c.modeHistogram[m] ?? "0");
    const w = total > 0n ? Number((n * 10_000n) / total) / 100 : 0;
    return `<div class="hrow${n === 0n ? " zero" : ""}"><span class="mode">${esc(m)}</span><span class="bar" aria-hidden="true"><i style="width:${w.toFixed(2)}%"></i></span><span class="num">${chk(`cal.${sl}.mode.${m}`, "int", fmtInt(n))}</span><span class="expl">${esc(expl)}</span></div>`;
  }).join("");
  const cpRows = p.checkpointRows
    .map(
      (r) =>
        `<tr><td class="num">${xlink(p, "block", r.block, fmtInt(r.block))}</td><td>${r.match ? '<span class="pos">✓ match</span>' : '<span class="neg">✗ mismatch</span>'}</td><td class="num">${fmtInt(r.globals)} / ${fmtInt(r.ticks)} / ${fmtInt(r.words)} / ${fmtInt(r.positions)}</td><td class="num">${r.items.ticks} / ${r.items.words} / ${r.items.positions}</td><td>${r.sqrtEqual ? "equal" : "differs"}</td><td>${r.liqEqual ? "equal" : "differs"}</td></tr>`,
    )
    .join("");
  const items = p.checkpointItems;
  const tw = p.twinSummary;
  const twin = tw
    ? `<div class="callout ok"><h3 style="font-size:1.02rem">The FixedFeeHook equivalence check</h3><p style="margin:0">A ${T("twin", "twin pool")} with dynamic fees and <strong>FixedFeeHook</strong> charging the historical fee replays ${chk(`twin.${sl}.match`, "int", fmtInt(tw["swapMatch"] ?? "0"))} / ${chk(`twin.${sl}.swaps`, "int", fmtInt(tw["swaps"] ?? "0"))} swaps identically, matches ${fmtInt(tw["checkpoints"] ?? "0")} checkpoints with ${chk(`twin.${sl}.cpMismatch`, "int", fmtInt(tw["checkpointMismatches"] ?? "0"))} mismatches, and ends with ${tw["rawHash"] === c.rawHash ? "<strong>the same hash</strong> as the hookless rebuild" : "a <strong>different hash</strong> from the hookless rebuild"} (<code>${chk(`twin.${sl}.rawHashShort`, "hash", shortHash(tw["rawHash"] ?? ""))}</code>). So the harness itself changes nothing: any difference in section 7 comes from the hook or the strategy, not from Janus.</p></div>`
    : "";
  const pf = p.pfProof;
  const pfBox = pf
    ? `<div class="callout" style="border-left-width:6px"><h3 style="font-size:1.08rem">Protocol-fee proof on real data</h3>
<p>At tape event #${chk(`pf.${sl}.eventIndex`, "int", fmtInt(pf.pfEventIndex))} (block ${xlink(p, "block", pf.pfBlock, chk(`pf.${sl}.block`, "int", fmtInt(pf.pfBlock)))}) Uniswap governance switched on a ${T("protocol-fee")} for this pool: <code>0x${esc(BigInt(pf.pf).toString(16).padStart(6, "0"))}</code>, i.e. ${chk(`pf.${sl}.z`, "int", fmtInt(pf.zeroForOneFee))} pips when selling ${esc(p.sym0)} and ${chk(`pf.${sl}.o`, "int", fmtInt(pf.oneForZeroFee))} pips when selling ${esc(p.sym1)}.</p>
<div class="grid3 proof" style="margin:12px 0"><div class="card"><div class="big">${chk(`pf.${sl}.underPf`, "int", fmtInt(pf.underPf))}</div><div class="what">swaps under a non-zero protocol fee</div><div class="how">${chk(`pf.${sl}.zf`, "int", fmtInt(pf.zeroForOne))} selling ${esc(p.sym0)}, ${chk(`pf.${sl}.of`, "int", fmtInt(pf.oneForZero))} selling ${esc(p.sym1)}; ${chk(`pf.${sl}.before`, "int", fmtInt(pf.swapsBefore))} swaps ran before it was set.</div></div>
<div class="card"><div class="big">${chk(`pf.${sl}.matching`, "int", fmtInt(pf.matchingCombined))} / ${fmtInt(pf.underPf)}</div><div class="what">fee fields = the combined fee</div><div class="how">Each Swap event's fee equals protocol + LP − protocol × LP / 1,000,000 = ${pf.combinedFees.map((f) => chk(`pf.${sl}.combined`, "int", fmtInt(f))).join(", ")} pips (LP fee ${fmtInt(pf.lpFee)}).</div></div>
<div class="card"><div class="big">${chk(`pf.${sl}.feeFails`, "int", fmtInt(p.calibSummary["fail_fee"] ?? "0"))}</div><div class="what">fee mismatches in the rebuild</div><div class="how">Janus replays the ProtocolFeeUpdated event and reproduces every one of these swaps exactly, fee field included; checkpoints compare the stored protocol fee too.</div></div></div>
<p class="small muted" style="margin:0">Before this pool, protocol-fee replay was proven only by synthetic tests. The combined-fee rule is Uniswap v4-core's own (<code>Pool.sol</code>, <code>ProtocolFeeLibrary.calculateSwapFee</code>).</p></div>`
    : "";
  return section(
    "calibration",
    5,
    "Calibration proof",
    `<p>Before benchmarking anything, Janus must show its rebuild of the real pool is exact. It replays every historical event on a fresh local Uniswap v4 and classifies how each swap was reproduced.</p>
${pfBox}
<h3>How each of the ${chk(`cal.${sl}.swaps2`, "int", fmtInt(c.swaps))} swaps was reproduced</h3><div class="card"><div class="hist-rows" role="list">${hist}</div></div>
<h3>Checkpoints: the rebuilt state against the chain</h3><p>At ${fmtInt(c.checkpointsCompared)} blocks the real pool's state was read from the chain (price, liquidity, fee growth, ${chk(`cpi.${sl}.ticks`, "int", fmtInt(items.ticks))} tick records, ${chk(`cpi.${sl}.words`, "int", fmtInt(items.words))} tick-bitmap words and ${chk(`cpi.${sl}.positions`, "int", fmtInt(items.positions))} positions in total). The rebuild matched ${chk(`cal.${sl}.cpMatched2`, "int", fmtInt(c.checkpoints.filter((x) => x.match).length))} of them with ${chk(`cal.${sl}.cpMismatches`, "int", fmtInt(c.checkpointMismatches))} mismatched fields.</p>
<details><summary>Show all ${fmtInt(c.checkpointsCompared)} checkpoints</summary><div class="tw"><table><caption class="sr-only">Checkpoint comparison</caption><thead><tr><th scope="col" class="num">Block</th><th scope="col">Result</th><th scope="col" class="num">Mismatches: globals / ticks / words / positions</th><th scope="col" class="num">Compared: ticks / words / positions</th><th scope="col">${T("sqrtpricex96", "sqrtPriceX96")}</th><th scope="col">Liquidity</th></tr></thead><tbody>${cpRows}</tbody></table></div></details>
${twin}
<p><strong>Why this matters:</strong> if the rebuild were even slightly off, every benchmark number would carry that error. Because it is exact, differences between runs can only come from the hook and the strategy being tested.</p>`,
  );
}

const FLAG_NAMES: [number, string][] = [
  [13, "before initialize"],
  [12, "after initialize"],
  [11, "before add liquidity"],
  [10, "after add liquidity"],
  [9, "before remove liquidity"],
  [8, "after remove liquidity"],
  [7, "before swap"],
  [6, "after swap"],
  [5, "before donate"],
  [4, "after donate"],
  [3, "before swap returns delta"],
  [2, "after swap returns delta"],
  [1, "after add liquidity returns delta"],
  [0, "after remove liquidity returns delta"],
]; // lib/v4-core/src/libraries/Hooks.sol:28-46

const HOOK_INFO: Record<string, { what: string; names: string[] }> = {
  FixedFeeHook: { what: "Charges exactly the fee the real pool charged, on every swap. It is the baseline: alone, it reproduces history exactly.", names: ["PoolManager", "fee (pips)", "routers allowed to add liquidity"] },
  CuratedRangeHook: { what: "A volatility fee: raises the fee when the price has recently been jumpy and lowers it when calm, and only lets approved routers add liquidity.", names: ["PoolManager", "curator", "base fee (pips)", "minimum fee (pips)", "maximum fee (pips)", "k: fee change in pips per unit of volatility", "volatility smoothing α, in basis points (100 = 1%)", "volatility reference (the fee equals the base fee here)", "routers allowed to add liquidity"] },
  StepFeeHook: { what: "Charges a lower fee while the price is below a chosen tick and a higher fee above it. It was added through config only, as a bring-your-own-hook example.", names: ["PoolManager", "boundary tick", "fee below (pips)", "fee at or above (pips)"] },
};
const STRATEGY_INFO: Record<string, (p: Record<string, string>) => string> = {
  StaticRange: (q) => `Places one position ${q["width"] ?? "?"} ticks wide around the entry price and never moves it.`,
  BandRebalance: (q) => `Places a position ${q["width"] ?? "?"} ticks wide and re-centres it when the price comes within ${q["margin"] ?? "?"} ticks of an edge, at most once every ${q["cooldown"] ?? "?"} blocks. It never swaps, so re-centring can leave capital idle.`,
};
const PLACEHOLDER: Record<string, string> = { $manager: "filled in at deploy", $curator: "the harness (curator)", $routers: "background + strategy routers", $backgroundRouter: "background router", $strategyRouter: "strategy router" };

function paramValue(name: string, v: string): string {
  if (PLACEHOLDER[v]) return esc(PLACEHOLDER[v] as string);
  if (/\(pips\)/.test(name) && /^\d+$/.test(v)) return `${esc(fmtInt(v))} (${esc(feePct(BigInt(v)))})`;
  if (/^-?\d+$/.test(v)) return esc(fmtInt(v));
  return esc(v);
}

function contenders(p: PoolData): string {
  const hooks = new Map<string, RunData>();
  const strats = new Map<string, RunData>();
  for (const r of p.runs) {
    if (!hooks.has(r.hook)) hooks.set(r.hook, r);
    if (!strats.has(r.strategy)) strats.set(r.strategy, r);
  }
  const hookCards = [...hooks.values()]
    .map((r) => {
      const h = r.ts.hook;
      const info = HOOK_INFO[h.name];
      const flags = parseInt(h.permissions, 16);
      const on = FLAG_NAMES.filter(([b]) => (flags >> b) & 1).map(([, n]) => `<li>${esc(n)}</li>`).join("");
      const params = h.constructorArgs.values.map((v, i) => `<dt>${esc(info?.names[i] ?? `arg ${i} (${h.constructorArgs.types[i] ?? ""})`)}</dt><dd>${paramValue(info?.names[i] ?? "", v)}</dd>`).join("");
      const used = p.runs.filter((x) => x.hook === h.name).map((x) => x.strategy).join(", ");
      return `<div class="card ccard"><h4>${swatch(h.name, "StaticRange")}${esc(h.name)} ${h.name === "FixedFeeHook" ? '<span class="badge base">baseline</span>' : '<span class="badge">candidate</span>'}</h4>
<p class="small" style="margin:6px 0 0">${esc(info?.what ?? "A hook configured in janus.config.json.")}</p>
<p class="small muted" style="margin:6px 0 0">Runs with: ${esc(used)}.</p>
<dl class="kv params">${params}</dl>
<p class="small" style="margin:10px 0 0">Permissions <code>${esc(h.permissions)}</code> — the hook is called:</p><ul class="flags">${on}</ul>
<div class="hashline"><span class="muted">Runtime codehash</span> <code title="${esc(h.runtimeCodehash)}">${esc(shortHash(h.runtimeCodehash))}</code>${copyBtn(h.runtimeCodehash)}</div></div>`;
    })
    .join("");
  const stratCards = [...strats.values()]
    .map((r) => {
      const s = r.ts.strategy;
      const params = Object.entries(s.params).map(([k, v]) => `<dt>${esc(k)}${k === "cooldown" ? " (blocks)" : " (ticks)"}</dt><dd>${esc(fmtInt(v))}</dd>`).join("");
      const desc = STRATEGY_INFO[s.name]?.(s.params) ?? "An LP strategy.";
      return `<div class="card ccard"><h4>${strategySwatch(s.name)}${esc(s.name)} <span class="badge">LP strategy</span></h4><p class="small" style="margin:6px 0 0">${esc(desc)}</p><dl class="kv params">${params}</dl>
<div class="hashline"><span class="muted">Runtime codehash</span> <code title="${esc(s.runtimeCodehash)}">${esc(shortHash(s.runtimeCodehash))}</code>${copyBtn(s.runtimeCodehash)}</div></div>`;
    })
    .join("");
  const legend = p.runs.map((r) => `<li>${swatch(r.hook, r.strategy)}<span>${esc(runName(r))}</span> <code class="small">${esc(r.id)}</code></li>`).join("");
  return section(
    "contenders",
    6,
    "The contenders",
    `<p>Each benchmark run pairs one ${T("hook")} with one ${T("strategy", "LP strategy")}. Every candidate hook is compared with FixedFeeHook running the same strategy. Colours mark the hook, line style the strategy (solid = StaticRange, dashed = BandRebalance), and marker shapes the hook again — the same in every chart. Each card ends with the runtime codehash: the hash of the exact compiled code that was benchmarked, also recorded in the tearsheet.</p>
<ul class="legend" style="margin-bottom:16px" aria-label="Runs on this pool">${legend}</ul>
<h3>Hooks</h3><div class="grid2">${hookCards}</div>
<h3>LP strategies</h3><div class="grid2">${stratCards}</div>
<p class="small muted" style="margin-top:12px">The benchmarked LP starts with ${T("lp", "liquidity")} equal to ${chk(`budget.${p.slug}`, "bps", fmtBps(String(p.results.config["budgetBps"] ?? "0"), 0))}% of the pool's active liquidity at entry. Hook parameters for each pool were derived from that pool's own swaps before the benchmark window, by code (ADR-016, ADR-027).</p>`,
  );
}

function decompRows(p: PoolData, h: Headline, cap: bigint): string {
  const k = `${p.slug}.${h.candidate}.${h.segment}`;
  const dF = BigInt(h.decomposition["dFees"]?.value ?? "0");
  const dL = BigInt(h.decomposition["dLvrProxy"]?.value ?? "0");
  const net = BigInt(h.deltaHedgedLpPnl.value);
  const parts: [string, string, bigint, string, string][] = [
    ["Δ fees earned", "dFees", dF, dF >= 0n ? "pos" : "neg", "More fees is better."],
    ["− Δ LVR proxy", "mdLvr", -dL, -dL >= 0n ? "pos" : "neg", "Shown with a minus: a higher LVR proxy lowers hedged PnL."],
    ["= Δ hedged PnL", "net", net, "net", ""],
  ];
  const max = parts.reduce((m, [, , v]) => (v < 0n ? (-v > m ? -v : m) : v > m ? v : m), 1n);
  return parts
    .map(([label, key, v, cls, tip]) => {
      const w = Number(((v < 0n ? -v : v) * 5000n) / max) / 100; // % of half width
      const left = v < 0n ? 50 - w : 50;
      const valKey = key === "mdLvr" ? `d.${k}.dLvrProxyNeg` : key === "net" ? `d.${k}.hedged2` : `d.${k}.${key}`;
      const pctKey = key === "mdLvr" ? `dp.${k}.dLvrProxyNeg` : key === "net" ? `dp.${k}.hedged2` : `dp.${k}.${key}`;
      return `<div class="drow"${tip ? ` title="${esc(tip)}"` : ""}><span>${esc(label)}</span><span class="dbar" aria-hidden="true"><span class="axis"></span><span class="fill ${cls}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%"></span></span><span class="dval"><span class="${signCls(v)}">${tokSpan(valKey, v, true)} ${esc(p.sym1)}</span><span class="pct">${pctSpan(pctKey, v, cap)}</span></span></div>`;
    })
    .join("");
}

function resultsSection(p: PoolData): string {
  const sl = p.slug;
  const segs = p.segments;
  const w = p.withdrawal;
  const wBox = w
    ? `<div class="callout warn"><h3 style="font-size:1.02rem">The whale-withdrawal event</h3><p style="margin:0">At block ${xlink(p, "block", w.block, chk(`w.${sl}`, "int", fmtInt(w.block)))}${w.tx ? ` (${xlink(p, "tx", w.tx, "transaction")})` : ""} the pool's dominant liquidity provider withdrew its position. In the twin, the benchmarked strategy went from ${chk(`wb.${sl}`, "bps", fmtBps(w.shareBeforeBps, 0))}% to ${chk(`wa.${sl}`, "bps", fmtBps(w.shareAfterBps, 0))}% of the pool's active liquidity at that moment. From then on the strategy is nearly the whole pool, so every fee and every arbitrage trade lands on it — and with ${T("order-flow-fixed", "order flow fixed")} the price barely moves. That is why most of the difference between hooks comes after this block, and why results are shown for both segments. Treat the "after" segment as a stress regime, not normal market conditions.</p></div>`
    : `<p class="small muted">This pool has no comparable liquidity withdrawal, so results cover one window: blocks ${fmtInt(p.benchFrom)} → ${fmtInt(p.tearsheet.tape.toBlock)}.</p>`;
  const cards = candidates(p)
    .map((cand) => {
      const c = runById(p, cand);
      const full = headlineOf(p, cand, "full");
      if (!full) return "";
      const b = runById(p, full.baseline);
      const cap = b.capital;
      const panels = segs
        .map((seg) => {
          const h = headlineOf(p, cand, seg);
          if (!h) return "";
          const k = `${sl}.${cand}.${seg}`;
          const v = BigInt(h.deltaHedgedLpPnl.value);
          const dGas = BigInt(h.decomposition["dGas"]?.value ?? "0");
          const dReb = BigInt(h.decomposition["dRebalanceCost"]?.value ?? "0");
          const dRev = BigInt(h.decomposition["dRevertRate"]?.value ?? "0");
          return `<div class="panel" data-label="${esc(segLabel(seg))}"><h3 class="panel-title">${esc(segLabel(seg))}</h3>
<div class="hl-big ${signCls(v)}">${tokSpan(`d.${k}.hedged`, v, true)}<span class="u">${esc(p.sym1)}</span></div>
<div class="hl-pct">Δ ${T("hedged-pnl", "hedged LP PnL")} vs baseline · ${pctSpan(`dp.${k}.hedged`, v, cap)} of initial capital ${chip(h.deltaHedgedLpPnl.label)} ${chip("RATIO")}</div>
<div class="decomp" aria-label="Decomposition">${decompRows(p, h, cap)}</div>
<div class="facts"><span class="fact">Δ swap gas: ${chk(`d.${k}.dGas`, "int", fmtInt(dGas, { signed: true }))} gas ${chip(h.decomposition["dGas"]?.label ?? "EXACT")}</span><span class="fact">Δ rebalance cost: ${chk(`d.${k}.dRebalanceCost`, "int", fmtInt(dReb, { signed: true }))} gas</span><span class="fact">Δ revert rate: ${chk(`d.${k}.dRevertRate`, "int", fmtInt(dRev, { signed: true }))} per million blocks</span></div></div>`;
        })
        .join("");
      return `<div class="card hl-card"><div class="who">${swatch(c.hook, c.strategy)} ${esc(runName(c))} <span class="vs">vs ${esc(runName(b))}</span></div>
<div class="tabs" data-label="Segment for ${esc(runName(c))}">${panels}</div>
<p class="verdict">${verdict(p, cand)}</p></div>`;
    })
    .join("");
  return section(
    "results",
    7,
    "Results",
    `<p>Δ (“delta”) means the difference from the baseline. For each candidate hook: how much more (or less) ${T("hedged-pnl", "hedged LP PnL")} the LP strategy kept than with the fixed-fee ${T("baseline")}, in ${esc(p.sym1)} at the real pool's price. The bars split it into the change in fees earned and the change in the ${T("lvr", "LVR proxy")}. Gas is shown separately in gas units: it is not priced in tokens.</p>
${wBox}<div class="headline">${cards}</div>`,
  );
}

/* ---------------------------------------------------------------- charts */

interface Figure {
  id: string;
  title: string;
  data: ChartData;
  kind: AxisKind;
  unit: string;
  summary: string;
  howto: string;
  height?: number;
}

function chartFigure(p: PoolData, f: Figure, out: Record<string, unknown>): string {
  const sumId = `sum-${f.id}`;
  const styleOf = (s: { key: string; hook: string; strategy: string }) => (s.key === "historical" ? null : runStyle(s.hook, s.strategy));
  const marker = p.withdrawal ? { x: Number(p.withdrawal.block), label: "whale withdrawal" } : undefined;
  const { svg, geo } = lineChart(f.data, { id: f.id, label: f.title, kind: f.kind, unit: f.unit, summaryId: sumId, height: f.height, ...(marker ? { marker } : {}) }, styleOf);
  const g: ChartGeo = geo;
  out[f.id] = { x: f.data.x, s: f.data.series.map((s) => ({ k: s.key, n: s.key === "historical" ? "historical (real)" : runName(s), y: s.y })), g, f: f.kind, u: f.unit };
  const legend = f.data.series
    .map((s) => `<li data-k="${esc(s.key)}">${s.key === "historical" ? swatch("", "", true) : swatch(s.hook, s.strategy)}<span>${esc(s.key === "historical" ? s.name : `${runName(s)}`)}</span></li>`)
    .join("");
  return `<figure class="card chart" id="${esc(f.id)}"><h3>${esc(f.title)}</h3><p class="small muted" style="margin:0">${esc(f.unit)}</p>
<div class="chart-scroll"><div class="chart-box">${svg}</div></div>
<ul class="legend" aria-label="Series (activate to show or hide)">${legend}</ul>
<p class="chart-summary" id="${sumId}">${f.summary}</p>
<p class="howto"><b>How to read this chart:</b> ${f.howto}${p.withdrawal ? " The red dashed line marks the whale withdrawal." : ""} With JavaScript, hover or focus the chart and use the arrow keys to read values; click legend entries to hide runs.</p>
<p class="live sr-only" aria-live="polite"></p></figure>`;
}

function chartsSection(p: PoolData, out: Record<string, unknown>): string {
  const sl = p.slug;
  const fin = p.finals;
  const fmtF = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)} million` : v >= 100 ? v.toFixed(1) : v.toFixed(3));
  const first = p.runs[0];
  const f0 = first ? fin[first.id] : undefined;
  const ends = p.runs.map((r) => fin[r.id]?.priceLast ?? 0);
  const priceSum = f0
    ? `The real pool's price went from ${esc(fmtF(f0.histFirst))} to ${esc(fmtF(f0.histLast))} ${esc(p.sym1)} per ${esc(p.sym0)} over the benchmark window; the twins end between ${esc(fmtF(Math.min(...ends)))} and ${esc(fmtF(Math.max(...ends)))}.`
    : "";
  const rebal = p.runs.map((r) => `${esc(r.id)}: ${chk(`m.${sl}.${r.id}.full.rebalances.c`, "int", fmtInt(mv(r, "full", "rebalances")))}`).join(", ");
  const feeEnds = p.runs.map((r) => `${esc(r.id)} ${tokSpan(`cf.${sl}.${r.id}`, fin[r.id]?.fees ?? 0n)}`).join(", ");
  const trades = p.runs.map((r) => `${esc(r.id)} ${chk(`ca.${sl}.${r.id}`, "int", fmtInt(fin[r.id]?.arbTrades ?? 0n))}`).join(", ");
  const vol = p.runs.map((r) => `${esc(r.id)} ${tokSpan(`cv.${sl}.${r.id}`, fin[r.id]?.arbVolume ?? 0n)}`).join(", ");
  const prof = p.runs.map((r) => `${esc(r.id)} ${tokSpan(`cp.${sl}.${r.id}`, fin[r.id]?.arbProfit ?? 0n)}`).join(", ");
  const figs: Figure[] = [
    {
      id: `${sl}-price`,
      title: "Twin prices vs the real pool's price",
      data: p.charts.price,
      kind: "price",
      unit: `${p.sym1} per ${p.sym0}`,
      summary: priceSum,
      howto: `The wide pale band is the real pool's price; each thin line is one twin. Lines on top of the band mean the ${T("anchored", "anchoring arbitrageur")} kept the twin close to the real price, so runs are compared on the same market.`,
    },
    {
      id: `${sl}-liquidity`,
      title: "The LP strategy's liquidity",
      data: p.charts.liquidity,
      kind: "sci",
      unit: "Uniswap liquidity units (L)",
      summary: `Rebalances over the window — ${rebal}.`,
      howto: "A flat line means the position never moved (StaticRange). Each step is a BandRebalance re-centring: its liquidity changes because the same tokens are spread over a new range.",
    },
    {
      id: `${sl}-fees`,
      title: "Cumulative fees earned by the LP strategy",
      data: p.charts.fees,
      kind: "tok",
      unit: `${p.sym1} (each block's fees valued at that block's real price)`,
      summary: `Totals at the end (${esc(p.sym1)}): ${feeEnds}. These equal the “LP fees (valued)” row of the metrics table.`,
      howto: "Steeper means faster fee income. Compare a candidate hook's line with the baseline line of the same style (solid with solid, dashed with dashed).",
    },
    {
      id: `${sl}-arbtrades`,
      title: "Arbitrage trades (cumulative)",
      data: p.charts.arbTrades,
      kind: "int",
      unit: "count of blocks with an arbitrage trade",
      height: 230,
      summary: `Totals: ${trades}.`,
      howto: `Each arbitrage trade pulls a twin back to the edge of its ${T("arbitrage-band")}. A higher fee widens the band, so there are fewer but larger trades.`,
    },
    {
      id: `${sl}-arbvolume`,
      title: "Arbitrage volume (cumulative)",
      data: p.charts.arbVolume,
      kind: "tok",
      unit: `${p.sym1}: the ${p.sym0} side of each trade, valued at the real price`,
      height: 230,
      summary: `Totals (${esc(p.sym1)}): ${vol}.`,
      howto: "How much the arbitrageur traded against each twin. More volume means more repricing of the LP's position.",
    },
    {
      id: `${sl}-arbprofit`,
      title: "Arbitrageur net profit (cumulative)",
      data: p.charts.arbProfit,
      kind: "tok",
      unit: `${p.sym1} at the real price, after the fees it paid`,
      height: 230,
      summary: `Totals (${esc(p.sym1)}): ${prof}. These equal the diagnostic “arbitrageur net profit” in the metrics table.`,
      howto: `The arbitrageur's net profit is not the LP's loss: the LP's loss is this profit plus the fees the arbitrageur paid (section 10). A higher fee lowers this line but can raise the ${T("lvr", "LVR proxy")}.`,
    },
  ];
  const [a, b, c, ...arb] = figs;
  const html = [a, b, c].map((f) => (f ? chartFigure(p, f, out) : "")).join("");
  return section(
    "charts",
    8,
    "Charts",
    `<p>All charts cover the benchmark window (blocks ${fmtInt(p.benchFrom)} → ${fmtInt(p.tearsheet.tape.toBlock)}). Each run keeps the same colour, line style and marker everywhere. Lines are drawn from up to 360 evenly spaced blocks per run; totals in the text are exact.</p>${html}
<h3>Arbitrage activity</h3><div class="panels">${arb.map((f) => chartFigure(p, f, out)).join("")}</div>`,
  );
}

/* ---------------------------------------------------------------- metrics */

const METRIC_NAMES: Record<string, [string, string]> = {
  lpFees0: ["LP fees collected, token0", "raw amount"],
  lpFees1: ["LP fees collected, token1", "raw amount"],
  lpFeesValue: ["LP fees (valued)", "each block's fees at that block's price"],
  netLpPnl: ["Net LP PnL", "end wealth − starting capital, at the end price"],
  ilVsHodl: ["IL vs HODL", "holding the start tokens − position value"],
  lvrProxy: ["LVR proxy", "LPs' loss to repricing vs the real price"],
  hedgedLpPnl: ["Hedged LP PnL", "fees − LVR proxy (the headline input)"],
  timeInRangeBps: ["Time in range", "share of blocks the position earned fees"],
  missedFeesValue: ["Missed fees", "upper bound while out of range"],
  rebalances: ["Rebalances", "position re-centrings"],
  rebalanceGas: ["Rebalance gas", "local EVM"],
  rebalanceCostWei: ["Rebalance cost", "gas × assumed gas price"],
  idleShareAvgBps: ["Idle capital", "average share not in the position"],
  idleEnd0: ["Idle at end, token0", "raw amount"],
  idleEnd1: ["Idle at end, token1", "raw amount"],
  swapGas: ["Swap gas", "hook + swap gas, local EVM"],
  revertsPerBlock_e6: ["Reverts", "per million blocks"],
  blocks: ["Blocks", "in the segment"],
  markout_1b: ["Markout, 1 block", "LP trades valued 1 block later"],
  markout_10b: ["Markout, 10 blocks", "valued 10 blocks later"],
  markout_60b: ["Markout, 60 blocks", "valued 60 blocks later"],
  lvrFromHistoricalTrades: ["LVR from historical trades", "part of the LVR proxy"],
  lvrFromArbitrage: ["LVR from arbitrage", "part of the LVR proxy"],
  lvrFromStrategySteps: ["LVR from strategy steps", "part of the LVR proxy"],
  lvrDecompositionResidual: ["Decomposition residual", "integer rounding only"],
  diag_arbProfit: ["Arbitrageur net profit", "diagnostic, never added to LVR"],
  diag_arbTradeBlocks: ["Arbitrage trades", "blocks with an arbitrage trade"],
};
const RAW_AMOUNT = new Set(["lpFees0", "lpFees1", "idleEnd0", "idleEnd1", "lvrDecompositionResidual"]);
const GLOSS_FOR: Record<string, string> = { lvrProxy: "lvr", hedgedLpPnl: "hedged-pnl", ilVsHodl: "il-vs-hodl", markout_1b: "markout", lvrFromArbitrage: "anchored" };

function unitText(p: PoolData, u: string): string {
  if (u.startsWith("token1 wei")) return p.sym1 + (u.includes("integer rounding") ? " (wei)" : "");
  if (u.startsWith("token0 wei")) return p.sym0;
  if (u.startsWith("bps")) return "%";
  return u;
}

function cell(p: PoolData, r: RunData, seg: string, k: string): string {
  const m = metric(r, seg, k);
  if (!m) return `<td class="num">—</td>`;
  const v = BigInt(m.value);
  const key = `m.${p.slug}.${r.id}.${seg}.${k}`;
  if (m.unit.startsWith("token0 wei") || m.unit.startsWith("token1 wei")) {
    const pct = m.unit.startsWith("token1 wei") && !RAW_AMOUNT.has(k) ? `<span class="pct">${pctSpan(`mp.${p.slug}.${r.id}.${seg}.${k}`, v, r.capital, false)}</span>` : "";
    return `<td class="num">${tokSpan(key, v)}${pct}</td>`;
  }
  if (m.unit.startsWith("bps")) return `<td class="num">${chk(key, "bps", fmtBps(v, 1))}%</td>`;
  if (k === "rebalanceCostWei") return `<td class="num">${chk(key, "int", fmtInt(v))}<span class="pct">wei of ETH</span></td>`;
  return `<td class="num">${chk(key, "int", fmtInt(v))}</td>`;
}

function metricsSection(p: PoolData): string {
  const keys = Object.keys(p.runs[0]?.metrics["full"] ?? {});
  const labelsBox = `<div class="grid2" style="margin:12px 0 16px">${(["EXACT", "ESTIMATED", "REANCHORING", "RATIO"] as const)
    .map((l) => `<div class="card" id="label-${l}" style="padding:12px 14px">${chip(l)}<p class="small" style="margin:6px 0 0">${esc((LABEL_TIP[l] ?? "").replace(/^[A-Z]+: (.)/, (_m, c: string) => c.toUpperCase()))}</p></div>`)
    .join("")}</div>`;
  const tables = p.segments
    .map((seg) => {
      const head = p.runs.map((r) => `<th scope="col" class="num"><span class="runhead">${swatch(r.hook, r.strategy)}${esc(r.id)}</span></th>`).join("");
      const rows = keys
        .map((k) => {
          const m = metric(p.runs[0] as RunData, seg, k);
          const [name, sub] = METRIC_NAMES[k] ?? [k, ""];
          const nm = (name ?? k).replace("token0", p.sym0).replace("token1", p.sym1);
          const g = GLOSS_FOR[k];
          return `<tr><th scope="row" class="mname" style="text-transform:none;letter-spacing:0;font-size:.9rem;font-weight:600;background:none;color:var(--text);white-space:normal">${g ? T(g, nm) : esc(nm)}<span class="sub">${esc(sub ?? "")}</span><span class="sub mono">${esc(k)}</span></th><td>${esc(unitText(p, m?.unit ?? ""))}</td><td>${chip(m?.label ?? "EXACT")}</td>${p.runs.map((r) => cell(p, r, seg, k)).join("")}</tr>`;
        })
        .join("");
      return `<div class="panel" data-label="${esc(segLabel(seg))}"><h3 class="panel-title">${esc(segLabel(seg))}</h3><div class="tw"><table class="metrics"><caption class="sr-only">All metrics per run, ${esc(segLabel(seg))}</caption><thead><tr><th scope="col">Metric</th><th scope="col">Unit</th><th scope="col">Label</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
    })
    .join("");
  return section(
    "metrics",
    9,
    "Full metrics",
    `<p>Every metric for every run, exactly as in <code>${esc(p.resultsPath)}</code>, with its unit and label. Token amounts are in ${esc(p.sym1)} at the real pool's price unless the unit says otherwise; small grey percentages are the ${chip("RATIO")} to that run's initial capital (${tokSpan(`cap2.${p.slug}`, p.runs[0]?.capital ?? 0n)} ${esc(p.sym1)} for ${esc(p.runs[0]?.id ?? "")}). Raw per-token amounts are not converted. Segments other than the full window start from the strategy's state at the segment's first block.</p>
${labelsBox}<div class="tabs" data-label="Metrics segment">${tables}</div>`,
  );
}

function accountingSection(p: PoolData): string {
  const sl = p.slug;
  const hasPf = p.runs.some((r) => BigInt(r.identity["arbProtocolFeesPaid"] ?? "0") !== 0n);
  const rows = p.runs
    .map((r) => {
      const i = r.identity;
      const t = (f: string) => {
        const v = BigInt(i[f] ?? "0");
        return `<td class="num">${tokSpan(`id.${sl}.${r.id}.${f}`, v)}<span class="pct">${pctSpan(`idp.${sl}.${r.id}.${f}`, v, r.capital, false)}</span></td>`;
      };
      const n = (f: string) => `<td class="num">${chk(`id.${sl}.${r.id}.${f}`, "int", fmtInt(i[f] ?? "0"))}</td>`;
      return `<tr><th scope="row" style="text-transform:none;letter-spacing:0;font-size:.88rem;background:none;color:var(--text)"><span class="runhead">${swatch(r.hook, r.strategy)}${esc(r.id)}</span></th>${n("arbBlocks")}${n("violations")}${n("maxAbsDustWei")}${t("lpExFeeLoss")}${t("arbNetProfit")}${t("arbFeesPaid")}${hasPf ? t("arbProtocolFeesPaid") : ""}</tr>`;
    })
    .join("");
  const totalViol = p.runs.reduce((s, r) => s + BigInt(r.identity["violations"] ?? "0"), 0n);
  const blocks = p.runs.reduce((s, r) => s + BigInt(r.identity["arbBlocks"] ?? "0"), 0n);
  const maxDust = p.runs.reduce((m, r) => (BigInt(r.identity["maxAbsDustWei"] ?? "0") > m ? BigInt(r.identity["maxAbsDustWei"] ?? "0") : m), 0n);
  return section(
    "accounting",
    10,
    "Accounting check",
    `<div class="grid3 proof"><div class="card"><div class="big">${chk(`idt.${sl}.violations`, "int", fmtInt(totalViol))}</div><div class="what">violations</div><div class="how">across ${chk(`idt.${sl}.blocks`, "int", fmtInt(blocks))} arbitrage blocks in ${p.runs.length} runs</div></div><div class="card"><div class="big">${chk(`idt.${sl}.maxDust`, "int", fmtInt(maxDust))} wei</div><div class="what">largest rounding remainder</div><div class="how">per token, within the stated rounding bound (≤ 9n + 3 wei for n positions)</div></div><div class="card"><div class="big">0 missing</div><div class="what">tokens unaccounted for</div><div class="how">every token is traced to the arbitrageur, the LPs${hasPf ? ", the protocol" : ""} or pool rounding</div></div></div>
<p style="margin-top:16px"><strong>Every token the arbitrageur gained is accounted for exactly.</strong> For each arbitrage trade Janus measures all LPs' holdings and owed fees just before and after it. What the LPs lost (excluding fees) must equal the arbitrageur's net profit plus the fees it paid${hasPf ? " to LPs and to the protocol" : ""} — down to a few wei of rounding. This is what makes the ${T("lvr", "LVR proxy")} trustworthy: it is a measured loss, not a modelled one.</p>
<div class="tw"><table><caption class="sr-only">Arbitrage accounting identity per run, all LPs, full window</caption><thead><tr><th scope="col">Run</th><th scope="col" class="num">Arb blocks</th><th scope="col" class="num">Violations</th><th scope="col" class="num">Max dust (wei)</th><th scope="col" class="num">LP ex-fee loss</th><th scope="col" class="num">Arb net profit</th><th scope="col" class="num">Fees to LPs</th>${hasPf ? '<th scope="col" class="num">Fees to protocol</th>' : ""}</tr></thead><tbody>${rows}</tbody></table></div>
<p class="small muted" style="margin-top:8px">${esc(p.sym1)} at the real pool's price, all LPs (not just the strategy), full window. Loss = net profit + fees${hasPf ? " to LPs + fees to protocol" : ""}, per row, up to rounding. Percentages: ${chip("RATIO")} of that run's initial capital.</p>`,
  );
}

function limitsSection(p: PoolData, pools: PoolData[]): string {
  const band = p.runs.filter((r) => r.strategy === "BandRebalance").map((r) => mv(r, "full", "idleShareAvgBps"));
  const idle = band.length ? `${band.map((b, i) => chk(`idle.${p.slug}.${i}`, "bps", fmtBps(b, 0))).join("% and ")}%` : "";
  const gas = String(p.results.config["gasPriceWei"] ?? "");
  const items: [string, string][] = [
    [`<strong>${T("order-flow-fixed", "Order flow is fixed.")}</strong> Every historical trader is replayed with the same trade size, whatever fee the hook charges.`, "A fee-raising hook looks better here than it would in reality, where some traders would trade less or go elsewhere."],
    [`<strong>${T("anchored", "An anchored arbitrageur is modelled.")}</strong> After each block a modelled arbitrageur trades the twin back to the edge of its ${T("arbitrage-band")} around the real pool's price. Its trades are not historical.`, "Most of the LVR proxy comes from these modelled trades (section 10). Results depend on that model."],
    [`<strong>${T("lvr", "LVR is a proxy")}</strong>, measured against the real pool's own price (label ${chip("REANCHORING")}), not an exchange price. No external price feed is used.`, "Use it as a consistent yardstick for comparing hooks on the same history, not as the true LVR an LP would suffer."],
  ];
  if (p.withdrawal)
    items.push([
      `<strong>One regime dominates.</strong> At block ${fmtInt(p.withdrawal.block)} the dominant LP withdrew; the strategy went from ${fmtBps(p.withdrawal.shareBeforeBps, 0)}% to ${fmtBps(p.withdrawal.shareAfterBps, 0)}% of active liquidity.`,
      "Most differences between hooks come from after that block. Check the “Before withdrawal” tab in section 7 before generalising.",
    ]);
  if (p.role === "stress")
    items.push([
      `<strong>A launch pool, not a typical market.</strong> One LP position, a memecoin pair, and a ${fmtPct(p.priceChange.num, p.priceChange.den, { signed: true, dp: 1 })}% price change over the tape.`,
      "Its replay proofs are strong; its LP-strategy numbers say little about other pools.",
    ]);
  if (idle)
    items.push([`<strong>BandRebalance holds idle capital.</strong> Strategies never swap, so after re-centring part of the capital sits idle (${idle} of its value on average here).`, "BandRebalance earns fees on less capital than StaticRange; compare it with care."]);
  items.push(
    [`<strong>Gas is not priced in tokens.</strong> Gas is reported in local-EVM gas units, relative to the baseline; the gas price (${esc(fmtInt(gas))} wei) is an assumption used only for the rebalance cost.`, "Hedged PnL excludes gas. Check the gas rows yourself, using your chain's gas price."],
    [`<strong>Hook compatibility is limited.</strong> Hooks that return deltas, need hookData or signatures, hold tokens, settle asynchronously or call other protocols are not supported; before/after-initialize, remove-liquidity and donate hooks are untested.`, "Check the compatibility table in the README before benchmarking your hook."],
    [`<strong>One pool, one history at a time.</strong> Each result is a ${T("counterfactual")} on one pool's past.`, pools.length > 1 ? "As the cross-pool summary in section 2 shows, the same hook can help on one pool and hurt on another. Test on the pool you care about." : "Test on the pool you care about; one pool does not generalise."],
  );
  const synth = pools.every((q) => (q.calibration.modeHistogram["LIMIT"] ?? "0") === "0" && (q.calibration.modeHistogram["ZERO_MOVE"] ?? "0") === "0" && (q.meta.events["DONATE"] ?? 0) === 0);
  const pfReal = pools.some((q) => q.pfProof !== null);
  if (synth)
    items.push([
      `<strong>Some paths are proven only on synthetic data.</strong> No real tape here contains LIMIT or ZERO_MOVE swaps or Donate events (section 5); those are covered by synthetic tests only.${pfReal ? " Protocol-fee replay, by contrast, is proven on real data (pool 2)." : ""}`,
      "If your pool uses price-limit swaps or donations, its calibration is the first real test of those paths.",
    ]);
  return section("limits", 11, "Assumptions and limitations", `<p>Read these before quoting any number from this page.</p><ul class="limits">${items.map(([a, b]) => `<li>${a}<span class="mean"><b>What this means for you:</b> ${b}</span></li>`).join("")}</ul>`);
}

function glossarySection(): string {
  return section("glossary", 12, "Glossary", `<dl class="gloss">${GLOSSARY.map((g) => `<div id="g-${g.id}"><dt>${esc(g.term)}</dt><dd>${esc(g.long)}</dd></div>`).join("")}</dl>`);
}

function configPath(p: PoolData): string {
  const paths = Object.keys(p.tearsheet.tool.codeBinding.paths);
  return paths.find((x) => /^janus\..+\.config\.json$/.test(x)) ?? "janus.config.json";
}

function reproduceSection(pools: PoolData[]): string {
  const cmd = (lines: string[]) => {
    const text = lines.join("\n");
    return `<div class="cmd">${copyBtn(text)}<pre><code>${esc(text)}</code></pre></div>`;
  };
  const setup = cmd([
    `git clone ${REPO}.git janus && cd janus`,
    "git submodule update --init --depth 1 lib/forge-std lib/v4-core",
    "git -C lib/v4-core submodule update --init --depth 1 lib/solmate",
    "forge build",
    "forge test --no-match-contract Benchmark",
    "npm ci",
    "npm test",
  ]);
  const perPool = pools
    .map((q) => {
      const cfgPath = configPath(q);
      const lines = [`npm run janus -- tape verify --tape ${q.tapeDir}`, `npm run janus -- calibrate --tape ${q.tapeDir}`, `npm run janus -- benchmark --config ${cfgPath}`];
      const h = q.tearsheet.hashes.canonicalTearsheetHash;
      return `<h3>Pool ${q.index + 1}: ${esc(poolName(q))}</h3>${cmd(lines)}
<dl class="kv small"><dt>Canonical tearsheet hash</dt><dd><code>${chk(`ts.${q.slug}.canonical`, "hash", h)}</code> ${copyBtn(h)}</dd>
<dt>Calibration hash</dt><dd><code>${chk(`cal.${q.slug}.rawHash`, "hash", q.calibration.rawHash)}</code> ${copyBtn(q.calibration.rawHash)}</dd>
<dt>Tape hash</dt><dd><code>${esc(q.meta.tapeHash)}</code> ${copyBtn(q.meta.tapeHash)}</dd></dl>`;
    })
    .join("");
  return section(
    "reproduce",
    13,
    "Reproduce and verify",
    `<p>Everything on this page can be rebuilt from the repository with no RPC access, no keys and no <code>.env</code>: the tapes, checkpoints and calibration inputs are committed. You need Foundry 1.9.0, Node 22.12 or newer, and git. Only three submodules are fetched, which takes about a minute.</p>
<h3>Set up</h3>${setup}${perPool}
<h3>Rebuild this website</h3>${cmd(["npm run janus -- site"])}
<p><strong>What matching hashes prove:</strong> the ${T("canonical-hash")} covers the code (source tree ids and dependency pins), the compiler settings, the ${T("tape")}, the config and every metric, so the same hash on your machine means you ran the same code on the same data and got byte-for-byte the same results.</p>`,
  );
}

function tryHookSection(pools: PoolData[]): string {
  const runs = (pools[0]?.results.config["runs"] ?? []) as { id: string; hook: { name: string } }[];
  const step = runs.find((r) => r.hook.name === "StepFeeHook");
  // arrays of scalars on one line, as in the README
  const snippet = step ? JSON.stringify(step, null, 2).replace(/\[\s*([^\[\]{}]*?)\s*\]/g, (_m, inner: string) => `[${inner.split(/,\s*/).join(", ")}]`) : "";
  return section(
    "try",
    14,
    "Try your own hook",
    `<p>No Janus code changes are needed: a new hook is one Solidity file and one config entry. StepFeeHook is the worked example.</p>
<ol class="limits"><li><strong>Write the hook.</strong> Put it in <code>examples/hooks/</code> (see <a href="${REPO}/blob/main/examples/hooks/StepFeeHook.sol" rel="noopener"><code>StepFeeHook.sol</code></a>). It must work without hookData, must not return deltas and must not hold tokens.</li>
<li><strong>Add a run to the config.</strong> Name the artifact, the permission flags (the hook is deployed at an address with exactly those bits) and the constructor arguments; <code>$manager</code>, <code>$curator</code> and <code>$routers</code> are filled in at deploy time:${step ? `<div class="cmd">${copyBtn(snippet)}<pre><code>${esc(snippet)}</code></pre></div>` : ""}</li>
<li><strong>Run and compare.</strong> Keep a FixedFeeHook run with the same strategy in the config, then run <code>npm run janus -- benchmark --config janus.config.json</code> and <code>npm run janus -- site</code>. Your hook appears in section 7 as a difference from that baseline.</li></ol>
<p>Full instructions: <a href="${REPO}/blob/main/docs/DEVELOPER_GUIDE.md" rel="noopener">docs/DEVELOPER_GUIDE.md</a>.</p>`,
  );
}

function footer(p: PoolData, pools: PoolData[]): string {
  const t = p.tearsheet.tool;
  return `<footer><div class="in"><strong>Janus ${esc(RELEASE)}</strong> — a Foundry library and TypeScript CLI that never sends a transaction.
<dl><dt>Tool version</dt><dd>janus ${esc(t.version)} · ${esc(t.forgeVersion.replace("forge Version: ", "forge "))} · solc ${esc(t.solc)}</dd>
<dt>Uniswap</dt><dd>v4-core ${esc(t.v4CorePin.split("@")[0] ?? "")} (<code>${esc(shortHash(t.v4CorePin.split("@")[1] ?? "", 8, 0).replace("…", ""))}</code>)</dd>
${pools.map((q) => `<dt>Pool ${q.index + 1} code-binding hash</dt><dd><code>${esc(q.tearsheet.hashes.canonicalTearsheetHash)}</code></dd>`).join("")}
<dt>Built from</dt><dd><code>${esc(p.resultsPath)}</code>, <code>${esc(p.tearsheetPath)}</code> and the committed tape, calibration and raw exports, by <code>npm run janus -- site</code></dd>
<dt>Licence</dt><dd>MIT for Janus code. Uniswap v4-core files under BUSL-1.1 are compiled only for local tests; see <a href="${REPO}/blob/main/NOTICE.md" rel="noopener">NOTICE.md</a>.</dd></dl>
<a href="#top">↑ Back to top</a> · <a href="${REPO}" rel="noopener">GitHub</a></div></footer>`;
}

const TOC: [string, string][] = [
  ["start", "Start here"],
  ["how", "How Janus works"],
  ["pool", "The pool"],
  ["calibration", "Calibration proof"],
  ["contenders", "The contenders"],
  ["results", "Results"],
  ["charts", "Charts"],
  ["metrics", "Full metrics"],
  ["accounting", "Accounting check"],
  ["limits", "Assumptions and limitations"],
  ["glossary", "Glossary"],
  ["reproduce", "Reproduce and verify"],
  ["try", "Try your own hook"],
];

const FAVICON = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1f4fd1"/><path d="M11 8v10a5 5 0 0 0 10 0V8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>`);
const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="7" fill="var(--accent)"/><path d="M11 8v10a5 5 0 0 0 10 0V8" fill="none" stroke="var(--surface)" stroke-width="3" stroke-linecap="round"/></svg>`;

export function renderPage(p: PoolData, pools: PoolData[]): string {
  const chartData: Record<string, unknown> = {};
  const body = [
    startHere(p, pools),
    howItWorks(),
    poolSection(p),
    calibrationSection(p),
    contenders(p),
    resultsSection(p),
    chartsSection(p, chartData),
    metricsSection(p),
    accountingSection(p),
    limitsSection(p, pools),
    glossarySection(),
    reproduceSection(pools),
    tryHookSection(pools),
  ].join("\n");
  const tocList = TOC.map(([id, t], i) => `<li><a href="#${id}">${String(i + 2).padStart(2, "0")} · ${esc(t)}</a></li>`).join("");
  const title = `Janus — ${poolName(p)}`;
  const desc = `Janus rebuilds the real Uniswap v4 ${p.sym0}/${p.sym1} pool on ${p.chain.label} exactly and benchmarks hooks and LP strategies on its history.`;
  // the JSON is embedded inline; "<" is escaped so the data can never close the script element
  const json = JSON.stringify(chartData).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="${esc(desc)}">
<title>${esc(title)}</title>
<link rel="icon" href="${esc(FAVICON)}">
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="topbar"><div class="topbar-in"><a class="brand" href="#top">${LOGO}<span>Janus</span></a><span class="small muted pool-label">Pool ${p.index + 1} · ${esc(poolName(p))}</span><span class="spacer"></span>
<div class="toplinks"><details class="toc-mobile"><summary class="btn">Contents</summary><nav class="toc-pop" aria-label="Table of contents (mobile)"><ol>${tocList}</ol></nav></details><a class="btn hide-sm" href="#reproduce">Reproduce</a><button type="button" class="btn" id="theme-toggle" hidden><span class="tl">Theme</span></button></div></div></header>
<div class="wrap"><nav class="toc" aria-label="Table of contents"><p class="toc-h">On this page</p><ol>${tocList}</ol></nav>
<main id="main">
${header(p, pools)}
${body}
</main></div>
${footer(p, pools)}
<script type="application/json" id="janus-charts">${json}</script>
<script>${JS}</script>
</body>
</html>
`;
}

export { E18, MINUS };
