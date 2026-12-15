/**
 * Cut to touching part: when two parts overlap (a rail pushed into a leg),
 * trim one so it fits the other.
 *
 * - Butt: trim it back flat to the other part's face, at whatever angle they
 *   meet. A square trim just shortens the part; an angled one shortens it to
 *   its longest point and adds an angled cut ("Cut to fit").
 * - Notch: cut the other part's shape out of it where they overlap, so it
 *   wraps around the other part.
 *
 * The cut is worked out once and stored in the part's own coordinates.
 */
import type { Dims, Feature, PartCut } from "./features";
import { intersects, type Vec3 } from "./geometry";
import { isMade, localSize, localToWorld, newId, partMatrix, partWorldBox, type Part, type Project } from "./model";
import { resizePart } from "./reshape";
import { overlapVolume, worldSolid } from "./snapping";
import { shapesReady } from "./shape";

export type FitMode = "butt" | "notch";

/** Overlap this small (cubic inches) is just touching. */
const OVERLAP_MIN = 1e-3;

/** A part's own axes in the world (unit vectors) and its origin (ticks). */
function axesOf(p: Part): { t: Vec3; R: [Vec3, Vec3, Vec3] } {
  const t = localToWorld(p, [0, 0, 0]);
  const col = (i: number): Vec3 => {
    const e: Vec3 = [0, 0, 0];
    e[i] = 64;
    const w = localToWorld(p, e);
    return [(w[0] - t[0]) / 64, (w[1] - t[1]) / 64, (w[2] - t[2]) / 64];
  };
  return { t, R: [col(0), col(1), col(2)] };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * Parts that overlap `id` (more than just touching). Uses real solids when the
 * shape engine is ready, otherwise boxes. `features` gives a part's cuts.
 */
export function overlappingParts(project: Project, id: string, features: (p: Part) => Feature[] = (p) => p.features ?? []): Part[] {
  const a = project.parts.find((p) => p.id === id);
  if (!a) return [];
  const shrink = (b: { min: Vec3; max: Vec3 }) => ({ min: b.min.map((x) => x + 0.5) as Vec3, max: b.max.map((x) => x - 0.5) as Vec3 });
  const boxA = shrink(partWorldBox(a));
  const cands = project.parts.filter((p) => p.id !== id && !p.hidden && intersects(boxA, shrink(partWorldBox(p))));
  if (!cands.length || !shapesReady()) return cands;
  const sa = worldSolid(a, features(a));
  if (!sa) return cands;
  try {
    return cands.filter((p) => {
      const sb = worldSolid(p, features(p));
      if (!sb) return true;
      try {
        return overlapVolume(sa, sb) > OVERLAP_MIN;
      } finally {
        sb.delete();
      }
    });
  } finally {
    sa.delete();
  }
}

/**
 * The plane (in A's own coordinates) to trim A back to B's face: removes
 * where dot(normal, p) > offset. B's face is the one A comes in through: of
 * the faces A's middle is outside of, the one A goes least far past (a rail
 * pushed into a leg enters through the leg's face; a rail just under a
 * crossing slat is trimmed to the slat's underside, not its side). Null when
 * A's middle is inside B (nothing sensible to keep).
 */
export function buttPlane(a: Part, b: Part): { normal: Vec3; offset: number } | null {
  const A = axesOf(a);
  const B = axesOf(b);
  const db = localSize(b);
  const da = localSize(a);
  const cA = localToWorld(a, [da[0] / 2, da[1] / 2, da[2] / 2]);
  const corners: Vec3[] = [];
  for (const x of [0, da[0]]) for (const y of [0, da[1]]) for (const z of [0, da[2]]) corners.push(localToWorld(a, [x, y, z]));
  let best: { n: Vec3; pt: Vec3; d: number; past: number } | null = null;
  for (let i = 0; i < 3; i++)
    for (const side of [0, 1]) {
      const n: Vec3 = side ? B.R[i] : (B.R[i].map((x) => -x) as Vec3);
      const local: Vec3 = [0, 0, 0];
      local[i] = side ? db[i] : 0;
      const pt = localToWorld(b, local);
      const d = dot(sub(cA, pt), n);
      if (d <= 0) continue;
      // How far A reaches past this face into B (at most through B).
      const past = Math.min(db[i], Math.max(...corners.map((c) => dot(sub(pt, c), n))));
      if (past <= 0) continue;
      if (!best || past < best.past - 0.5 || (Math.abs(past - best.past) <= 0.5 && d > best.d)) best = { n, pt, d, past };
    }
  if (!best) return null;
  // Remove where dot(world(p) - pt, n) < 0, with world(p) = t + R p:
  // dot(R p, n) < dot(pt - t, n)  <=>  dot(p, -R^T n) > -dot(pt - t, n).
  const rtn: Vec3 = [dot(A.R[0], best.n), dot(A.R[1], best.n), dot(A.R[2], best.n)];
  const normal = rtn.map((x) => -x) as Vec3;
  const offset = -dot(sub(best.pt, A.t), best.n);
  return { normal, offset };
}

/** The part of a box (0..d) kept by a plane cut (dot(n, p) <= offset): its range along the length, or null if nothing's left. */
function keptLengthRange(d: Dims, n: Vec3, offset: number): [number, number] | null {
  const corners: Vec3[] = [];
  for (const x of [0, d[0]]) for (const y of [0, d[1]]) for (const z of [0, d[2]]) corners.push([x, y, z]);
  const pts: Vec3[] = corners.filter((c) => dot(n, c) <= offset + 1e-6);
  // Where the box's edges cross the plane.
  for (let i = 0; i < 8; i++)
    for (let j = i + 1; j < 8; j++) {
      const a = corners[i];
      const b = corners[j];
      const diff = [0, 1, 2].filter((k) => a[k] !== b[k]).length;
      if (diff !== 1) continue;
      const fa = dot(n, a) - offset;
      const fb = dot(n, b) - offset;
      if (fa * fb >= 0) continue;
      const t = fa / (fa - fb);
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]);
  return [Math.min(...xs), Math.max(...xs)];
}

/** Is the plane square to the part's length (a plain crosscut)? */
const isSquare = (n: Vec3) => Math.abs(n[0]) / (Math.hypot(n[0], n[1], n[2]) || 1) > 0.99999;

/**
 * A's column-major matrix (inches) from B's own coordinates to A's: B's box
 * placed in A, for a notch.
 */
export function boxInPart(a: Part, b: Part): number[] {
  const ma = partMatrix(a);
  const mb = partMatrix(b);
  // Invert A's rigid matrix: R^T and -R^T t.
  const R = [0, 1, 2].map((c) => [ma[c * 4], ma[c * 4 + 1], ma[c * 4 + 2]]); // columns
  const t = [ma[12], ma[13], ma[14]];
  const inv = (v: number[], w: number) => {
    // R^T (v) - w * R^T t
    return R.map((col) => col[0] * v[0] + col[1] * v[1] + col[2] * v[2] - w * (col[0] * t[0] + col[1] * t[1] + col[2] * t[2]));
  };
  const out: number[] = [];
  for (let c = 0; c < 4; c++) {
    const v = [mb[c * 4], mb[c * 4 + 1], mb[c * 4 + 2]];
    out.push(...inv(v, c === 3 ? 1 : 0), c === 3 ? 1 : 0);
  }
  return out;
}

/**
 * Part `a` cut to fit `b`. Returns `a` unchanged when there's nothing to cut.
 * `replace` swaps out an earlier fit cut (to fit again after moving things).
 */
export function cutToPart(a: Part, b: Part, mode: FitMode, replace?: string): Part {
  const base: Part = replace ? { ...a, features: (a.features ?? []).filter((f) => f.id !== replace) } : a;
  const id = replace ?? newId("feat");
  if (mode === "notch") {
    // Around a turned or oval part, the notch follows its shape (a coped end), not its box.
    const f: PartCut = { id, type: "part-cut", mode: "notch", to: b.id, toName: b.name, box: localSize(b), matrix: boxInPart(base, b), ...(isMade(b) ? { form: b.form } : {}) };
    return { ...base, features: [...(base.features ?? []), f] };
  }
  const plane = buttPlane(base, b);
  if (!plane) return a;
  const d = localSize(base);
  const kept = keptLengthRange(d, plane.normal, plane.offset);
  if (!kept) return a;
  let part = base;
  let { offset } = plane;
  // Made parts keep their shape's length; boards get shorter so the cut list is right.
  if (!isMade(base)) {
    const square = isSquare(plane.normal);
    const hi = square ? Math.round(kept[1]) : Math.ceil(kept[1] - 1e-6);
    const lo = square ? Math.round(kept[0]) : Math.floor(kept[0] + 1e-6);
    if (hi < d[0] && hi > lo) part = resizePart(part, 0, true, hi);
    if (lo > 0 && hi > lo) {
      part = resizePart(part, 0, false, hi - lo);
      // The part's own coordinates now start at `lo`.
      offset -= plane.normal[0] * lo;
    }
    if (square) return part;
  }
  const f: PartCut = { id, type: "part-cut", mode: "butt", to: b.id, toName: b.name, normal: plane.normal, offset };
  return { ...part, features: [...(part.features ?? []), f] };
}
