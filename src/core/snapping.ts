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
  const shape = placeShape(localShape(localSize(part), features, part.form), partMatrix(part));
  shapeCache.set(part, { key, ready: shapesReady(), shape });
  return shape;
}

const shapeCache = new WeakMap<Part, { key: string; ready: boolean; shape: SnapShape }>();

/**
 * A part's surfaces in its own coordinates (inches), by shape. Moving a part
 * only moves these: a curved part's thousands of facets are sorted out once,
 * not every time it's picked up.
 */
const localShapes = new Map<string, SnapShape>();
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function localShape(d: Dims, features: Feature[], form?: Form): SnapShape {
  const key = `${shapesReady() ? 1 : 0}|${meshKey(d, features, form)}`;
  const hit = localShapes.get(key);
  if (hit) {
    // Most recently used goes last, so the oldest is first out.
    localShapes.delete(key);
    localShapes.set(key, hit);
    return hit;
  }
  const shape = buildTriangles(localTriangles(d, features, form), IDENTITY);
  localShapes.set(key, shape);
  if (localShapes.size > 400) localShapes.delete(localShapes.keys().next().value!);
  return shape;
}

/** A shape moved into place by a part's matrix (turns and shifts only). */
function placeShape(s: SnapShape, m: number[]): SnapShape {
  const pt = (v: Vec3): Vec3 => [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
  ];
  const t: Vec3 = [m[12], m[13], m[14]];
  const faces = s.faces.map((f): PlanarFace => {
    const n = sub(pt(f.n), t);
    const tris = new Array<number>(f.tris.length);
    for (let i = 0; i < f.tris.length; i += 3) {
      const x = f.tris[i], y = f.tris[i + 1], z = f.tris[i + 2];
      tris[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
      tris[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      tris[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }
    return { n, d: f.d + dot(n, t), tris, area: f.area };
  });
  const verts = s.verts.map(pt);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of verts)
    for (let j = 0; j < 3; j++) {
      min[j] = Math.min(min[j], v[j]);
      max[j] = Math.max(max[j], v[j]);
    }
  return { faces, verts, edges: s.edges.map(([a, b]) => [pt(a), pt(b)] as [Vec3, Vec3]), min, max };
}

function buildShape(part: Part, features: Feature[], keep: ((local: Vec3) => boolean) | undefined, dims: Dims): SnapShape {
  return buildTriangles(localTriangles(dims, features, part.form), partMatrix(part), keep);
}

/** Surfaces from a part's triangles (its own inches), placed by matrix `m`. */
function buildTriangles(tri: ArrayLike<number>, m: number[], keep?: (local: Vec3) => boolean): SnapShape {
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

/** Get a part's snapping surfaces ready ahead of a drag (it's the slow part of picking up a curved part). */
export function warmShape(part: Part, features: Feature[]): void {
  shapeIndex(partShape(part, features));
}

/** Is `p` on the face (within `eps` inches of one of its triangles)? `p` must already lie in its plane. */
export function onFace(f: PlanarFace, p: Vec3, eps = 1e-4): boolean {
  const t = f.tris;
  const [px, py, pz] = p;
  const [nx, ny, nz] = f.n;
  // Each edge must have p on its inner side (or within eps of it).
  const side = (ux: number, uy: number, uz: number, vx: number, vy: number, vz: number) => {
    const ex = vx - ux, ey = vy - uy, ez = vz - uz;
    const el = Math.hypot(ex, ey, ez) || 1;
    const qx = px - ux, qy = py - uy, qz = pz - uz;
    // (e x q) . n
    return ((ey * qz - ez * qy) * nx + (ez * qx - ex * qz) * ny + (ex * qy - ey * qx) * nz) / el;
  };
  for (let i = 0; i < t.length; i += 9) {
    const ax = t[i], ay = t[i + 1], az = t[i + 2];
    const bx = t[i + 3], by = t[i + 4], bz = t[i + 5];
    const cx = t[i + 6], cy = t[i + 7], cz = t[i + 8];
    // Outside the triangle's box: can't be on it.
    if (px < Math.min(ax, bx, cx) - eps || px > Math.max(ax, bx, cx) + eps) continue;
    if (py < Math.min(ay, by, cy) - eps || py > Math.max(ay, by, cy) + eps) continue;
    if (pz < Math.min(az, bz, cz) - eps || pz > Math.max(az, bz, cz) + eps) continue;
    if (side(ax, ay, az, bx, by, bz) < -eps) continue;
    if (side(bx, by, bz, cx, cy, cz) < -eps) continue;
    if (side(cx, cy, cz, ax, ay, az) < -eps) continue;
    return true;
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
 * Where things are in a shape, for finding what's near a point quickly: a
 * grid of cells, each listing the faces and sharp edges that pass through it,
 * and the larger faces grouped by which way they face. Curved parts (turned,
 * thrown, shells, cushions) have thousands of small facets, and checking
 * every corner against every facet made dragging near them crawl.
 */
interface ShapeIndex {
  cell: number;
  faces: Map<number, number[]>;
  edges: Map<number, number[]>;
  /** Faces of MIN_FLUSH_AREA or more, by direction, under both n and -n. */
  byNormal: Map<number, number[]>;
}

const indexes = new WeakMap<SnapShape, ShapeIndex>();

/** One number per cell (cells are well within 65,536 of the origin: over a thousand feet). */
const cellKey = (x: number, y: number, z: number) => ((x + 65536) * 131072 + (y + 65536)) * 131072 + (z + 65536);

function eachCell(cell: number, lo: Vec3, hi: Vec3, fn: (key: number) => void) {
  const a = lo.map((v) => Math.floor(v / cell));
  const b = hi.map((v) => Math.floor(v / cell));
  for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) fn(cellKey(x, y, z));
}

/** Directions are grouped in steps of 1/100: parallel faces (within 1/1000) share a group or sit next door. */
const NORMAL_STEP = 100;
const normalKey = (x: number, y: number, z: number) => cellKey(x, y, z);

function shapeIndex(shape: SnapShape): ShapeIndex {
  const hit = indexes.get(shape);
  if (hit) return hit;
  const span = Math.max(1e-6, ...[0, 1, 2].map((j) => shape.max[j] - shape.min[j]));
  // About 40 cells across the largest side, never finer than 1/4".
  const cell = Math.max(0.25, span / 40);
  const faces = new Map<number, number[]>();
  const edges = new Map<number, number[]>();
  const byNormal = new Map<number, number[]>();
  const put = <K,>(m: Map<K, number[]>, k: K, i: number) => {
    const list = m.get(k);
    if (list) {
      if (list[list.length - 1] !== i) list.push(i);
    } else m.set(k, [i]);
  };
  shape.faces.forEach((f, i) => {
    // Each triangle on its own, so a long curved band doesn't fill every cell of its box.
    const t = f.tris;
    for (let k = 0; k < t.length; k += 9) {
      const lo: Vec3 = [Math.min(t[k], t[k + 3], t[k + 6]), Math.min(t[k + 1], t[k + 4], t[k + 7]), Math.min(t[k + 2], t[k + 5], t[k + 8])];
      const hi: Vec3 = [Math.max(t[k], t[k + 3], t[k + 6]), Math.max(t[k + 1], t[k + 4], t[k + 7]), Math.max(t[k + 2], t[k + 5], t[k + 8])];
      eachCell(cell, lo, hi, (key) => put(faces, key, i));
    }
    if (f.area >= MIN_FLUSH_AREA) {
      const q = f.n.map((x) => Math.round(x * NORMAL_STEP));
      put(byNormal, normalKey(q[0], q[1], q[2]), i);
      put(byNormal, normalKey(-q[0], -q[1], -q[2]), i);
    }
  });
  shape.edges.forEach(([a, b], i) => {
    const lo: Vec3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
    const hi: Vec3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
    eachCell(cell, lo, hi, (key) => put(edges, key, i));
  });
  const idx = { cell, faces, edges, byNormal };
  indexes.set(shape, idx);
  return idx;
}

/**
 * Indices in `grid` near a box (padded by `pad`), each once. A box spanning
 * more cells than there are items just returns everything.
 */
function nearby(idx: ShapeIndex, grid: Map<number, number[]>, count: number, lo: Vec3, hi: Vec3, pad: number, seen: Uint32Array, stamp: number): number[] {
  const out: number[] = [];
  const a = lo.map((v) => Math.floor((v - pad) / idx.cell));
  const b = hi.map((v) => Math.floor((v + pad) / idx.cell));
  const cells = (b[0] - a[0] + 1) * (b[1] - a[1] + 1) * (b[2] - a[2] + 1);
  if (cells > count + 64) {
    for (let i = 0; i < count; i++) out.push(i);
    return out;
  }
  for (let x = a[0]; x <= b[0]; x++)
    for (let y = a[1]; y <= b[1]; y++)
      for (let z = a[2]; z <= b[2]; z++) {
        const list = grid.get(cellKey(x, y, z));
        if (!list) continue;
        for (const i of list)
          if (seen[i] !== stamp) {
            seen[i] = stamp;
            out.push(i);
          }
      }
  return out;
}

/** A stamp array for de-duplicating lookups, reused between calls. */
let seenBuf = new Uint32Array(1024);
let stampNo = 0;
function stamps(n: number): Uint32Array {
  if (seenBuf.length < n) {
    seenBuf = new Uint32Array(Math.max(n, seenBuf.length * 2));
    stampNo = 0;
  }
  return seenBuf;
}
function nextStamp(): number {
  stampNo++;
  if (stampNo >= 0xffffffff) {
    seenBuf.fill(0);
    stampNo = 1;
  }
  return stampNo;
}

/** Pairs of faces (moving, target, cos of the angle between) that can line up flush: parallel, both big enough. */
const parallelCache = new WeakMap<SnapShape, WeakMap<SnapShape, [PlanarFace, PlanarFace, number][]>>();

function parallelFaces(m: SnapShape, t: SnapShape): [PlanarFace, PlanarFace, number][] {
  let byTarget = parallelCache.get(m);
  if (!byTarget) parallelCache.set(m, (byTarget = new WeakMap()));
  const hit = byTarget.get(t);
  if (hit) return hit;
  const tIdx = shapeIndex(t);
  const out: [PlanarFace, PlanarFace, number][] = [];
  for (const g of m.faces) {
    if (g.area < MIN_FLUSH_AREA) continue;
    const q = g.n.map((x) => Math.round(x * NORMAL_STEP));
    const seen = stamps(t.faces.length);
    const stamp = nextStamp();
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const fi of tIdx.byNormal.get(normalKey(q[0] + dx, q[1] + dy, q[2] + dz)) ?? []) {
            if (seen[fi] === stamp) continue;
            seen[fi] = stamp;
            const f = t.faces[fi];
            const c = dot(g.n, f.n);
            if (Math.abs(c) >= 1 - 1e-6) out.push([g, f, c]);
          }
  }
  byTarget.set(t, out);
  return out;
}

/** The box covering segment p + dir * [s0, s1]. */
function sweptBox(p: Vec3, dir: Vec3, s0: number, s1: number): [Vec3, Vec3] {
  const lo: Vec3 = [0, 0, 0];
  const hi: Vec3 = [0, 0, 0];
  for (let j = 0; j < 3; j++) {
    const u = p[j] + dir[j] * s0;
    const v = p[j] + dir[j] * s1;
    lo[j] = Math.min(u, v);
    hi[j] = Math.max(u, v);
  }
  return [lo, hi];
}

/**
 * Every place along `dir` (unit, world) where the moving shapes, shifted by
 * `base`, touch or line up with a target, within `reach` inches of `raw`.
 */
export function snapCandidates(moving: SnapShape[], targets: SnapShape[], dir: Vec3, base: Vec3, raw: number, reach: number): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const near = (s: number) => Number.isFinite(s) && Math.abs(s - raw) <= reach;
  const s0 = raw - reach;
  const s1 = raw + reach;
  // The space the moving shapes sweep through while within reach.
  const sweepMin: Vec3 = [Infinity, Infinity, Infinity];
  const sweepMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of moving)
    for (const s of [s0, s1])
      for (let j = 0; j < 3; j++) {
        sweepMin[j] = Math.min(sweepMin[j], m.min[j] + base[j] + dir[j] * s);
        sweepMax[j] = Math.max(sweepMax[j], m.max[j] + base[j] + dir[j] * s);
      }
  const pad = 1e-3;
  // How far off a face a point can be and still count as on it (onFace's eps), plus rounding.
  const slack = 1e-3;
  const back = scale(dir, -1);

  targets.forEach((t, ti) => {
    const tIdx = shapeIndex(t);
    // Flush and face-to-face: parallel faces, any distance apart sideways (like lining up with a box face).
    for (const m of moving)
      for (const [g, f, c] of parallelFaces(m, t)) {
        const gd = dot(g.n, dir);
        if (Math.abs(gd) < GRAZE) continue;
        const gPlane = g.d + dot(g.n, base);
        const s = c > 0 ? (f.d - gPlane) / gd : (-f.d - gPlane) / gd;
        if (near(s)) out.push({ s, kind: c > 0 ? "flush" : "inline", target: ti });
      }

    // Touching at an angle only matters close by.
    const overlaps = [0, 1, 2].every((j) => t.max[j] >= sweepMin[j] - pad && t.min[j] <= sweepMax[j] + pad);
    if (!overlaps) return;

    for (const m of moving) {
      const mIdx = shapeIndex(m);
      // A moving corner lands on a target face.
      // (Plain numbers in these loops: they run over thousands of corners on every pointer move.)
      const fSeen = stamps(t.faces.length);
      const lo: Vec3 = [0, 0, 0];
      const hi: Vec3 = [0, 0, 0];
      const hit: Vec3 = [0, 0, 0];
      const swept = (x: number, y: number, z: number, d: Vec3) => {
        lo[0] = Math.min(x + d[0] * s0, x + d[0] * s1);
        hi[0] = Math.max(x + d[0] * s0, x + d[0] * s1);
        lo[1] = Math.min(y + d[1] * s0, y + d[1] * s1);
        hi[1] = Math.max(y + d[1] * s0, y + d[1] * s1);
        lo[2] = Math.min(z + d[2] * s0, z + d[2] * s1);
        hi[2] = Math.max(z + d[2] * s0, z + d[2] * s1);
      };
      const meets = (a: SnapShape) =>
        hi[0] >= a.min[0] - slack && lo[0] <= a.max[0] + slack &&
        hi[1] >= a.min[1] - slack && lo[1] <= a.max[1] + slack &&
        hi[2] >= a.min[2] - slack && lo[2] <= a.max[2] + slack;
      for (const v0 of m.verts) {
        const vx = v0[0] + base[0], vy = v0[1] + base[1], vz = v0[2] + base[2];
        swept(vx, vy, vz, dir);
        if (!meets(t)) continue;
        for (const fi of nearby(tIdx, tIdx.faces, t.faces.length, lo, hi, slack, fSeen, nextStamp())) {
          const f = t.faces[fi];
          const fd = dot(f.n, dir);
          if (Math.abs(fd) < GRAZE) continue;
          const s = (f.d - (f.n[0] * vx + f.n[1] * vy + f.n[2] * vz)) / fd;
          if (!near(s)) continue;
          hit[0] = vx + dir[0] * s;
          hit[1] = vy + dir[1] * s;
          hit[2] = vz + dir[2] * s;
          if (onFace(f, hit)) out.push({ s, kind: "corner", target: ti });
        }
      }
      // A target corner lands on a moving face (looked up where the moving part started).
      const gSeen = stamps(m.faces.length);
      for (const w of t.verts) {
        const wx = w[0] - base[0], wy = w[1] - base[1], wz = w[2] - base[2];
        swept(wx, wy, wz, back);
        if (!meets(m)) continue;
        for (const gi of nearby(mIdx, mIdx.faces, m.faces.length, lo, hi, slack, gSeen, nextStamp())) {
          const g = m.faces[gi];
          const gd = dot(g.n, dir);
          if (Math.abs(gd) < GRAZE) continue;
          // The target corner, in the moving part's starting place, against the face's own plane.
          const s = (g.n[0] * wx + g.n[1] * wy + g.n[2] * wz - g.d) / gd;
          if (!near(s)) continue;
          hit[0] = wx - dir[0] * s;
          hit[1] = wy - dir[1] * s;
          hit[2] = wz - dir[2] * s;
          if (onFace(g, hit)) out.push({ s, kind: "corner", target: ti });
        }
      }
      // Two edges cross: s*dir + a*(p1 - p0) - b*(q1 - q0) = q0 - p0.
      const eSeen = stamps(t.edges.length);
      for (const [p0r, p1r] of m.edges) {
        const p0 = add(p0r, base);
        const p1 = add(p1r, base);
        const [la, ha] = sweptBox(p0, dir, s0, s1);
        const [lb, hb] = sweptBox(p1, dir, s0, s1);
        const lo: Vec3 = [Math.min(la[0], lb[0]), Math.min(la[1], lb[1]), Math.min(la[2], lb[2])];
        const hi: Vec3 = [Math.max(ha[0], hb[0]), Math.max(ha[1], hb[1]), Math.max(ha[2], hb[2])];
        if (![0, 1, 2].every((j) => hi[j] >= t.min[j] - slack && lo[j] <= t.max[j] + slack)) continue;
        const ea = sub(p1r, p0r);
        for (const ei of nearby(tIdx, tIdx.edges, t.edges.length, lo, hi, slack, eSeen, nextStamp())) {
          const [q0, q1] = t.edges[ei];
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
 * (it's asked a few times at most, nearest first; null means it ran out of
 * time, so stop asking), else the nearest line-up.
 * A touch where two parallel faces meet is reported as "face".
 */
export function bestSnap(
  candidates: SnapCandidate[],
  raw: number,
  touchOk: (s: number, target: number) => boolean | null = () => true,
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
    const ok = touchOk(c.s, c.target);
    // Out of time for this pointer move: settle for lining up, and check the rest next move.
    if (ok === null) break;
    if (!ok) continue;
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

  /** Answers from `clear`: the same touch comes up again on most pointer moves near it. */
  private cleared = new Map<string, boolean>();

  /**
   * Do the moving parts, moved `s` inches along `dir` from `base`, stay clear
   * of target `ti`? Null when it isn't known yet and the time is past `until`.
   */
  clear(dir: Vec3, base: Vec3, s: number, ti: number, until = Infinity): boolean | null {
    const r = (x: number) => Math.round(x * 1e6);
    const key = `${ti}|${s.toFixed(6)}|${dir.map(r).join()}|${base.map(r).join()}`;
    let ok = this.cleared.get(key);
    if (ok === undefined) {
      if (performance.now() > until) return null;
      ok = this.checkClear(dir, base, s, ti);
      if (this.cleared.size > 5000) this.cleared.clear();
      this.cleared.set(key, ok);
    }
    return ok;
  }

  private checkClear(dir: Vec3, base: Vec3, s: number, ti: number): boolean {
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

  /**
   * The best snap along `dir` (unit, world), with the moving parts already
   * shifted by `base` (inches). Checking a touch against curved parts can take
   * a while, so after `budget` milliseconds it stops checking new ones for this
   * pointer move (answers are kept, so the next move picks up where it left off).
   */
  along(dir: Vec3, base: Vec3, raw: number, reach: number, budget = Infinity): SnapResult | null {
    const c = snapCandidates(this.moving, this.targets, dir, base, raw, reach);
    const until = performance.now() + budget;
    // Check a hair short of the touch, so rounding in the solids can't count against it.
    return bestSnap(c, raw, (s, ti) => this.clear(dir, base, s - Math.sign(s) * BACKOFF, ti, until));
  }

  dispose() {
    for (const s of this.solids.values()) s?.delete();
    this.solids.clear();
    this.cleared.clear();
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
  /** The whole flat face the point is on (see faceAt), when known. */
  face?: FaceOutline;
}

/** A flat face's box in its own plane: its middle, the direction it's measured along, and its size. */
export interface FaceOutline {
  /** World inches. */
  center: Vec3;
  /** In the face, along one of the part's own axes (world, unit). */
  axis: Vec3;
  /** Size along `axis` and across it (inches). */
  size: [number, number];
}

/**
 * The flat face of a placed solid (world inches) through `point` with outward
 * `normal`: every triangle in that plane, boxed along the part axis that lies
 * most nearly in the face. `axes` are the part's own axes in the world.
 */
export function faceAt(solid: Manifold, point: Vec3, normal: Vec3, axes: Vec3[]): FaceOutline | null {
  const n = norm(normal);
  const mesh = solid.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  const v = (i: number): Vec3 => [vp[i * np], vp[i * np + 1], vp[i * np + 2]];
  const d0 = dot(point, n);
  const pts: Vec3[] = [];
  for (let t = 0; t < tv.length; t += 3) {
    const a = v(tv[t]);
    const b = v(tv[t + 1]);
    const c = v(tv[t + 2]);
    const tn = cross(sub(b, a), sub(c, a));
    const len = Math.hypot(...tn);
    if (len < 1e-12 || dot(tn, n) / len < 0.9999) continue;
    if (Math.abs(dot(a, n) - d0) > 0.005) continue;
    pts.push(a, b, c);
  }
  if (!pts.length) return null;
  // The part axis most nearly in the face.
  let axis: Vec3 | null = null;
  let best = -1;
  for (const ax of axes) {
    const inPlane = sub(ax, scale(n, dot(ax, n)));
    const l = Math.hypot(...inPlane);
    if (l > best + 1e-9) {
      best = l;
      axis = scale(inPlane, 1 / l);
    }
  }
  if (!axis || best < 1e-6) return null;
  const across = cross(n, axis);
  const us = pts.map((p) => dot(p, axis!));
  const vs = pts.map((p) => dot(p, across));
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const center = add(add(scale(axis, (u0 + u1) / 2), scale(across, (v0 + v1) / 2)), scale(n, d0));
  return { center, axis, size: [u1 - u0, v1 - v0] };
}

/** Two faces are the same size and shape (within 1/32"), so they should meet edge to edge. */
const sameSize = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < 1 / 32 && Math.abs(a[1] - b[1]) < 1 / 32;

/**
 * Like mateTransform, but when both faces are known it also squares the part
 * up on the target face: it turns about the face so their edges run the same
 * way (the smallest such turn), and when the faces are the same size (two
 * miters, two ends) it brings them together edge to edge instead of point to
 * point. `anchor` is the point on the moving part that should land on `target`.
 */
export function alignedMate(from: FacePick, to: FacePick): { q: Quat; pivot: Vec3; anchor: Vec3; target: Vec3 } {
  const first = mateTransform(from, to);
  const fa = from.face;
  const fb = to.face;
  if (!fa || !fb) return { q: first.q, pivot: first.pivot, anchor: from.point, target: to.point };
  const a = qrot(first.q, fa.axis);
  const u = fb.axis;
  const v = cross(norm(to.normal), u);
  const options: { dir: Vec3; size: [number, number] }[] = [
    { dir: u, size: fb.size },
    { dir: scale(u, -1), size: fb.size },
    { dir: v, size: [fb.size[1], fb.size[0]] },
    { dir: scale(v, -1), size: [fb.size[1], fb.size[0]] },
  ];
  // Of the four ways to square up, prefer one that makes same-sized faces match, then the one
  // that turns the part least from where it is (so an L stays an L and a splice stays a splice).
  const turnFor = (dir: Vec3): Quat => {
    const c = Math.max(-1, Math.min(1, dot(a, dir)));
    let twist: Quat = [0, 0, 0, 1];
    if (c < 1 - 1e-12) {
      const ax = cross(a, dir);
      const l = Math.hypot(...ax);
      twist = l < 1e-9 ? qFromAxisAngle(norm(to.normal), 180) : qFromAxisAngle(scale(ax, 1 / l), (Math.acos(c) * 180) / Math.PI);
    }
    return qnormalize(qmul(twist, first.q));
  };
  const angle = (q: Quat) => 2 * Math.acos(Math.min(1, Math.abs(q[3])));
  const ranked = options
    .map((o) => ({ ...o, q: turnFor(o.dir) }))
    .sort((x, y) => Number(sameSize(fa.size, y.size)) - Number(sameSize(fa.size, x.size)) || angle(x.q) - angle(y.q));
  const pick = ranked[0];
  const q = pick.q;
  const whole = sameSize(fa.size, pick.size);
  return { q, pivot: whole ? fa.center : from.point, anchor: whole ? fa.center : from.point, target: whole ? fb.center : to.point };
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
