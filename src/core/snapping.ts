/**
 * Snapping against the real shape of parts, cuts included.
 *
 * Boxes are enough while every part is square, but a mitered end, a bevel, a
 * taper or a part turned to an angle has faces that a box doesn't know about.
 * Here every part is turned into its actual surfaces (from the CSG solid), in
 * world inches, and a moving part is snapped to where it first touches another
 * part along the direction it's being dragged:
 *
 * - a corner of one part landing on a face of the other (either way round),
 * - an edge crossing an edge (two angled faces meeting along a line),
 * - two parallel faces meeting, or lining up flush.
 *
 * Touches at an angle are checked with the CSG engine so a snap never leaves
 * the parts overlapping.
 *
 * Also here: `mateTransform`, which turns a part so a face of it lies flat
 * against a face of another part (attach face to face).
 */
import type { Manifold } from "manifold-3d";
import { featuresKey, type Dims, type Feature } from "./features";
import { qconj, qFromAxisAngle, qmul, qnormalize, qrot, type Quat } from "./frame";
import type { Vec3 } from "./geometry";
import { formKey, type Form } from "./forms";
import { localSize, meshKey, partFrame, partMatrix, type Part } from "./model";
import { buildSolid, partMeshData, shapesReady } from "./shape";
import { TICKS_PER_INCH } from "./units";

/** A flat face of a part: all its triangles share one plane (n · x = d), in world inches. */
export interface PlanarFace {
  n: Vec3;
  d: number;
  /** Triangles, 9 numbers each (world inches). */
  tris: number[];
  area: number;
}

/** A part's surfaces for snapping, in world inches. */
export interface SnapShape {
  faces: PlanarFace[];
  verts: Vec3[];
  /** Sharp edges (where faces meet at an angle), not the lines inside a flat face. */
  edges: [Vec3, Vec3][];
  min: Vec3;
  max: Vec3;
}

const IN = 1 / TICKS_PER_INCH;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Triangles of a plain box 0..d (inches), wound outward. */
function boxTriangles(d: Vec3): number[] {
  const [x, y, z] = d;
  const c = [
    [0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0],
    [0, 0, z], [x, 0, z], [x, y, z], [0, y, z],
  ];
  // Each face as a quad, counter-clockwise seen from outside.
  const quads = [
    [0, 3, 2, 1], // z = 0
    [4, 5, 6, 7], // z = max
    [0, 1, 5, 4], // y = 0
    [3, 7, 6, 2], // y = max
    [0, 4, 7, 3], // x = 0
    [1, 2, 6, 5], // x = max
  ];
  const out: number[] = [];
  for (const [a, b, cc, dd] of quads) out.push(...c[a], ...c[b], ...c[cc], ...c[a], ...c[cc], ...c[dd]);
  return out;
}

/** The triangles of a part's solid in its own coordinates (inches). */
function localTriangles(d: Dims, features: Feature[], form?: Form): ArrayLike<number> {
  if ((features.length || form) && shapesReady()) {
    // Same cache key as the 3D view, so the solid is only built once.
    const data = partMeshData(meshKey(d, features, form), d, features, [], form);
    if (data) return data.positions;
  }
  return boxTriangles([d[0] * IN, d[1] * IN, d[2] * IN]);
}

const SHARP = Math.cos((20 * Math.PI) / 180);

/**
 * A part's surfaces in the world. `keep` (the part's own coordinates, ticks)
 * limits it to some of its corners, edges and faces, for resizing where only
 * one end moves.
 */
export function partShape(part: Part, features: Feature[], keep?: (local: Vec3) => boolean, dims?: Dims): SnapShape {
  // Whole parts are cached: a drag starts by describing every part, and most haven't changed since the last one.
  if (keep || dims) return buildShape(part, features, keep, dims ?? localSize(part));
  const key = featuresKey(features) + formKey(part.form);
  const hit = shapeCache.get(part);
  if (hit && hit.key === key && hit.ready === shapesReady()) return hit.shape;
  const shape = buildShape(part, features, undefined, localSize(part));
  shapeCache.set(part, { key, ready: shapesReady(), shape });
  return shape;
}

const shapeCache = new WeakMap<Part, { key: string; ready: boolean; shape: SnapShape }>();

function buildShape(part: Part, features: Feature[], keep: ((local: Vec3) => boolean) | undefined, dims: Dims): SnapShape {
  const tri = localTriangles(dims, features, part.form);
  const m = partMatrix(part);
  const toWorld = (x: number, y: number, z: number): Vec3 => [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
  const kept = (x: number, y: number, z: number) => !keep || keep([x / IN, y / IN, z / IN]);

  const faces = new Map<string, PlanarFace>();
  const verts = new Map<string, Vec3>();
  const edgeMap = new Map<string, { a: Vec3; b: Vec3; n: Vec3[]; keep: boolean }>();
  const vkey = (v: Vec3) => `${Math.round(v[0] * 1e4)},${Math.round(v[1] * 1e4)},${Math.round(v[2] * 1e4)}`;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];

  for (let i = 0; i + 8 < tri.length; i += 9) {
    const ok = [0, 1, 2].map((k) => kept(tri[i + k * 3], tri[i + k * 3 + 1], tri[i + k * 3 + 2]));
    const p = [0, 1, 2].map((k) => toWorld(tri[i + k * 3], tri[i + k * 3 + 1], tri[i + k * 3 + 2]));
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    const len = Math.hypot(c[0], c[1], c[2]);
    if (len < 1e-12) continue;
    const n: Vec3 = [c[0] / len, c[1] / len, c[2] / len];
    for (let k = 0; k < 3; k++) {
      const key = vkey(p[k]);
      if (ok[k] && !verts.has(key)) verts.set(key, p[k]);
      if (ok[k])
        for (let j = 0; j < 3; j++) {
          min[j] = Math.min(min[j], p[k][j]);
          max[j] = Math.max(max[j], p[k][j]);
        }
      const a = p[k];
      const b = p[(k + 1) % 3];
      const ka = vkey(a);
      const kb = vkey(b);
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = edgeMap.get(ek);
      if (e) e.n.push(n);
      else edgeMap.set(ek, { a, b, n: [n], keep: ok[k] && ok[(k + 1) % 3] });
    }
    if (!ok.every(Boolean)) continue;
    const d = dot(n, p[0]);
    const fk = `${Math.round(n[0] * 2e4)},${Math.round(n[1] * 2e4)},${Math.round(n[2] * 2e4)},${Math.round(d * 2e3)}`;
    let f = faces.get(fk);
    if (!f) faces.set(fk, (f = { n, d, tris: [], area: 0 }));
    f.tris.push(...p[0], ...p[1], ...p[2]);
    f.area += len / 2;
  }
  const edges: [Vec3, Vec3][] = [];
  for (const e of edgeMap.values()) if (e.keep && (e.n.length !== 2 || dot(e.n[0], e.n[1]) < SHARP)) edges.push([e.a, e.b]);
  return { faces: [...faces.values()], verts: [...verts.values()], edges, min, max };
}

/** Is `p` on the face (within `eps` inches of one of its triangles)? `p` must already lie in its plane. */
export function onFace(f: PlanarFace, p: Vec3, eps = 1e-4): boolean {
  const t = f.tris;
  for (let i = 0; i < t.length; i += 9) {
    const a: Vec3 = [t[i], t[i + 1], t[i + 2]];
    const b: Vec3 = [t[i + 3], t[i + 4], t[i + 5]];
    const c: Vec3 = [t[i + 6], t[i + 7], t[i + 8]];
    // Each edge must have p on its inner side (or within eps of it).
    let inside = true;
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as [Vec3, Vec3][]) {
      const e = sub(v, u);
      const el = Math.hypot(e[0], e[1], e[2]) || 1;
      const s = dot(cross(e, sub(p, u)), f.n) / el;
      if (s < -eps) {
        inside = false;
        break;
      }
    }
    if (inside) return true;
  }
  return false;
}

/**
 * flush: parallel faces lined up, facing the same way (tops level).
 * inline: parallel faces in one plane, facing each other, but not touching.
 * face: faces meeting flat.
 * corner, edge: touching at a corner or along an edge (angled cuts).
 */
export type SnapKind = "flush" | "inline" | "face" | "corner" | "edge";

export interface SnapCandidate {
  /** How far along the drag direction (inches from where the drag started). */
  s: number;
  kind: SnapKind;
  /** Which target was hit. */
  target: number;
}

/** Faces smaller than this (square inches) don't line up flush: they're facets of holes and curves. */
const MIN_FLUSH_AREA = 0.1;
/** Directions closer than this to lying in a face can't hit it. */
const GRAZE = 0.02;

/**
 * Every place along `dir` (unit, world) where the moving shapes, shifted by
 * `base`, touch or line up with a target, within `reach` inches of `raw`.
 */
export function snapCandidates(moving: SnapShape[], targets: SnapShape[], dir: Vec3, base: Vec3, raw: number, reach: number): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const near = (s: number) => Number.isFinite(s) && Math.abs(s - raw) <= reach;
  // The space the moving shapes sweep through while within reach.
  const sweepMin: Vec3 = [Infinity, Infinity, Infinity];
  const sweepMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of moving)
    for (const s of [raw - reach, raw + reach])
      for (let j = 0; j < 3; j++) {
        sweepMin[j] = Math.min(sweepMin[j], m.min[j] + base[j] + dir[j] * s);
        sweepMax[j] = Math.max(sweepMax[j], m.max[j] + base[j] + dir[j] * s);
      }
  const pad = 1e-3;

  targets.forEach((t, ti) => {
    // Flush and face-to-face: parallel faces, any distance apart sideways (like lining up with a box face).
    for (const m of moving)
      for (const g of m.faces) {
        if (g.area < MIN_FLUSH_AREA) continue;
        const gd = dot(g.n, dir);
        if (Math.abs(gd) < GRAZE) continue;
        const gPlane = g.d + dot(g.n, base);
        for (const f of t.faces) {
          if (f.area < MIN_FLUSH_AREA) continue;
          const c = dot(g.n, f.n);
          if (Math.abs(c) < 1 - 1e-6) continue;
          const s = c > 0 ? (f.d - gPlane) / gd : (-f.d - gPlane) / gd;
          if (near(s)) out.push({ s, kind: c > 0 ? "flush" : "inline", target: ti });
        }
      }

    // Touching at an angle only matters close by.
    const overlaps = [0, 1, 2].every((j) => t.max[j] >= sweepMin[j] - pad && t.min[j] <= sweepMax[j] + pad);
    if (!overlaps) return;

    for (const m of moving) {
      // A moving corner lands on a target face.
      for (const f of t.faces) {
        const fd = dot(f.n, dir);
        if (Math.abs(fd) < GRAZE) continue;
        for (const v0 of m.verts) {
          const v = add(v0, base);
          const s = (f.d - dot(f.n, v)) / fd;
          if (!near(s)) continue;
          if (onFace(f, add(v, scale(dir, s)))) out.push({ s, kind: "corner", target: ti });
        }
      }
      // A target corner lands on a moving face.
      for (const g of m.faces) {
        const gd = dot(g.n, dir);
        if (Math.abs(gd) < GRAZE) continue;
        const gPlane = g.d + dot(g.n, base);
        for (const w of t.verts) {
          const s = (dot(g.n, w) - gPlane) / gd;
          if (!near(s)) continue;
          if (onFace(g, sub(sub(w, base), scale(dir, s)))) out.push({ s, kind: "corner", target: ti });
        }
      }
      // Two edges cross: s*dir + a*(p1 - p0) - b*(q1 - q0) = q0 - p0.
      for (const [p0r, p1r] of m.edges) {
        const p0 = add(p0r, base);
        const ea = sub(p1r, p0r);
        for (const [q0, q1] of t.edges) {
          const eb = sub(q0, q1);
          const det = dot(dir, cross(ea, eb));
          const la = Math.hypot(...ea) * Math.hypot(...eb);
          if (Math.abs(det) < 1e-6 * la) continue;
          const rhs = sub(q0, p0);
          const s = dot(rhs, cross(ea, eb)) / det;
          if (!near(s)) continue;
          const a = dot(dir, cross(rhs, eb)) / det;
          const b = dot(dir, cross(ea, rhs)) / det;
          const ta = 1e-6;
          if (a < -ta || a > 1 + ta || b < -ta || b > 1 + ta) continue;
          out.push({ s, kind: "edge", target: ti });
        }
      }
    }
  });
  return out;
}

export interface SnapResult extends SnapCandidate {
  /** Hint for the screen. */
  label: string;
}

const LABEL: Record<SnapKind, string> = {
  flush: "Flush",
  inline: "In line",
  face: "On face",
  corner: "Touching",
  edge: "Touching",
};

const isTouch = (k: SnapKind) => k === "corner" || k === "edge";

/**
 * The best snap within reach of `raw`, or null. Touching another part wins
 * over lining up with one: the nearest touch that `touchOk(s, target)` accepts
 * (it's asked a few times at most, nearest first), else the nearest line-up.
 * A touch where two parallel faces meet is reported as "face".
 */
export function bestSnap(
  candidates: SnapCandidate[],
  raw: number,
  touchOk: (s: number, target: number) => boolean = () => true,
  maxChecks = 6,
): SnapResult | null {
  const byDistance = (a: SnapCandidate, b: SnapCandidate) => Math.abs(a.s - raw) - Math.abs(b.s - raw);
  const touches = candidates.filter((c) => isTouch(c.kind)).sort(byDistance);
  const seen: SnapCandidate[] = [];
  for (const c of touches) {
    // The same touch is usually found several ways; check it once.
    if (seen.some((x) => x.target === c.target && Math.abs(x.s - c.s) < 1e-5)) continue;
    if (seen.length >= maxChecks) break;
    seen.push(c);
    if (!touchOk(c.s, c.target)) continue;
    const flat = candidates.some((x) => x.kind === "inline" && x.target === c.target && Math.abs(x.s - c.s) < 1e-5);
    const kind: SnapKind = flat ? "face" : c.kind;
    return { ...c, kind, label: LABEL[kind] };
  }
  const lineUps = candidates.filter((c) => !isTouch(c.kind)).sort(byDistance);
  const c = lineUps[0];
  return c ? { ...c, label: LABEL[c.kind] } : null;
}

/* ---------- Checking for overlap with the CSG engine ---------- */

/** A part's solid placed in the world (inches). The caller must delete() it. */
export function worldSolid(part: Part, features: Feature[], dims: Dims = localSize(part)): Manifold | null {
  const s = buildSolid(dims, features, [], part.form);
  if (!s) return null;
  const placed = s.transform(partMatrix(part) as any);
  s.delete();
  return placed;
}

/** Volume (cubic inches) where two placed solids overlap, with `a` shifted by `offset` (inches). */
export function overlapVolume(a: Manifold, b: Manifold, offset: Vec3 = [0, 0, 0]): number {
  const moved = offset.some((x) => x !== 0) ? a.translate(offset) : a;
  const both = moved.intersect(b);
  const v = both.volume();
  both.delete();
  if (moved !== a) moved.delete();
  return v;
}

/** Touches are checked this far (inches) short of where they meet. */
const BACKOFF = 0.002;

/** Overlap this small (cubic inches) counts as just touching. */
export const TOUCH_VOLUME = 1e-6;

export interface SnapPart {
  part: Part;
  features: Feature[];
  /** Only these corners, edges and faces move (the part's own coordinates, ticks). */
  keep?: (local: Vec3) => boolean;
}

/**
 * Snapping for one drag: the moving parts and everything they can snap to,
 * with their solids built once (and freed by `dispose`).
 *
 * `solidAt(s)` gives the moving solid after moving `s` inches, for drags that
 * reshape the part (resizing) instead of moving it.
 */
export class SnapSession {
  readonly moving: SnapShape[];
  readonly targets: SnapShape[];
  private solids = new Map<string, Manifold | null>();

  constructor(
    private movingParts: SnapPart[],
    private targetParts: SnapPart[],
    private solidAt?: (s: number) => Manifold | null,
  ) {
    this.moving = movingParts.map((m) => partShape(m.part, m.features, m.keep));
    this.targets = targetParts.map((t) => partShape(t.part, t.features));
  }

  private solid(key: string, make: () => Manifold | null) {
    if (!this.solids.has(key)) this.solids.set(key, shapesReady() ? make() : null);
    return this.solids.get(key) ?? null;
  }

  /** Do the moving parts, moved `s` inches along `dir` from `base`, stay clear of target `ti`? */
  clear(dir: Vec3, base: Vec3, s: number, ti: number): boolean {
    const t = this.targetParts[ti];
    const b = this.solid(`t${ti}`, () => worldSolid(t.part, t.features));
    if (!b) return true;
    if (this.solidAt) {
      const a = this.solid(`s${s.toFixed(5)}`, () => this.solidAt!(s));
      return !a || overlapVolume(a, b) <= TOUCH_VOLUME;
    }
    const offset = add(base, scale(dir, s));
    return this.movingParts.every((m, mi) => {
      const a = this.solid(`m${mi}`, () => worldSolid(m.part, m.features));
      return !a || overlapVolume(a, b, offset) <= TOUCH_VOLUME;
    });
  }

  /** The best snap along `dir` (unit, world), with the moving parts already shifted by `base` (inches). */
  along(dir: Vec3, base: Vec3, raw: number, reach: number): SnapResult | null {
    const c = snapCandidates(this.moving, this.targets, dir, base, raw, reach);
    // Check a hair short of the touch, so rounding in the solids can't count against it.
    return bestSnap(c, raw, (s, ti) => this.clear(dir, base, s - Math.sign(s) * BACKOFF, ti));
  }

  dispose() {
    for (const s of this.solids.values()) s?.delete();
    this.solids.clear();
  }
}

/**
 * Which corners move when a part is made longer or wider at one end: the end
 * itself and any cut that follows it (an end cut's slope, a taper on that
 * edge). In the part's own coordinates, ticks.
 */
export function movingEnd(dims: Dims, features: Feature[], localAxis: 0 | 2, atMax: boolean): (local: Vec3) => boolean {
  const [, T, W] = dims;
  let zone = 1;
  for (const f of features) {
    if (localAxis === 0 && f.type === "end-cut" && (f.end === "end2") === atMax) {
      const tm = Math.abs(Math.tan((f.miter * Math.PI) / 180));
      const tb = Math.abs(Math.tan((f.bevel * Math.PI) / 180));
      zone = Math.max(zone, W * tm + T * tb + 1);
    }
    if (localAxis === 2 && f.type === "taper" && (f.side === "edge2") === atMax) zone = Math.max(zone, Math.max(f.depthFrom, f.depthTo) + 1);
  }
  const D = dims[localAxis];
  return atMax ? (v) => v[localAxis] >= D - zone : (v) => v[localAxis] <= zone;
}

/* ---------- Attach face to face ---------- */

export interface FacePick {
  /** World inches. */
  point: Vec3;
  /** Outward normal, world. */
  normal: Vec3;
}

/**
 * How to move a part so the face picked on it lies flat against the target
 * face: turn it by `q` about `pivot` (the smallest turn that makes the faces
 * face each other), then shift it by `delta` so the picked points meet. All in
 * world inches.
 */
export function mateTransform(from: FacePick, to: FacePick): { q: Quat; pivot: Vec3; delta: Vec3 } {
  const a = norm(from.normal);
  const b = scale(norm(to.normal), -1);
  const c = Math.max(-1, Math.min(1, dot(a, b)));
  let q: Quat;
  if (c > 1 - 1e-12) q = [0, 0, 0, 1];
  else if (c < -1 + 1e-12) {
    // Facing the wrong way entirely: half a turn about any line in the face.
    const ax = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]);
    q = qFromAxisAngle(norm(ax), 180);
  } else q = qFromAxisAngle(norm(cross(a, b)), (Math.acos(c) * 180) / Math.PI);
  return { q: qnormalize(q), pivot: from.point, delta: sub(to.point, from.point) };
}

/** A part's frame after turning it by `q` (for checks and tests). */
export const turnedFrame = (p: Part, q: Quat): Quat => qnormalize(qmul(q, partFrame(p)));

/**
 * Whole-tick moves (in the part's frame) can't hit an angled face exactly. Of
 * the eight ways to round `delta` (world inches) to ticks in the frame of
 * `frame`, pick the one that leaves the faces touching without overlap and the
 * picked points closest. Returns the move in world ticks.
 */
export function roundedContactMove(delta: Vec3, frame: Quat, targetNormal: Vec3): Vec3 {
  const local = qrot(qconj(frame), scale(delta, TICKS_PER_INCH));
  const n = norm(targetNormal);
  let best: { gap: number; side: number; v: Vec3 } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    const r = [0, 1, 2].map((i) => ((mask >> i) & 1 ? Math.ceil(local[i]) : Math.floor(local[i]))) as Vec3;
    const w = qrot(frame, r);
    const err = sub(w, scale(delta, TICKS_PER_INCH));
    // Positive gap: the part stops short of the target face (along the target's outward normal).
    const gap = dot(err, n);
    const side = Math.hypot(...sub(err, scale(n, gap)));
    if (gap < -1e-6) continue;
    if (!best || gap + side * 0.25 < best.gap + best.side * 0.25) best = { gap, side, v: w };
  }
  return best ? best.v : qrot(frame, local.map(Math.round) as Vec3);
}

/**
 * Round a snapped distance along one frame axis to whole ticks without
 * pushing into what it touched: a touch rounds back toward where the drag
 * started, anything else to the nearest tick.
 */
export function roundSnap(sTicks: number, kind: SnapKind | null, startTicks = 0): number {
  if (kind === "corner" || kind === "edge" || kind === "face") {
    const rel = sTicks - startTicks;
    return startTicks + (rel >= 0 ? Math.floor(rel + 1e-6) : Math.ceil(rel - 1e-6));
  }
  return Math.round(sTicks);
}
