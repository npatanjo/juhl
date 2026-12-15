/** Smooth curves and small vector helpers shared by the made-part kinds. */
import type { Vec3 } from "../geometry";

/**
 * Points along a smooth curve through `pts` (centripetal Catmull-Rom, which
 * never loops or overshoots wildly on uneven spacing), with crisp corners at
 * sharp points and at the ends. `per` samples per span.
 */
export function smoothCurve(pts: { a: number; b: number; sharp?: boolean }[], per = 12): [number, number][] {
  return markedCurve(pts, per).out;
}

/** smoothCurve, plus which samples are the dots themselves. */
function markedCurve(pts: { a: number; b: number; sharp?: boolean }[], per: number): { out: [number, number][]; dots: Set<number> } {
  const n = pts.length;
  const dots = new Set<number>([0]);
  if (n < 3) return { out: pts.map((p) => [p.a, p.b]), dots: new Set(pts.map((_, i) => i)) };
  const P = pts.map((p) => [p.a, p.b] as [number, number]);
  const out: [number, number][] = [P[0]];
  const knot = (a: [number, number], b: [number, number]) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  for (let i = 0; i < n - 1; i++) {
    const p1 = P[i];
    const p2 = P[i + 1];
    const startCorner = i === 0 || pts[i].sharp;
    const endCorner = i + 2 >= n || pts[i + 1].sharp;
    if (startCorner && endCorner) {
      out.push(p2);
      dots.add(out.length - 1);
      continue;
    }
    // At a corner, mirror the next point so the curve leaves in a straight line toward it.
    const p0: [number, number] = startCorner ? [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]] : P[i - 1];
    const p3: [number, number] = endCorner ? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]] : P[i + 2];
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const lerp = (a: [number, number], b: [number, number], ta: number, tb: number, t: number): [number, number] => {
      const u = (t - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    };
    for (let k = 1; k <= per; k++) {
      const t = t1 + ((t2 - t1) * k) / per;
      const A1 = lerp(p0, p1, t0, t1, t);
      const A2 = lerp(p1, p2, t1, t2, t);
      const A3 = lerp(p2, p3, t2, t3, t);
      const B1 = lerp(A1, A2, t0, t2, t);
      const B2 = lerp(A2, A3, t1, t3, t);
      out.push(lerp(B1, B2, t1, t2, t));
    }
    // End exactly on the dot.
    out[out.length - 1] = p2;
    dots.add(out.length - 1);
  }
  return { out, dots };
}

/** How finely curves are sampled for solids: the most a smooth outline turns between samples (degrees). */
export const curveTurn = (detail: number) => (detail < 1 ? 4.5 : detail < 2 ? 1.5 : 0.8);

/**
 * The same smooth curve as `smoothCurve`, sampled by how much it bends rather
 * than a fixed count per span: points go wherever the direction has turned
 * more than `maxTurnDeg` (or the span is longer than `maxStep`, ticks) since
 * the last one. Tight bends get many points and straight runs few, so the
 * outline looks smooth without piling up triangles. Every dot you placed is
 * kept.
 */
export function fairSamples(pts: { a: number; b: number; sharp?: boolean }[], maxTurnDeg: number, maxStep = Infinity, density = 160): [number, number][] {
  const { out: dense, dots } = markedCurve(pts, density);
  if (pts.length < 3 || dense.length < 3) return dense;
  const limit = (maxTurnDeg * Math.PI) / 180;
  const dir = (a: [number, number], b: [number, number]) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const turn = (x: number, y: number) => {
    const d = Math.abs(x - y) % (2 * Math.PI);
    return d > Math.PI ? 2 * Math.PI - d : d;
  };
  const out: [number, number][] = [dense[0]];
  let last = dense[0];
  let lastDot = true;
  let bent = 0;
  let prev = dir(dense[0], dense[1]);
  for (let i = 1; i < dense.length; i++) {
    const p = dense[i];
    const end = dots.has(i) || i === dense.length - 1;
    const next = i + 1 < dense.length ? dir(p, dense[i + 1]) : prev;
    bent += turn(prev, next);
    prev = next;
    // Keep this sample once the curve has turned enough since the last one (or gone far enough).
    const far = i + 1 < dense.length && Math.hypot(dense[i + 1][0] - last[0], dense[i + 1][1] - last[1]) > maxStep;
    if (end || bent >= limit || far) {
      // A sample just short of a dot makes a sliver, which shades as a line: drop it.
      if (end && !lastDot && out.length > 1 && bent < limit / 2) out.pop();
      out.push(p);
      last = p;
      lastDot = end;
      bent = 0;
    }
  }
  return out;
}

export function polylineLength(pts: [number, number][]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export const isInt = (n: unknown): n is number => Number.isInteger(n);

export function del(...xs: { delete(): void }[]) {
  for (const x of xs) x.delete();
}

/** Segments round a circle of radius r (inches): smooth up close, cheap when small, fewer while dragging. */
export const segmentsFor = (r: number, detail: number, lo = 24, hi = 96) =>
  Math.max(Math.round(lo * detail), Math.min(Math.round(hi * detail), Math.round((Math.round(r * 24) + 24) * detail)));
