/**
 * Shaping a board by moving its corners and points, the way a modeler moves
 * vertices: drop one corner and the top folds down to it along a diagonal,
 * drop two and you get a slope, add a point on an edge first and the slope
 * starts there.
 *
 * The shape is the convex hull of the points (every face flat, so every face
 * is one saw or plane cut), kept inside the part's box: you only ever take
 * wood away. The box itself grows when a point is pulled past an end or an
 * edge (see `placePoints`).
 *
 * Each point is stored measured in from the nearer side on each axis
 * (`FacetPoint.far`), so a corner you dropped stays dropped when the part
 * gets longer, wider or thicker, and mirroring a part just flips which side
 * a point is measured from.
 *
 * All lengths are ticks, in the part's own coordinates.
 */
import type { Dims, FacetPoint, Facets, Feature } from "./features";
import type { Axis, Vec3 } from "./geometry";

/* ---------- Points ---------- */

/** A point's place in a part of size `d`, held inside the box. */
export function pointAt(p: FacetPoint, d: Dims): Vec3 {
  return [0, 1, 2].map((i) => {
    const v = p.far[i] ? d[i] - p.at[i] : p.at[i];
    return Math.max(0, Math.min(d[i], v));
  }) as Vec3;
}

/** Store a local point measured from the nearer side on each axis. `corner`: the box corner it started at. */
export function facetPoint(v: Vec3, d: Dims, corner?: number): FacetPoint {
  const far = [0, 1, 2].map((i) => v[i] > d[i] / 2) as [boolean, boolean, boolean];
  return { at: [0, 1, 2].map((i) => Math.round(far[i] ? d[i] - v[i] : v[i])) as Vec3, far, ...(corner !== undefined ? { corner } : {}) };
}

/** The box's eight corners, corner `i` at (bit 0: end, bit 1: face, bit 2: edge). */
export function boxCorners(d: Dims): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < 8; i++) out.push([i & 1 ? d[0] : 0, i & 2 ? d[1] : 0, i & 4 ? d[2] : 0]);
  return out;
}

export const facetsOf = (features: Feature[] | undefined): Facets | undefined => features?.find((f): f is Facets => f.type === "facets");

/** A point that shapes a part: where it is (local ticks) and the box corner it started at (none for added points). */
export interface ShapePoint {
  v: Vec3;
  corner?: number;
}

/** The points that shape a part: its facets' points, or the box corners when it has none. */
export function shapePoints(features: Feature[] | undefined, d: Dims): ShapePoint[] {
  const f = facetsOf(features);
  return f ? f.points.map((p) => ({ v: pointAt(p, d), ...(p.corner !== undefined ? { corner: p.corner } : {}) })) : boxCorners(d).map((v, corner) => ({ v, corner }));
}

const sameVec = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** True when the points are just the box's corners (nothing moved, nothing added). */
export function isPlainBox(pts: ShapePoint[], d: Dims): boolean {
  const c = boxCorners(d);
  return pts.length === 8 && c.every((v) => pts.some((p) => sameVec(p.v, v)));
}

/**
 * The features with the part shaped by these points (local, ticks). The
 * facets feature goes away when the points are back to the plain box.
 */
export function withShapePoints(features: Feature[] | undefined, d: Dims, pts: ShapePoint[], id: string): Feature[] {
  const list = features ?? [];
  const old = facetsOf(list);
  if (isPlainBox(pts, d)) return list.filter((f) => f.type !== "facets");
  const next: Facets = { id: old?.id ?? id, type: "facets", points: pts.map((p) => facetPoint(p.v, d, p.corner)) };
  return old ? list.map((f) => (f === old ? next : f)) : [...list, next];
}

/** A point put back: a corner goes back to its corner of the box, an added point is dropped. */
export function putBack(pts: ShapePoint[], sel: number[], d: Dims): ShapePoint[] {
  const c = boxCorners(d);
  return pts.flatMap((p, i) => (!sel.includes(i) ? [p] : p.corner !== undefined ? [{ ...p, v: c[p.corner] }] : []));
}

/* ---------- The hull ---------- */

export interface HullFace {
  /** Outward normal (integer-valued when the points are) and offset: inside is dot(n, p) <= c. */
  n: Vec3;
  c: number;
  /** The face's corners, in order round it (indices into the points). */
  loop: number[];
  /** Every point lying on the face (corners, points on its edges, points inside it). */
  on: number[];
}

export interface HullEdge {
  a: number;
  b: number;
  /** Points on the edge, ends included, in order from a to b. */
  on: number[];
  faces: number[];
}

export interface Hull {
  faces: HullFace[];
  edges: HullEdge[];
  /** Points that are corners of the shape. */
  corners: number[];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

/**
 * The convex hull of a few points (a part's corners and added points). Every
 * face plane is found by trying each three points: few points, and exact with
 * whole-tick coordinates. Null when the points don't enclose any volume.
 */
export function hullOf(pts: Vec3[]): Hull | null {
  const n = pts.length;
  if (n < 4) return null;
  // Whole numbers keep every test exact; points off the grid are rounded for the planes only.
  const P = pts.map((p) => p.map(Math.round) as Vec3);
  const planes = new Map<string, { n: Vec3; c: number }>();
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        let nv = cross(sub(P[j], P[i]), sub(P[k], P[i]));
        if (!nv[0] && !nv[1] && !nv[2]) continue;
        let c = dot(nv, P[i]);
        let above = false;
        let below = false;
        for (let m = 0; m < n && !(above && below); m++) {
          const s = dot(nv, P[m]) - c;
          if (s > 0) above = true;
          else if (s < 0) below = true;
        }
        if (above && below) continue;
        if (!above && !below) continue; // every point on one plane: flat
        if (above) {
          nv = [-nv[0], -nv[1], -nv[2]];
          c = -c;
        }
        const g = gcd(gcd(gcd(nv[0], nv[1]), nv[2]), c) || 1;
        nv = [nv[0] / g, nv[1] / g, nv[2] / g];
        c /= g;
        const key = `${nv.join(",")}|${c}`;
        if (!planes.has(key)) planes.set(key, { n: nv, c });
      }
  if (planes.size < 4) return null;
  const faces: HullFace[] = [];
  for (const pl of planes.values()) {
    const on: number[] = [];
    for (let m = 0; m < n; m++) if (dot(pl.n, P[m]) === pl.c) on.push(m);
    const loop = loopOf(P, on, pl.n);
    if (loop.length >= 3) faces.push({ n: pl.n, c: pl.c, loop, on });
  }
  // Edges: each pair of corners next to each other round a face, shared by two faces.
  const edges = new Map<string, HullEdge>();
  faces.forEach((f, fi) => {
    for (let i = 0; i < f.loop.length; i++) {
      const a = f.loop[i];
      const b = f.loop[(i + 1) % f.loop.length];
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      const e = edges.get(key);
      if (e) e.faces.push(fi);
      else edges.set(key, { a: Math.min(a, b), b: Math.max(a, b), on: [], faces: [fi] });
    }
  });
  for (const e of edges.values()) e.on = pointsOnSegment(P, e.a, e.b);
  const corners = [...new Set(faces.flatMap((f) => f.loop))].sort((a, b) => a - b);
  return { faces, edges: [...edges.values()], corners };
}

/** Points on the segment from a to b (ends included), in order. */
function pointsOnSegment(P: Vec3[], a: number, b: number): number[] {
  const ab = sub(P[b], P[a]);
  const len2 = dot(ab, ab);
  const out: { i: number; t: number }[] = [];
  P.forEach((p, i) => {
    const ap = sub(p, P[a]);
    const c = cross(ab, ap);
    if (c[0] || c[1] || c[2]) return;
    const t = dot(ap, ab) / len2;
    if (t >= 0 && t <= 1) out.push({ i, t });
  });
  return out.sort((x, y) => x.t - y.t).map((x) => x.i);
}

/** The corners of a flat face's outline in order (a 2D hull of the points on it). */
function loopOf(P: Vec3[], on: number[], n: Vec3): number[] {
  // Drop the axis the face is most square to and work in the other two.
  const drop = [0, 1, 2].reduce((b, i) => (Math.abs(n[i]) > Math.abs(n[b]) ? i : b), 0);
  const [u, v] = [0, 1, 2].filter((i) => i !== drop);
  const pts = on
    .map((i) => ({ i, x: P[i][u], y: P[i][v] }))
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .filter((p, k, arr) => k === 0 || p.x !== arr[k - 1].x || p.y !== arr[k - 1].y);
  if (pts.length < 3) return pts.map((p) => p.i);
  const turn = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof pts = [];
  for (const p of pts) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: typeof pts = [];
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k];
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  let loop = [...lower.slice(0, -1), ...upper.slice(0, -1)].map((p) => p.i);
  // Wind it counter-clockwise seen from outside.
  if (loop.length >= 3) {
    const a = P[loop[0]];
    const nn = cross(sub(P[loop[1]], a), sub(P[loop[2]], a));
    if (dot(nn, n) < 0) loop = loop.reverse();
  }
  return loop;
}

/** True when a face lies on one of the box's own sides. */
export function onBoxSide(f: { n: Vec3; c: number }, d: Dims): boolean {
  const nz = f.n.filter((x) => x !== 0).length;
  if (nz !== 1) return false;
  const i = f.n.findIndex((x) => x !== 0);
  return f.n[i] < 0 ? f.c === 0 : f.c === f.n[i] * d[i];
}

/** The flat cuts a set of points makes: every face of their hull that isn't one of the box's sides. */
export function facetPlanes(pts: Vec3[], d: Dims): { n: Vec3; c: number }[] {
  const h = hullOf(pts);
  if (!h) return [];
  return h.faces.filter((f) => !onBoxSide(f, d)).map((f) => ({ n: f.n, c: f.c }));
}

/* ---------- Moving points ---------- */

/** Degrees a face is tilted from square to `axis` (0 when it faces straight along it). */
export function tiltFrom(n: Vec3, axis: Axis): number {
  const len = Math.hypot(n[0], n[1], n[2]);
  if (!len) return 0;
  return (Math.acos(Math.min(1, Math.abs(n[axis]) / len)) * 180) / Math.PI;
}

/**
 * How steep the cut through moved points is: the largest tilt, from square to
 * the direction they moved, of a hull face that holds one of them and isn't a
 * side of the box. Null when the move leaves no angled face (the points went
 * inside, or along a side).
 */
export function moveAngle(pts: Vec3[], moved: number[], axis: Axis, d: Dims): number | null {
  const h = hullOf(pts);
  if (!h) return null;
  let best: number | null = null;
  for (const f of h.faces) {
    if (onBoxSide(f, d) || !moved.some((i) => f.on.includes(i))) continue;
    const t = tiltFrom(f.n, axis);
    if (t < 0.01 || t > 89.99) continue;
    if (best === null || t > best) best = t;
  }
  return best;
}

/** Angles a point drag settles on (degrees from square). */
export const POINT_ANGLES = [15, 22.5, 30, 45, 60, 75];

export interface PointMove {
  /** How far along the axis, ticks. */
  delta: number;
  /** The points after the move (local, ticks; may lie outside the box: see placePoints). */
  pts: Vec3[];
  /** Angle of the cut it makes (see moveAngle). */
  angle: number | null;
  /** What it snapped to. */
  snap: "grid" | "angle" | "inline" | "side" | "middle" | null;
}

export interface PointMoveOptions {
  /** Snap steps (ticks). */
  grid: number;
  /** How far (ticks) a snap can pull. */
  reach: number;
  /** No snapping at all (Alt). */
  free?: boolean;
  /** Snap to common angles. */
  angles?: boolean;
}

/**
 * Move points `sel` along a part axis by about `raw` ticks, snapping to the
 * grid, to the coordinates of other points and the box's sides (lining up),
 * and to common angles. Pure: the caller places the result with placePoints.
 */
export function movePoints(start: Vec3[], sel: number[], axis: Axis, raw: number, d: Dims, o: PointMoveOptions): PointMove {
  const at = (delta: number): Vec3[] =>
    start.map((p, i) => {
      if (!sel.includes(i)) return p;
      const q = [...p] as Vec3;
      q[axis] = p[axis] + delta;
      return q;
    });
  const result = (delta: number, snap: PointMove["snap"]): PointMove => {
    const pts = at(delta);
    return { delta, pts, angle: moveAngle(pts, sel, axis, d), snap };
  };
  // Through the thickness the points stay inside the board (it can't get thicker than its stock).
  let lo = -Infinity;
  let hi = Infinity;
  if (axis === 1)
    for (const i of sel) {
      lo = Math.max(lo, -start[i][1]);
      hi = Math.min(hi, d[1] - start[i][1]);
    }
  const inRange = (delta: number) => delta >= lo && delta <= hi;
  raw = Math.max(lo, Math.min(hi, raw));
  if (o.free || !sel.length) return result(Math.round(raw), null);
  const lead = start[sel[0]][axis];
  // Lining up with another point or a side of the box.
  const targets: { v: number; kind: "inline" | "side" | "middle" }[] = [];
  start.forEach((p, i) => {
    if (!sel.includes(i)) targets.push({ v: p[axis], kind: "inline" });
  });
  targets.push({ v: 0, kind: "side" }, { v: d[axis], kind: "side" }, { v: Math.round(d[axis] / 2), kind: "middle" });
  let best: { delta: number; kind: "inline" | "side" | "middle" } | null = null;
  for (const t of targets) {
    const delta = t.v - lead;
    if (delta === 0 || !inRange(delta)) continue;
    if (Math.abs(delta - raw) <= o.reach && (!best || Math.abs(delta - raw) < Math.abs(best.delta - raw))) best = { delta, kind: t.kind };
  }
  // Common angles: try each whole tick within reach and keep the one closest to a round angle.
  if (o.angles !== false) {
    let ang: { delta: number; err: number } | null = null;
    for (let delta = Math.max(lo, Math.round(raw - o.reach)); delta <= Math.min(hi, Math.round(raw + o.reach)); delta++) {
      if (delta === 0) continue;
      const a = moveAngle(at(delta), sel, axis, d);
      if (a === null) continue;
      for (const target of POINT_ANGLES) {
        const err = Math.abs(a - target);
        if (err < 0.35 && (!ang || err < ang.err || (err === ang.err && Math.abs(delta - raw) < Math.abs(ang.delta - raw)))) ang = { delta, err };
      }
    }
    // A clean angle wins over lining up unless the line-up is much closer to the pointer.
    if (ang && (!best || Math.abs(ang.delta - raw) <= Math.abs(best.delta - raw) + o.reach / 3)) return result(ang.delta, "angle");
  }
  if (best) return result(best.delta, best.kind);
  const g = Math.max(1, o.grid);
  const snapped = Math.round(raw / g) * g;
  return result(inRange(snapped) ? snapped : Math.round(raw), "grid");
}

/**
 * Push or pull an angled face square to itself by about `delta` ticks (out is
 * positive), keeping its slope, the way a face moves in a modeler: each of
 * its points slides along the edge that leads away from the face, so the
 * faces next to it stretch or shrink. The move stops short of folding an edge
 * over and of leaving the board's thickness. With a `step`, how far the
 * points slide along their edges snaps to it; with `slide`, `delta` is that
 * slide rather than the distance square to the face. Returns the points (rounded to
 * whole ticks), how far the face really moved square to itself, and how far
 * its first point slid.
 */
export function moveFace(pts: Vec3[], h: Hull, face: number, delta: number, d: Dims, o: { step?: number; slide?: boolean } = {}): { pts: Vec3[]; delta: number; slide: number } {
  const step = o.step ?? 0;
  const f = h.faces[face];
  const nLen = Math.hypot(...f.n);
  const on = new Set(f.on);
  // For each point on the face: the edge it slides along (from its far end through it).
  const slides: { i: number; u: Vec3; nu: number }[] = [];
  for (const i of f.on) {
    let best: { u: Vec3; nu: number; score: number } | null = null;
    for (const e of h.edges) {
      const j = e.a === i ? e.b : e.b === i ? e.a : -1;
      if (j < 0 || on.has(j)) continue;
      const u = sub(pts[i], pts[j]);
      const nu = dot(f.n, u);
      if (nu <= 0) continue;
      const score = nu / Math.hypot(...u);
      if (!best || score > best.score) best = { u, nu, score };
    }
    // A point with no edge leading off the face moves square to it.
    slides.push(best ? { i, u: best.u, nu: best.nu } : { i, u: f.n, nu: dot(f.n, f.n) });
  }
  // How far it can go: not past the far end of any edge, and not out of the thickness.
  let lo = -Infinity;
  let hi = Infinity;
  for (const s of slides) {
    // t = delta * nLen / nu; keep t > -1 (a tick short).
    lo = Math.max(lo, (-s.nu / nLen) * (1 - 1 / Math.max(2, Math.hypot(...s.u))));
    const uy = s.u[1];
    if (uy !== 0) {
      const tA = (0 - pts[s.i][1]) / uy;
      const tB = (d[1] - pts[s.i][1]) / uy;
      const [tLo, tHi] = tA < tB ? [tA, tB] : [tB, tA];
      lo = Math.max(lo, (tLo * s.nu) / nLen);
      hi = Math.min(hi, (tHi * s.nu) / nLen);
    }
  }
  // How far the first point slides along its edge for a move of `x`, and back.
  const ref = slides[0];
  const perSlide = ref ? (ref.nu / nLen) / Math.hypot(...ref.u) : 1;
  // `slide`: the move is given as how far the points slide (a typed distance).
  let dd = Math.max(lo, Math.min(hi, o.slide ? delta * perSlide : delta));
  if (step > 0 && ref) {
    // Snap how far it slides along the edges (what you'd measure on the wood), not the square distance.
    const snapped = (Math.round(dd / perSlide / step) * step) * perSlide;
    if (snapped >= lo && snapped <= hi) dd = snapped;
  }
  const out = pts.map((p) => [...p] as Vec3);
  for (const s of slides) {
    const t = (dd * nLen) / s.nu;
    out[s.i] = [0, 1, 2].map((k) => Math.round(pts[s.i][k] + t * s.u[k])) as Vec3;
  }
  return { pts: out, delta: dd, slide: dd / perSlide };
}

/**
 * Where a set of moved points leaves the part: the points held to the
 * thickness (a board can't get thicker than its stock), and how far the box
 * has to grow at each end and each edge to hold them. Local ticks.
 */
export function placePoints(pts: Vec3[], d: Dims): { pts: Vec3[]; grow: { end1: number; end2: number; edge1: number; edge2: number } } {
  const held = pts.map((p) => [p[0], Math.max(0, Math.min(d[1], p[1])), p[2]] as Vec3);
  const min = (i: number) => Math.min(...held.map((p) => p[i]));
  const max = (i: number) => Math.max(...held.map((p) => p[i]));
  return {
    pts: held,
    grow: {
      end1: Math.max(0, -min(0)),
      end2: Math.max(0, max(0) - d[0]),
      edge1: Math.max(0, -min(2)),
      edge2: Math.max(0, max(2) - d[2]),
    },
  };
}

/**
 * Points that sit on a hull edge between two corners, ready to add: `t` is
 * how far along (0..1), snapped by the caller.
 */
export function pointOnEdge(pts: Vec3[], a: number, b: number, t: number): Vec3 {
  return [0, 1, 2].map((i) => Math.round(pts[a][i] + (pts[b][i] - pts[a][i]) * t)) as Vec3;
}

/* ---------- Picking on the shape ---------- */

/** Where a ray (local ticks, from outside) enters the shape: the face it goes in through and how far along. */
export function rayEnters(h: Hull, o: Vec3, dir: Vec3): { face: number; t: number } | null {
  let tIn = -Infinity;
  let tOut = Infinity;
  let face = -1;
  for (let i = 0; i < h.faces.length; i++) {
    const f = h.faces[i];
    const nd = dot(f.n, dir);
    const no = dot(f.n, o) - f.c;
    if (Math.abs(nd) < 1e-12) {
      if (no > 0) return null;
      continue;
    }
    const t = -no / nd;
    if (nd < 0) {
      if (t > tIn) {
        tIn = t;
        face = i;
      }
    } else if (t < tOut) tOut = t;
  }
  if (face < 0 || tIn > tOut || tIn <= 0) return null;
  return { face, t: tIn };
}

export interface SnappedPoint {
  v: Vec3;
  label?: string;
}

/** A point on the edge from a to b, `s` ticks from a: the middle when close, else on the grid. */
export function snapOnEdge(pts: Vec3[], a: number, b: number, s: number, grid: number, reach: number): SnappedPoint {
  const len = Math.hypot(...sub(pts[b], pts[a]));
  if (len < 1) return { v: pts[a] };
  let at = Math.max(0, Math.min(len, s));
  let label: string | undefined;
  const g = Math.max(1, grid);
  if (Math.abs(at - len / 2) <= reach) {
    at = len / 2;
    label = "Middle";
  } else if (at <= len / 2) at = Math.round(at / g) * g;
  // On the grid from whichever corner is nearer.
  else at = len - Math.round((len - at) / g) * g;
  at = Math.max(0, Math.min(len, at));
  return { v: pointOnEdge(pts, a, b, at / len), label };
}

/**
 * A point on a face of the shape near `p` (local ticks): the two coordinates
 * most along the face snap to the box's sides and middle, to other points (in
 * line), or to the grid; the third keeps it on the face.
 */
export function snapOnShapeFace(p: Vec3, face: HullFace, pts: Vec3[], d: Dims, grid: number, reach: number): SnappedPoint {
  const n = face.n;
  const drop = [0, 1, 2].reduce((b, i) => (Math.abs(n[i]) > Math.abs(n[b]) ? i : b), 0);
  const v = [...p] as Vec3;
  const labels: string[] = [];
  for (const ax of [0, 1, 2].filter((i) => i !== drop)) {
    const marks: [number, string][] = [
      [0, "On an edge"],
      [d[ax], "On an edge"],
      [d[ax] / 2, "Middle"],
      ...pts.map((q): [number, string] => [q[ax], "In line"]),
    ];
    let best: [number, string] | null = null;
    for (const m of marks) if (Math.abs(p[ax] - m[0]) <= reach && (!best || Math.abs(p[ax] - m[0]) < Math.abs(p[ax] - best[0]))) best = m;
    if (best) {
      v[ax] = Math.round(best[0]);
      labels.push(best[1]);
    } else v[ax] = Math.round(p[ax] / Math.max(1, grid)) * Math.max(1, grid);
  }
  const others = [0, 1, 2].filter((i) => i !== drop);
  v[drop] = Math.round((face.c - n[others[0]] * v[others[0]] - n[others[1]] * v[others[1]]) / n[drop]);
  const label = labels.includes("Middle") ? "Middle" : labels.includes("In line") ? "In line" : labels[0];
  return label ? { v, label } : { v };
}
