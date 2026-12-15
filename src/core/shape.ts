/**
 * Solid shapes for parts, built with the Manifold CSG library: start from the
 * part's box and subtract every feature. Used for the 3D view, the shop
 * drawings and volume checks.
 *
 * Manifold is WebAssembly, so it loads asynchronously. Until `initShapes`
 * finishes, parts with features are drawn as plain boxes.
 */
import Module, { type Manifold, type ManifoldToplevel } from "manifold-3d";
import { cuttersFor, type Box3, type Cutter, type Dims, type Feature } from "./features";
import { DRAFT_DETAIL, FULL_DETAIL, VIEW_DETAIL, formSolid, type Form, type SolidOpts } from "./forms";
import type { Axis, Vec3 } from "./geometry";
import { TICKS_PER_INCH } from "./units";

let wasm: ManifoldToplevel | null = null;
let loading: Promise<void> | null = null;

/** Load the CSG engine. `wasmUrl` is needed in the browser build. */
export function initShapes(wasmUrl?: string): Promise<void> {
  if (!loading)
    loading = Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined).then((m) => {
      m.setup();
      wasm = m;
    });
  return loading;
}

export const shapesReady = () => wasm !== null;
/** The loaded CSG library, or null until initShapes finishes. */
export const manifoldLib = () => wasm;

const IN = 1 / TICKS_PER_INCH;
/** How far cutters reach past a surface they open onto, so faces never coincide. */
const OVERSHOOT = 0.02;

/** Another part's solid to remove (joints that cut parts), already placed in this part's frame. */
export interface OtherCut {
  dims: Dims;
  /** Column-major 4x4 matrix, in inches, from the other part's own coordinates to this part's. */
  matrix: number[];
  /** Only remove the part of the overlap inside these bounds (this part's coordinates, ticks). */
  clip?: Box3;
}

/** Grow a box past any part boundary it touches, so the cut opens cleanly. */
function openBox(b: Box3, d: Dims): Box3 {
  const min = [...b.min] as Vec3;
  const max = [...b.max] as Vec3;
  for (let i = 0; i < 3; i++) {
    if (min[i] <= 0.5) min[i] = Math.min(min[i], 0) - OVERSHOOT / IN;
    if (max[i] >= d[i] - 0.5) max[i] = Math.max(max[i], d[i]) + OVERSHOOT / IN;
  }
  return { min, max };
}

function cube(m: ManifoldToplevel, b: Box3): Manifold | null {
  const s = [0, 1, 2].map((i) => (b.max[i] - b.min[i]) * IN) as Vec3;
  if (s.some((x) => !(x > 1e-6))) return null;
  return m.Manifold.cube(s).translate(b.min.map((x) => x * IN) as Vec3);
}

/** Column-major matrix that maps the canonical z axis onto `axis` (and x, y onto the others). */
function axisMatrix(axis: Axis, p: Axis, q: Axis, t: Vec3 = [0, 0, 0]): number[] {
  // Columns are where canonical x, y, z go.
  const col = (a: Axis) => [0, 1, 2].map((i) => (i === a ? 1 : 0));
  return [...col(p), 0, ...col(q), 0, ...col(axis), 0, t[0], t[1], t[2], 1];
}

function cutterSolid(m: ManifoldToplevel, c: Cutter, d: Dims, opts: SolidOpts = FULL_DETAIL): Manifold | null {
  const { Manifold } = m;
  switch (c.kind) {
    case "box":
      return cube(m, openBox(c.box, d));
    case "obox":
    case "form": {
      let b: Manifold | null;
      if (c.kind === "form") b = formSolid(m, c.form, c.size, opts);
      else {
        const sz = c.size.map((x) => x * IN) as Vec3;
        b = sz.some((x) => !(x > 1e-6)) ? null : Manifold.cube(sz);
      }
      if (!b) return null;
      const out = b.transform(c.matrix as any);
      b.delete();
      if (!c.clip?.length) return out;
      // Only inside the clip boxes (the body of a part with tenons added).
      const boxes = c.clip.map((x) => cube(m, openBox(x, d))).filter((x): x is Manifold => !!x);
      const keep = Manifold.union(boxes);
      const clipped = out.intersect(keep);
      for (const x of [out, keep, ...boxes]) x.delete();
      return clipped;
    }
    case "plane": {
      const box = c.within ? openBox(c.within, d) : { min: [-1, -1, -1].map((x) => x * 64) as Vec3, max: d.map((x) => x + 64) as Vec3 };
      const base = cube(m, box);
      if (!base) return null;
      const n = Math.hypot(...c.normal);
      if (!n) return null;
      // Keep the side the normal points to: dot(n, p) > offset (in inches).
      const out = base.trimByPlane(c.normal, (c.offset * IN) / n);
      base.delete();
      return out;
    }
    case "cylinder": {
      const [a, b] = ([0, 1, 2] as Axis[]).filter((i) => i !== c.axis);
      const h = (c.to - c.from) * IN;
      if (!(h > 0) || !(c.radius > 0)) return null;
      // Extend through-faces a hair.
      const from = c.from <= 0.5 ? c.from - OVERSHOOT / IN : c.from;
      const to = c.to >= d[c.axis] - 0.5 ? c.to + OVERSHOOT / IN : c.to;
      const segs = Math.max(24, Math.min(96, Math.round(c.radius * IN * 24)));
      const cyl = Manifold.cylinder((to - from) * IN, c.radius * IN, c.radius * IN, segs);
      const t: Vec3 = [0, 0, 0];
      t[a] = c.center[0] * IN;
      t[b] = c.center[1] * IN;
      t[c.axis] = from * IN;
      const out = cyl.transform(axisMatrix(c.axis, a, b, t) as any);
      cyl.delete();
      return out;
    }
    case "prism": {
      const pts = c.outline.map(([u, v]) => [u * IN, v * IN] as [number, number]);
      const cs = new m.CrossSection([pts], "NonZero");
      const from = c.from <= 0.5 ? c.from - OVERSHOOT / IN : c.from;
      const to = c.to >= d[c.n] - 0.5 ? c.to + OVERSHOOT / IN : c.to;
      const h = (to - from) * IN;
      if (!(h > 0) || cs.isEmpty()) {
        cs.delete();
        return null;
      }
      const ex = cs.extrude(h);
      cs.delete();
      const t: Vec3 = [0, 0, 0];
      t[c.n] = from * IN;
      const out = ex.transform(axisMatrix(c.n, c.u, c.v, t) as any);
      ex.delete();
      return out;
    }
    case "edge": {
      const s = c.size * IN;
      if (!(s > 0)) return null;
      const len = (c.to - c.from) * IN + 2 * OVERSHOOT;
      const t: Vec3 = [0, 0, 0];
      t[c.p] = c.corner[0] * IN;
      t[c.q] = c.corner[1] * IN;
      t[c.along] = c.from * IN - OVERSHOOT;
      const [ip, iq] = c.inward;
      let solid: Manifold;
      if (c.profile === "cove") {
        // A quarter circle centered on the corner.
        const segs = Math.max(32, Math.min(96, Math.round(s * 64)));
        solid = Manifold.cylinder(len, s, s, segs);
      } else if (c.profile === "chamfer") {
        // A square turned 45° and centered on the edge leaves a triangle with legs s.
        const side = s * Math.SQRT2;
        const sq = Manifold.cube([side, side, len], false).translate([-side / 2, -side / 2, 0]);
        solid = sq.rotate([0, 0, 45]);
        sq.delete();
      } else {
        // The corner square minus a cylinder whose center sits s in from both faces.
        const sq = Manifold.cube([s + OVERSHOOT, s + OVERSHOOT, len]).translate([-OVERSHOOT, -OVERSHOOT, 0]);
        const segs = Math.max(32, Math.min(96, Math.round(s * 64)));
        const cyl = Manifold.cylinder(len + 0.2, s, s, segs).translate([s, s, -0.1]);
        const r = sq.subtract(cyl);
        sq.delete();
        cyl.delete();
        solid = r;
      }
      // Canonical shape points into +x/+y; flip to the inward directions, then place.
      const flip = solid.scale([ip, iq, 1]);
      solid.delete();
      const out = flip.transform(axisMatrix(c.along, c.p, c.q, t) as any);
      flip.delete();
      return out;
    }
  }
}

/** The solid for a part (inches, the part's own coordinates). The caller must delete() it. */
export function buildSolid(d: Dims, features: Feature[] = [], others: OtherCut[] = [], form?: Form, opts: SolidOpts = FULL_DETAIL): Manifold | null {
  const m = wasm;
  if (!m) return null;
  let solid = form ? formSolid(m, form, d, opts) : cube(m, { min: [0, 0, 0], max: d });
  if (!solid) return null;
  const cutters: Manifold[] = [];
  for (const f of features)
    for (const c of cuttersFor(f, d)) {
      const s = cutterSolid(m, c, d, opts);
      if (s) cutters.push(s);
    }
  for (const o of others) {
    const box = cube(m, { min: [0, 0, 0], max: o.dims });
    if (!box) continue;
    let placed = box.transform(o.matrix as any);
    box.delete();
    if (o.clip) {
      const clip = cube(m, openBox(o.clip, d));
      if (clip) {
        const c2 = placed.intersect(clip);
        placed.delete();
        clip.delete();
        placed = c2;
      }
    }
    cutters.push(placed);
  }
  if (cutters.length) {
    const all = m.Manifold.union(cutters);
    const next = solid.subtract(all);
    solid.delete();
    all.delete();
    for (const c of cutters) c.delete();
    solid = next;
  }
  return solid;
}

/** Volume of a part in cubic inches (after cuts). */
export function solidVolume(d: Dims, features: Feature[] = [], others: OtherCut[] = [], form?: Form): number | null {
  const s = buildSolid(d, features, others, form);
  if (!s) return null;
  const v = s.volume();
  s.delete();
  return v;
}

export interface MeshData {
  /** Non-indexed triangles, in inches, the part's own coordinates. */
  positions: Float32Array;
  normals: Float32Array;
  /** Per-triangle: which way the surface faces in the part (0 = ends, 1 = faces, 2 = edges). */
  kind: Uint8Array;
  triangles: number;
}

const CREASE = Math.cos((35 * Math.PI) / 180);

/**
 * Triangles for drawing. Flat surfaces stay crisp; curved ones (holes,
 * round-overs, arcs) get smooth normals.
 */
export function solidMesh(solid: Manifold): MeshData {
  const mesh = solid.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  const nt = tv.length / 3;
  const nv = vp.length / np;
  // (Typed arrays and plain loops: the fine meshes run to a couple of hundred thousand triangles.)
  const faceN = new Float32Array(nt * 3);
  // The angle at each corner: normals are blended by it, so a thin sliver
  // next to a big triangle doesn't pull the shading (it would show as a line).
  const corner = new Float32Array(nt * 3);
  const kinds = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = tv[t * 3] * np, b = tv[t * 3 + 1] * np, c = tv[t * 3 + 2] * np;
    const abx = vp[b] - vp[a], aby = vp[b + 1] - vp[a + 1], abz = vp[b + 2] - vp[a + 2];
    const acx = vp[c] - vp[a], acy = vp[c + 1] - vp[a + 1], acz = vp[c + 2] - vp[a + 2];
    const bcx = vp[c] - vp[b], bcy = vp[c + 1] - vp[b + 1], bcz = vp[c + 2] - vp[b + 2];
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    faceN[t * 3] = nx / len;
    faceN[t * 3 + 1] = ny / len;
    faceN[t * 3 + 2] = nz / len;
    const lab = Math.hypot(abx, aby, abz) || 1, lac = Math.hypot(acx, acy, acz) || 1, lbc = Math.hypot(bcx, bcy, bcz) || 1;
    const angle = (x: number) => Math.acos(x > 1 ? 1 : x < -1 ? -1 : x);
    corner[t * 3] = angle((abx * acx + aby * acy + abz * acz) / (lab * lac));
    corner[t * 3 + 1] = angle((-abx * bcx - aby * bcy - abz * bcz) / (lab * lbc));
    corner[t * 3 + 2] = Math.PI - corner[t * 3] - corner[t * 3 + 1];
    // Which grain it shows. A hair of slack so the two triangles of a face cut at
    // exactly 45° agree instead of splitting on rounding (it shows as a two-tone face).
    const x = Math.abs(faceN[t * 3]) + 1e-4, y = Math.abs(faceN[t * 3 + 1]), z = Math.abs(faceN[t * 3 + 2]);
    kinds[t] = x >= y && x >= z ? 0 : y >= z - 1e-4 ? 1 : 2;
  }
  // Corners around each vertex (triangle * 3 + corner), packed.
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < nt * 3; i++) start[tv[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nv);
  const around = new Uint32Array(nt * 3);
  for (let i = 0; i < nt * 3; i++) around[fill[tv[i]]++] = i;

  // Triangles sorted by kind: ends, faces, edges.
  const counts = [0, 0, 0];
  for (let t = 0; t < nt; t++) counts[kinds[t]]++;
  const next = [0, counts[0], counts[0] + counts[1]];
  const positions = new Float32Array(nt * 9);
  const normals = new Float32Array(nt * 9);
  const kind = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const i = next[kinds[t]]++;
    kind[i] = kinds[t];
    const fx = faceN[t * 3], fy = faceN[t * 3 + 1], fz = faceN[t * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const v = tv[t * 3 + k];
      const o = i * 9 + k * 3;
      positions[o] = vp[v * np];
      positions[o + 1] = vp[v * np + 1];
      positions[o + 2] = vp[v * np + 2];
      let sx = 0, sy = 0, sz = 0;
      for (let j = start[v]; j < start[v + 1]; j++) {
        const cn = around[j];
        const u = (cn / 3) | 0;
        const ox = faceN[u * 3], oy = faceN[u * 3 + 1], oz = faceN[u * 3 + 2];
        if (ox * fx + oy * fy + oz * fz < CREASE) continue;
        const w = corner[cn];
        sx += ox * w;
        sy += oy * w;
        sz += oz * w;
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      normals[o] = sx / l;
      normals[o + 1] = sy / l;
      normals[o + 2] = sz / l;
    }
  }
  return { positions, normals, kind, triangles: nt };
}

const meshCache = new Map<string, MeshData | null>();
/** The fine meshes for looking at are big: keep fewer of them. */
const viewCache = new Map<string, MeshData | null>();

/**
 * How finely to build: "full" for snapping, drawings and plans; "draft" while
 * a shape is being dragged; "view" for curved parts at rest in the 3D view.
 */
export type MeshLevel = "draft" | "full" | "view";

/** Cached triangles for a part shape. Returns null until the CSG engine has loaded. */
export function partMeshData(key: string, d: Dims, features: Feature[], others: OtherCut[] = [], form?: Form, level: MeshLevel = "full"): MeshData | null {
  if (!wasm) return null;
  if (level !== "full") key += `~${level}`;
  const cache = level === "view" ? viewCache : meshCache;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let data: MeshData | null = null;
  try {
    const s = buildSolid(d, features, others, form, level === "draft" ? DRAFT_DETAIL : level === "view" ? VIEW_DETAIL : FULL_DETAIL);
    if (s) {
      data = s.numTri() > 0 ? solidMesh(s) : null;
      s.delete();
    }
  } catch (e) {
    console.error("Couldn't build the part shape", e);
  }
  cache.set(key, data);
  trim(level);
  return data;
}

/** Fine meshes kept, by total triangles (each is about 70 bytes): about 100 MB, enough for a room of curved parts. */
const VIEW_TRIANGLES = 1_500_000;

/** Drop the oldest meshes past the cache's limit. */
function trim(level: MeshLevel) {
  if (level !== "view") {
    while (meshCache.size > 400) meshCache.delete(meshCache.keys().next().value!);
    return;
  }
  let total = 0;
  for (const d of viewCache.values()) total += d?.triangles ?? 0;
  while (total > VIEW_TRIANGLES && viewCache.size > 1) {
    const k = viewCache.keys().next().value!;
    total -= viewCache.get(k)?.triangles ?? 0;
    viewCache.delete(k);
  }
}

/** Store a mesh built elsewhere (the display worker). */
export function putMeshData(key: string, level: MeshLevel, data: MeshData | null): void {
  const cache = level === "view" ? viewCache : meshCache;
  const k = level === "full" ? key : `${key}~${level}`;
  cache.set(k, data);
  trim(level);
}

/** Already built at this level (no work to get it)? */
export function hasMeshData(key: string, level: MeshLevel): boolean {
  return (level === "view" ? viewCache : meshCache).has(level === "full" ? key : `${key}~${level}`);
}

/** The material a set of features removes (for highlighting a cut), as mesh data. */
export function removedMeshData(key: string, d: Dims, features: Feature[], form?: Form): MeshData | null {
  const m = wasm;
  if (!m) return null;
  const hit = meshCache.get(`removed|${key}`);
  if (hit !== undefined) return hit;
  let data: MeshData | null = null;
  try {
    const box = form ? formSolid(m, form, d) : cube(m, { min: [0, 0, 0], max: d });
    const cutters: Manifold[] = [];
    for (const f of features)
      for (const c of cuttersFor(f, d)) {
        const s = cutterSolid(m, c, d);
        if (s) cutters.push(s);
      }
    if (box && cutters.length) {
      const all = m.Manifold.union(cutters);
      const r = box.intersect(all);
      data = r.numTri() > 0 ? solidMesh(r) : null;
      r.delete();
      all.delete();
    }
    box?.delete();
    for (const c of cutters) c.delete();
  } catch (e) {
    console.error("Couldn't build the cut highlight", e);
  }
  meshCache.set(`removed|${key}`, data);
  return data;
}

const readyListeners = new Set<() => void>();
/** Subscribe to the CSG engine finishing loading (for React). */
export function onShapesReady(fn: () => void): () => void {
  if (wasm) {
    fn();
    return () => {};
  }
  readyListeners.add(fn);
  void initShapes().then(() => {
    for (const l of readyListeners) l();
    readyListeners.clear();
  });
  return () => readyListeners.delete(fn);
}

/**
 * Bounds of the material one feature removes, in inches (part coordinates),
 * or null when it removes nothing. Used to place callouts on drawings.
 */
export function featureBounds(d: Dims, f: Feature, form?: Form): { min: Vec3; max: Vec3 } | null {
  const m = wasm;
  if (!m) return null;
  const box = form ? formSolid(m, form, d) : cube(m, { min: [0, 0, 0], max: d });
  if (!box) return null;
  const cutters: Manifold[] = [];
  for (const c of cuttersFor(f, d)) {
    const s = cutterSolid(m, c, d);
    if (s) cutters.push(s);
  }
  let out: { min: Vec3; max: Vec3 } | null = null;
  if (cutters.length) {
    const all = m.Manifold.union(cutters);
    const r = box.intersect(all);
    if (r.numTri() > 0) {
      const bb = r.boundingBox();
      out = { min: [...bb.min] as Vec3, max: [...bb.max] as Vec3 };
    }
    r.delete();
    all.delete();
  }
  box.delete();
  for (const c of cutters) c.delete();
  return out;
}
