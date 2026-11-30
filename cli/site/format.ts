/**
 * Deterministic formatting for the static site (ADR-028). Everything works on bigint so a displayed number is a
 * rounding of the JSON value, never a float approximation. No locale APIs: output is identical on every machine.
 */

export const E18 = 10n ** 18n;
export const MINUS = "−"; // typographic minus, readable and unambiguous

export const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** 1234567 → "1,234,567" (digits only, no sign). */
function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Round |num/den| to `dp` decimals, half away from zero, and return "int.frac" with grouping. */
function ratio(num: bigint, den: bigint, dp: number): { neg: boolean; text: string; zero: boolean } {
  if (den <= 0n) throw new Error("ratio: denominator must be positive");
  const neg = num < 0n;
  const a = neg ? -num : num;
  const scale = 10n ** BigInt(dp);
  const q = (a * scale * 2n + den) / (den * 2n); // round half up on the magnitude
  const int = q / scale;
  const frac = q % scale;
  const text = group(int.toString()) + (dp > 0 ? "." + frac.toString().padStart(dp, "0") : "");
  return { neg, text, zero: q === 0n };
}

/** Decimal places for a token amount: fewer as the magnitude grows, so every value stays readable. */
export function tokenDp(wei: bigint): number {
  const a = wei < 0n ? -wei : wei;
  if (a === 0n || a >= 1000n * E18) return 0;
  if (a >= E18 / 1000n) return 3;
  return 4;
}

/** wei (18 decimals) → "−11.500" / "1,309,670" ; `signed` adds "+" for positive values. */
export function fmtToken(wei: bigint, opts: { signed?: boolean; dp?: number } = {}): string {
  const dp = opts.dp ?? tokenDp(wei);
  const r = ratio(wei, E18, dp);
  const sign = r.zero ? "" : r.neg ? MINUS : opts.signed ? "+" : "";
  return sign + r.text;
}

/** Integer with grouping: 7478 → "7,478". */
export function fmtInt(v: bigint | string | number, opts: { signed?: boolean } = {}): string {
  const b = BigInt(v);
  const sign = b < 0n ? MINUS : opts.signed && b > 0n ? "+" : "";
  return sign + group((b < 0n ? -b : b).toString());
}

/** bps → percent text: 8322 → "83.2". */
export function fmtBps(bps: bigint | string, dp = 1): string {
  const r = ratio(BigInt(bps), 100n, dp);
  return (r.neg && !r.zero ? MINUS : "") + r.text;
}

/** num/den as a percentage with `dp` decimals: "+1.234" (no % sign). */
export function fmtPct(num: bigint, den: bigint, opts: { signed?: boolean; dp?: number } = {}): string {
  const dp = opts.dp ?? 2;
  const r = ratio(num * 100n, den, dp);
  const sign = r.zero ? "" : r.neg ? MINUS : opts.signed ? "+" : "";
  return sign + r.text;
}

/** 0x1234…abcd (first `head` hex digits after 0x, last `tail`). */
export function shortHash(h: string, head = 6, tail = 4): string {
  return h.length <= 2 + head + tail ? h : `${h.slice(0, 2 + head)}…${h.slice(-tail)}`;
}

/** Large integer (e.g. Uniswap liquidity units) in compact scientific form: 1.46e22. */
export function fmtSci(v: bigint, sig = 3): string {
  const neg = v < 0n;
  const s = (neg ? -v : v).toString();
  if (s.length <= 6) return (neg ? MINUS : "") + group(s);
  const exp = s.length - 1;
  const lead = BigInt(s.slice(0, sig + 1));
  const rounded = ((lead + 5n) / 10n).toString(); // sig digits, rounded half up
  const bump = rounded.length > sig ? 1 : 0;
  const digits = rounded.slice(0, sig);
  return `${neg ? MINUS : ""}${digits[0]}.${digits.slice(1)}e${exp + bump}`;
}

/** Plain-language duration from seconds: "12.0 days" / "5.5 hours". */
export function fmtDuration(sec: bigint): string {
  if (sec >= 86_400n) return `${ratio(sec, 86_400n, 1).text} days`;
  return `${ratio(sec, 3_600n, 1).text} hours`;
}
