/**
 * Where two parts at different angles touch, worked out from their real
 * shapes: cut ends, moved corners, turned and oval sections. Joints use it
 * when the box math in joints.ts can't, because one part is turned at an
 * angle to the other (a raked chair rail meeting an upright leg).
 *
 * Everything is measured in A's frame (see frame.ts), where A's box is square
 * to the axes. The contact is always on one of A's six box faces, the way a
 * woodworker joins to the end, face or edge of a board. A's box face doesn't
 * have to be where A's wood ends: an end cut to an angle meets the other part
 * a little inside its box, and the contact plane is put midway along that cut.
 */
import type { Manifold, ManifoldToplevel } from "manifold-3d";
import { qconj, qToMatrix } from "./frame";
import { DRAFT_DETAIL } from "./forms";
import { intersects, type Axis, type Box, type Contact, type Vec3 } from "./geometry";
import { localSize, partBox, partFrame, partMatrix, shapeKey, type Part } from "./model";
import { buildSolid, manifoldLib } from "./shape";
import { TICKS_PER_INCH, type Ticks } from "./units";

export interface SolidContact {
  contact: Contact;
  /** A's depth behind the contact plane, along the contact axis (ticks). */
  through: Ticks;
  /** B's depth past the contact plane, inside the contact's outline (ticks). */
  bite: Ticks;
}

const IN = 1 / TICKS_PER_INCH;
/** A gap this small (ticks) still counts as touching. */
const GAP = 2;
/** B only grazing the rim of A's face doesn't count (ticks). */
const RIM = 2;
/** How far past the face to look for B's outline, for faces that meet at a slight angle (ticks). */
const REACH = 16;
/** How far into A's box B may come and still be touching, at most (ticks). */
const INTO = 64;
/** Contacts narrower than this either way don't count (ticks). */
const MIN_SPAN = 8;
/** Overlap below this (cubic inches) is nothing. */
const NOTHING = 1e-7;

/**
 * Column-major 4x4 (inches) from P's own coordinates to A's frame: P's
 * placement in the world, then A's frame turned back to square.
 */
export function frameMatrix(a: Part, p: Part): number[] {
  const m = partMatrix(p);
  const r = qToMatrix(qconj(partFrame(a)));
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < 3; i++) out[c * 4 + i] = r[i * 3] * m[c * 4] + r[i * 3 + 1] * m[c * 4 + 1] + r[i * 3 + 2] * m[c * 4 + 2];
    out[c * 4 + 3] = m[c * 4 + 3];
  }
  return out;
}

/** The inverse of a rigid column-major 4x4 (rotation and shift only). */
export function invertRigid(m: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[j * 4 + i] = m[i * 4 + j];
  for (let i = 0; i < 3; i++) out[12 + i] = -(out[i] * m[12] + out[4 + i] * m[13] + out[8 + i] * m[14]);
  out[15] = 1;
  return out;
}

/** A point (inches) through a column-major 4x4. */
export function applyMatrix(m: number[], v: Vec3): Vec3 {
  return [0, 1, 2].map((i) => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2] + m[12 + i]) as Vec3;
}

/** P's box (ticks) as seen in A's frame: the box around its eight corners. */
function boxInFrame(a: Part, p: Part): Box {
  const m = frameMatrix(a, p);
  const d = localSize(p);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [0, d[0]])
    for (const y of [0, d[1]])
      for (const z of [0, d[2]]) {
        const c = applyMatrix(m, [x * IN, y * IN, z * IN]);
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], c[i] / IN);
          max[i] = Math.max(max[i], c[i] / IN);
        }
      }
  return { min, max };
}

/** P's solid placed in A's frame (inches). The caller deletes it. */
function placed(p: Part, a: Part): Manifold | null {
  const s = buildSolid(localSize(p), p.features ?? [], [], p.form, DRAFT_DETAIL);
  if (!s) return null;
  const out = s.transform(frameMatrix(a, p) as any);
  s.delete();
  return out;
}

/** The box around the part of `solid` inside `box` (both in ticks), or null when none of it is. */
function within(m: ManifoldToplevel, solid: Manifold, box: Box): Box | null {
  const size = [0, 1, 2].map((i) => (box.max[i] - box.min[i]) * IN) as Vec3;
  if (size.some((x) => !(x > 1e-6))) return null;
  const cube = m.Manifold.cube(size).translate(box.min.map((x) => x * IN) as Vec3);
  const cut = solid.intersect(cube);
  cube.delete();
  try {
    if (cut.isEmpty() || cut.volume() < NOTHING) return null;
    const bb = cut.boundingBox();
    return { min: [0, 1, 2].map((i) => bb.min[i] / IN) as Vec3, max: [0, 1, 2].map((i) => bb.max[i] / IN) as Vec3 };
  } finally {
    cut.delete();
  }
}

/**
 * How far from the plane `p` (in direction `dir` along `ax`, inside the
 * pencil `box`, whose cross-section is all that's used) to the far side of
 * the first stretch of solid: any air before it, then the solid up to its
 * first break. At most `most` ticks; steps in 1/16" slices.
 */
function solidRun(m: ManifoldToplevel, solid: Manifold, box: Box, ax: Axis, p: number, dir: 1 | -1, most: number): number {
  const STEP = 4;
  let run = 0;
  let inSolid = false;
  while (run < most) {
    const slice: Box = { min: [...box.min] as Vec3, max: [...box.max] as Vec3 };
    const from = p + dir * run;
    const to = p + dir * Math.min(most, run + STEP);
    slice.min[ax] = Math.min(from, to);
    slice.max[ax] = Math.max(from, to);
    const hit = !!within(m, solid, slice);
    if (inSolid && !hit) break;
    inSolid ||= hit;
    run = Math.min(most, run + STEP);
  }
  return inSolid ? run : most;
}

const others = (ax: Axis) => ([0, 1, 2] as Axis[]).filter((i) => i !== ax) as [Axis, Axis];

function compute(m: ManifoldToplevel, a: Part, b: Part, only?: Axis): SolidContact | null {
  const ba = partBox(a);
  const bb = boxInFrame(a, b);
  const grown: Box = { min: ba.min.map((x) => x - REACH) as Vec3, max: ba.max.map((x) => x + REACH) as Vec3 };
  if (!intersects(grown, bb)) return null;
  // The faces of A's box that B comes near.
  const faces: { ax: Axis; side: 1 | -1; plane: number; depth: number; face: Box }[] = [];
  for (let ax = 0 as Axis; ax < 3; ax = (ax + 1) as Axis)
    for (const side of [1, -1] as const) {
      if (only !== undefined && ax !== only) continue;
      const plane = side > 0 ? ba.max[ax] : ba.min[ax];
      const depth = Math.min(INTO, (ba.max[ax] - ba.min[ax]) / 2);
      const face: Box = { min: [...ba.min] as Vec3, max: [...ba.max] as Vec3 };
      for (const o of others(ax)) {
        face.min[o] += RIM;
        face.max[o] -= RIM;
      }
      face.min[ax] = side > 0 ? plane - depth : plane - REACH;
      face.max[ax] = side > 0 ? plane + REACH : plane + depth;
      if (face.max[others(ax)[0]] > face.min[others(ax)[0]] && face.max[others(ax)[1]] > face.min[others(ax)[1]] && intersects(face, bb))
        faces.push({ ax, side, plane, depth, face });
    }
  if (!faces.length) return null;
  const sb = placed(b, a);
  const sa = placed(a, a);
  try {
    if (!sa || !sb) return null;
    let best: { ax: Axis; side: 1 | -1; plane: number; rect: Box; area: number } | null = null;
    for (const f of faces) {
      const { ax, side, plane, depth } = f;
      // Touching: some of B within GAP of the face (or inside A's box, up to `depth`).
      const touch: Box = { min: [...f.face.min] as Vec3, max: [...f.face.max] as Vec3 };
      touch.min[ax] = side > 0 ? plane - depth : plane - GAP;
      touch.max[ax] = side > 0 ? plane + GAP : plane + depth;
      if (!within(m, sb, touch)) continue;
      // The outline: B's shadow on the face, looking a little further out for faces that meet at a slight angle.
      const reach = within(m, sb, f.face);
      if (!reach) continue;
      const [o1, o2] = others(ax);
      const rect: Box = { min: [0, 0, 0], max: [0, 0, 0] };
      for (const o of [o1, o2]) {
        rect.min[o] = Math.round(Math.max(ba.min[o], reach.min[o]));
        rect.max[o] = Math.round(Math.min(ba.max[o], reach.max[o]));
      }
      const s1 = rect.max[o1] - rect.min[o1];
      const s2 = rect.max[o2] - rect.min[o2];
      if (s1 < MIN_SPAN || s2 < MIN_SPAN) continue;
      const area = s1 * s2;
      if (best && area <= best.area) continue;
      // Where A's wood ends and B's begins inside the outline: the joint line is midway.
      const col: Box = { min: [...rect.min] as Vec3, max: [...rect.max] as Vec3 };
      col.min[ax] = side > 0 ? plane - depth : plane - GAP;
      col.max[ax] = side > 0 ? plane + GAP : plane + depth;
      const aw = within(m, sa, col);
      const aEnd = !aw ? plane : side > 0 ? Math.min(plane, aw.max[ax]) : Math.max(plane, aw.min[ax]);
      const bStart = side > 0 ? reach.min[ax] : reach.max[ax];
      const p = Math.round((aEnd + bStart) / 2);
      rect.min[ax] = rect.max[ax] = p;
      best = { ax, side, plane: p, rect, area };
    }
    if (!best) return null;
    const { ax, side, plane: p, rect } = best;
    // B's depth past the joint line, through the middle of the contact (B may lean, so not across all of it).
    const far: Box = { min: [...rect.min] as Vec3, max: [...rect.max] as Vec3 };
    for (const o of others(ax)) {
      const mid = (rect.min[o] + rect.max[o]) / 2;
      const half = Math.max(1, (rect.max[o] - rect.min[o]) / 8);
      far.min[o] = mid - half;
      far.max[o] = mid + half;
    }
    far.min[ax] = side > 0 ? p : bb.min[ax] - 1;
    far.max[ax] = side > 0 ? bb.max[ax] + 1 : p;
    const fb = within(m, sb, far);
    let bite = fb ? Math.round(side > 0 ? fb.max[ax] - p : p - fb.min[ax]) : 0;
    let through = side > 0 ? p - ba.min[ax] : ba.max[ax] - p;
    // A bent shell is mostly air inside its box: count only the wood next to the joint line.
    if (b.form?.kind === "bent") bite = solidRun(m, sb, far, ax, p, side, bite);
    if (a.form?.kind === "bent") {
      const back: Box = { min: [...far.min] as Vec3, max: [...far.max] as Vec3 };
      back.min[ax] = side > 0 ? ba.min[ax] - 1 : p;
      back.max[ax] = side > 0 ? p : ba.max[ax] + 1;
      through = solidRun(m, sa, back, ax, p, side > 0 ? -1 : 1, through);
    }
    return { contact: { axis: ax, side, plane: p, rect, area: best.area }, through, bite };
  } finally {
    sa?.delete();
    sb?.delete();
  }
}

/** Everything that decides where a part's wood is. */
const placeKey = (p: Part) => `${shapeKey(p)}@${p.pos.join(",")}|${p.rot.join(",")}|${(p.frame ?? []).join(",")}`;

const cache = new Map<string, SolidContact | null>();

/**
 * Where B touches one of A's box faces, from their shapes. Null when they
 * don't touch; undefined until the CSG engine has loaded. `only` limits it to
 * the two faces square to one axis of A's frame (its ends, for a tenon): a
 * coped end can also show B alongside A's faces.
 */
export function solidContact(a: Part, b: Part, only?: Axis): SolidContact | null | undefined {
  const m = manifoldLib();
  if (!m) return undefined;
  const key = `${placeKey(a)}#${placeKey(b)}#${only ?? ""}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out: SolidContact | null = null;
  try {
    out = compute(m, a, b, only);
  } catch (e) {
    console.error("Couldn't work out where the parts touch", e);
  }
  cache.set(key, out);
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return out;
}

/**
 * How much of a box (ticks, in A's frame) lies inside B's wood, from 0 to 1.
 * Undefined until the CSG engine has loaded.
 */
export function shareInside(a: Part, b: Part, box: Box): number | undefined {
  const m = manifoldLib();
  if (!m) return undefined;
  const size = [0, 1, 2].map((i) => (box.max[i] - box.min[i]) * IN) as Vec3;
  const vol = size[0] * size[1] * size[2];
  if (!(vol > 0)) return 1;
  const sb = placed(b, a);
  if (!sb) return undefined;
  const cube = m.Manifold.cube(size).translate(box.min.map((x) => x * IN) as Vec3);
  const cut = sb.intersect(cube);
  const v = cut.volume();
  for (const x of [sb, cube, cut]) x.delete();
  return v / vol;
}
