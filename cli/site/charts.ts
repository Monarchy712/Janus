import type { ChartData, ChartSeries } from "./data.js";
import { esc, fmtInt } from "./format.js";

/**
 * Static SVG line charts (ADR-028). Readable without JavaScript; the inline script only adds hover/keyboard
 * tooltips and legend toggles, using the same thinned points embedded as JSON. Runs are distinguished by colour
 * (hook), dash pattern (strategy) and marker shape (hook), never by colour alone.
 */

export interface RunStyle {
  cls: string;
  dash: string;
  marker: "circle" | "square" | "triangle" | "diamond";
}

const HOOK_STYLE: Record<string, { cls: string; marker: RunStyle["marker"] }> = {
  FixedFeeHook: { cls: "c1", marker: "circle" },
  CuratedRangeHook: { cls: "c2", marker: "square" },
  StepFeeHook: { cls: "c3", marker: "triangle" },
};
const STRATEGY_DASH: Record<string, string> = { StaticRange: "", BandRebalance: "7 4" };

export function runStyle(hook: string, strategy: string): RunStyle {
  const h = HOOK_STYLE[hook] ?? { cls: "c4", marker: "diamond" as const };
  return { cls: h.cls, marker: h.marker, dash: STRATEGY_DASH[strategy] ?? "2 3" };
}

export function markerShape(m: RunStyle["marker"], x: number, y: number, r = 3.6): string {
  const f = (v: number) => v.toFixed(1);
  switch (m) {
    case "circle":
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}"/>`;
    case "square":
      return `<rect x="${f(x - r)}" y="${f(y - r)}" width="${f(2 * r)}" height="${f(2 * r)}"/>`;
    case "triangle":
      return `<path d="M${f(x)},${f(y - r * 1.15)}L${f(x + r * 1.1)},${f(y + r * 0.85)}L${f(x - r * 1.1)},${f(y + r * 0.85)}Z"/>`;
    default:
      return `<path d="M${f(x)},${f(y - r * 1.2)}L${f(x + r * 1.2)},${f(y)}L${f(x)},${f(y + r * 1.2)}L${f(x - r * 1.2)},${f(y)}Z"/>`;
  }
}

/** Small inline legend swatch (line + dash + marker) — the same encoding as the chart. */
export function swatch(hook: string, strategy: string, hist = false): string {
  if (hist) return `<svg class="sw" viewBox="0 0 30 12" aria-hidden="true" focusable="false"><line class="hist" x1="1" x2="29" y1="6" y2="6"/></svg>`;
  const s = runStyle(hook, strategy);
  return `<svg class="sw ${s.cls}" viewBox="0 0 30 12" aria-hidden="true" focusable="false"><line class="ln" x1="1" x2="29" y1="6" y2="6"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}/><g class="mk">${markerShape(s.marker, 15, 6, 3.2)}</g></svg>`;
}

/** Strategy-only swatch: neutral colour, the strategy's dash pattern. */
export function strategySwatch(strategy: string): string {
  const dash = STRATEGY_DASH[strategy] ?? "2 3";
  return `<svg class="sw neutral" viewBox="0 0 30 12" aria-hidden="true" focusable="false"><line class="ln" x1="1" x2="29" y1="6" y2="6"${dash ? ` stroke-dasharray="${dash}"` : ""}/></svg>`;
}

export type AxisKind = "price" | "sci" | "tok" | "int";

/** Axis/tooltip number format; mirrored in the inline script (assets.ts fmtAxis). */
export function fmtAxis(v: number, kind: AxisKind): string {
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (kind === "int") return sign + fmtInt(Math.round(a));
  if (kind === "sci") return a === 0 ? "0" : sign + a.toExponential(2).replace("e+", "e");
  if (a >= 1e9) return sign + (a / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return sign + fmtInt(Math.round(a));
  if (a >= 100) return sign + a.toFixed(1);
  if (a >= 1) return sign + a.toFixed(kind === "price" ? 3 : 2);
  if (a === 0) return "0";
  return sign + a.toPrecision(3);
}

export interface ChartOpts {
  id: string;
  label: string;
  kind: AxisKind;
  unit: string;
  height?: number;
  marker?: { x: number; label: string };
  summaryId: string;
}

export interface ChartGeo {
  W: number;
  H: number;
  L: number;
  R: number;
  T: number;
  B: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** "Nice" y-range and ticks. */
function niceTicks(min: number, max: number, n = 5): number[] {
  if (min === max) {
    const d = Math.abs(min) || 1;
    min -= d * 0.5;
    max += d * 0.5;
  }
  const raw = (max - min) / (n - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export function lineChart(data: ChartData, o: ChartOpts, styleOf: (s: ChartSeries) => RunStyle | null): { svg: string; geo: ChartGeo } {
  const W = 640;
  const H = o.height ?? 280;
  const L = 70;
  const R = 18;
  const T = 18;
  const B = 42;
  const ys = data.series.flatMap((s) => s.y);
  const ticks = niceTicks(Math.min(...ys), Math.max(...ys));
  const y0 = ticks[0] as number;
  const y1 = ticks[ticks.length - 1] as number;
  const x0 = data.x[0] as number;
  const x1 = data.x[data.x.length - 1] as number;
  const sx = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const sy = (y: number) => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
  const f = (v: number) => v.toFixed(1);
  let svg = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label)}" aria-describedby="${esc(o.summaryId)}" tabindex="0" data-chart="${esc(o.id)}">`;
  for (const v of ticks) svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${f(sy(v))}" y2="${f(sy(v))}"/><text class="ax" x="${L - 8}" y="${f(sy(v) + 4)}" text-anchor="end">${esc(fmtAxis(v, o.kind))}</text>`;
  const xt = [x0, Math.round((x0 + x1) / 2), x1];
  xt.forEach((v, i) => {
    svg += `<text class="ax" x="${f(sx(v))}" y="${H - 22}" text-anchor="${i === 0 ? "start" : i === 2 ? "end" : "middle"}">${fmtInt(v)}</text>`;
  });
  svg += `<text class="ax ax-title" x="${f((L + W - R) / 2)}" y="${H - 5}" text-anchor="middle">block number (time →)</text>`;
  if (o.marker && o.marker.x >= x0 && o.marker.x <= x1) {
    const mx = f(sx(o.marker.x));
    svg += `<line class="wmark" x1="${mx}" x2="${mx}" y1="${T}" y2="${H - B}"/><text class="wmark-t" x="${f(sx(o.marker.x) + 5)}" y="${T + 12}">${esc(o.marker.label)}</text>`;
  }
  const n = data.x.length;
  data.series.forEach((s, si) => {
    const st = styleOf(s);
    const d = s.y.map((y, i) => `${i ? "L" : "M"}${f(sx(data.x[i] as number))},${f(sy(y))}`).join("");
    if (!st) {
      svg += `<g class="series" data-k="${esc(s.key)}"><path class="hist" d="${d}"/></g>`;
      return;
    }
    let marks = "";
    const every = Math.max(8, Math.floor(n / 9));
    for (let i = Math.floor((every * (si + 1)) / (data.series.length + 1)); i < n; i += every) marks += markerShape(st.marker, sx(data.x[i] as number), sy(s.y[i] as number));
    svg += `<g class="series ${st.cls}" data-k="${esc(s.key)}"><path class="ln" d="${d}"${st.dash ? ` stroke-dasharray="${st.dash}"` : ""}/><g class="mk">${marks}</g></g>`;
  });
  svg += `<g class="hover" aria-hidden="true"></g></svg>`;
  return { svg, geo: { W, H, L, R, T, B, x0, x1, y0, y1 } };
}
