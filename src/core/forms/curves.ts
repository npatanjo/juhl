/** Smooth curves and small vector helpers shared by the made-part kinds. */
import type { Vec3 } from "../geometry";

/**
 * Points along a smooth curve through `pts` (centripetal Catmull-Rom, which
 * never loops or overshoots wildly on uneven spacing), with crisp corners at
 * sharp points and at the ends. `per` samples per span.
 */
export function smoothCurve(pts: { a: number; b: number; sharp?: boolean }[], per = 12): [number, number][] {
  const n = pts.length;
  if (n < 3) return pts.map((p) => [p.a, p.b]);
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
