/**
 * Imperial measurements.
 *
 * Every length in Furnature is stored as a whole number of 1/64ths of an inch
 * ("ticks"). That keeps 23-5/8" exactly 23-5/8" no matter how many times a part
 * is moved or resized, and makes fraction snapping a plain integer rounding.
 */

export const TICKS_PER_INCH = 64;

/** A length in 1/64" ticks. Always an integer. */
export type Ticks = number;

export const inches = (n: number): Ticks => Math.round(n * TICKS_PER_INCH);
export const feet = (n: number): Ticks => inches(n * 12);
export const toInches = (t: Ticks): number => t / TICKS_PER_INCH;

/** Snap steps the user can choose, as fractions of an inch (in ticks). */
export const SNAP_STEPS: { label: string; ticks: Ticks }[] = [
  { label: '1"', ticks: 64 },
  { label: '1/2"', ticks: 32 },
  { label: '1/4"', ticks: 16 },
  { label: '1/8"', ticks: 8 },
  { label: '1/16"', ticks: 4 },
  { label: '1/32"', ticks: 2 },
  { label: '1/64"', ticks: 1 },
];

export const DEFAULT_SNAP: Ticks = 4; // 1/16"

/** Round a length to the nearest multiple of `step` ticks. */
export function snap(t: Ticks, step: Ticks): Ticks {
  if (step <= 1) return Math.round(t);
  return Math.round(t / step) * step;
}

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * Format ticks as a woodworker would write it: 23-5/8", 1/4", 96".
 * With `feetAndInches`, lengths of a foot or more read 8' 1-1/2".
 */
export function formatLength(
  t: Ticks,
  opts: { feetAndInches?: boolean; unit?: boolean } = {},
): string {
  const unit = opts.unit ?? true;
  const ticks = Math.round(t);
  const sign = ticks < 0 ? "-" : "";
  let rest = Math.abs(ticks);
  let feetPart = "";
  if (opts.feetAndInches && rest >= 12 * TICKS_PER_INCH) {
    const ft = Math.floor(rest / (12 * TICKS_PER_INCH));
    rest -= ft * 12 * TICKS_PER_INCH;
    feetPart = `${ft}'`;
    if (rest === 0) return sign + feetPart;
    feetPart += " ";
  }
  const whole = Math.floor(rest / TICKS_PER_INCH);
  const frac = rest % TICKS_PER_INCH;
  let s: string;
  if (frac === 0) s = `${whole}`;
  else {
    const g = gcd(frac, TICKS_PER_INCH);
    const f = `${frac / g}/${TICKS_PER_INCH / g}`;
    s = whole ? `${whole}-${f}` : f;
  }
  return sign + feetPart + s + (unit ? '"' : "");
}

/**
 * Parse what a person types into a length field. Accepts:
 *   23-5/8   23 5/8   23-5/8"   5/8   23.625   2'   2' 3-1/2"   2ft 3in   30 1/2in
 * Returns null when the text isn't a length. Results are rounded to 1/64".
 */
export function parseLength(input: string): Ticks | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  let sign = 1;
  if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1).trim();
  }
  s = s
    .replace(/feet|foot|ft/g, "'")
    .replace(/inches|inch|in/g, '"')
    .replace(/[’′]/g, "'")
    .replace(/[”″]/g, '"')
    .replace(/''/g, '"');

  let total = 0;
  const ftMatch = s.match(/^([0-9.]+(?:[\s-]+[0-9]+\/[0-9]+)?|[0-9]+\/[0-9]+)\s*'\s*(.*)$/);
  if (ftMatch) {
    const ft = parseNumber(ftMatch[1]);
    if (ft === null) return null;
    total += ft * 12;
    s = ftMatch[2].trim();
    if (s.startsWith("-")) s = s.slice(1).trim();
  }
  s = s.replace(/"\s*$/, "").trim();
  if (s) {
    const n = parseNumber(s);
    if (n === null) return null;
    total += n;
  } else if (!ftMatch) return null;
  return sign * Math.round(total * TICKS_PER_INCH);
}

function parseNumber(s: string): number | null {
  s = s.trim();
  // whole and fraction: "23-5/8" or "23 5/8"
  let m = s.match(/^(\d+)[\s-]+(\d+)\/(\d+)$/);
  if (m) {
    const d = Number(m[3]);
    if (!d) return null;
    return Number(m[1]) + Number(m[2]) / d;
  }
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) {
    const d = Number(m[2]);
    if (!d) return null;
    return Number(m[1]) / d;
  }
  if (/^(\d+\.?\d*|\.\d+)$/.test(s)) return Number(s);
  return null;
}

/** Board feet for a piece of lumber with the given actual dimensions. */
export function boardFeet(thick: Ticks, width: Ticks, length: Ticks): number {
  return (toInches(thick) * toInches(width) * toInches(length)) / 144;
}
