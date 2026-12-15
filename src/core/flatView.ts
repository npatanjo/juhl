/**
 * 2D views: looking straight at one side of the piece, or one face of a
 * part, with no perspective, on a grid laid in that plane (the way Shapr3D's
 * view cube faces and "look at" work).
 *
 * Plain math, no three.js: directions are unit vectors in world space
 * (x right, y up, z toward the front), points are world ticks.
 */
import type { Vec3 } from "./geometry";
import { partCorners, partMatrix, type Part } from "./model";

export type FlatId = "front" | "back" | "top" | "bottom" | "right" | "left" | "face";

export interface FlatView {
  id: FlatId;
  /** Toward the camera (unit). */
  dir: Vec3;
  /** Up on screen (unit, square to `dir`). */
  up: Vec3;
  /** Shown in the view's corner: "Front", "Top", "Leg, face"... */
  label: string;
  /** Grid lines are counted from here (world ticks); none = the world origin. */
  origin?: Vec3;
  /** The part whose face this looks at. */
  partId?: string;
}

const STANDARD: Record<Exclude<FlatId, "face">, { dir: Vec3; up: Vec3; label: string }> = {
  front: { dir: [0, 0, 1], up: [0, 1, 0], label: "Front" },
  back: { dir: [0, 0, -1], up: [0, 1, 0], label: "Back" },
  top: { dir: [0, 1, 0], up: [0, 0, -1], label: "Top" },
  bottom: { dir: [0, -1, 0], up: [0, 0, 1], label: "Bottom" },
  right: { dir: [1, 0, 0], up: [0, 1, 0], label: "Right side" },
  left: { dir: [-1, 0, 0], up: [0, 1, 0], label: "Left side" },
};

export const STANDARD_IDS = Object.keys(STANDARD) as Exclude<FlatId, "face">[];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** Clean up float dust so a view turned four times lands exactly where it started. */
const tidy = (a: Vec3): Vec3 => a.map((x) => (Math.abs(x) < 1e-9 ? 0 : Math.abs(Math.abs(x) - 1) < 1e-9 ? Math.sign(x) : x)) as Vec3;

export function standardFlat(id: Exclude<FlatId, "face">): FlatView {
  const s = STANDARD[id];
  return { id, dir: [...s.dir], up: [...s.up], label: s.label };
}

/** Screen right in the world for a view. */
export const rightOf = (v: Pick<FlatView, "dir" | "up">): Vec3 => cross(v.up, v.dir);

/** Which standard view looks the way `dir` does, if any. */
function standardFor(dir: Vec3): Exclude<FlatId, "face"> | null {
  for (const id of STANDARD_IDS) if (dot(STANDARD[id].dir, dir) > 0.9999) return id;
  return null;
}

/** The standard view nearest to looking from `dir` (toward the camera). */
export function nearestFlat(dir: Vec3): FlatView {
  let best = STANDARD_IDS[0];
  for (const id of STANDARD_IDS) if (dot(STANDARD[id].dir, dir) > dot(STANDARD[best].dir, dir)) best = id;
  return standardFlat(best);
}

/**
 * Turn a 2D view a quarter turn to the next side, staying 2D: `dx` 1 moves
 * round to the right (front to right side), `dy` 1 moves up over the top
 * (front to top), like Ctrl/⌘+arrows turn the 3D view.
 */
export function turnFlat(v: FlatView, dx: number, dy: number): FlatView {
  // Not over the top: from the top, up does nothing (as the 3D view stops there too).
  if ((dy > 0 && v.dir[1] > 0.99) || (dy < 0 && v.dir[1] < -0.99)) return v;
  let dir = v.dir;
  let up = v.up;
  if (dx) dir = scale(rightOf(v), Math.sign(dx));
  else if (dy) {
    dir = scale(v.up, Math.sign(dy));
    up = scale(v.dir, -Math.sign(dy));
  }
  dir = tidy(dir);
  up = tidy(up);
  const id = standardFor(dir);
  if (v.id !== "face" && id) return standardFlat(id);
  // Turning a face view keeps the grid on the part; it now shows another side of it.
  return { id: "face", dir, up, label: id ? STANDARD[id].label : "Straight on", origin: v.origin, partId: v.partId };
}

/** Roll a 2D view a quarter turn in its own plane (`turns` 1 = clockwise). */
export function rollFlat(v: FlatView, turns: number): FlatView {
  let up = v.up;
  for (let i = 0; i < ((turns % 4) + 4) % 4; i++) up = rightOf({ dir: v.dir, up });
  return { ...v, up: tidy(up) };
}

/**
 * Look straight at a face. `normal` points out of the face; `axes` are the
 * part's own length, thickness and width directions in the world. Up on
 * screen is the part direction lying in the face that's nearest to up (or,
 * for a face turned up or down, nearest to the back), so the part sits
 * square on screen and the grid runs along its edges. `corners` (world
 * ticks) put the grid's origin at the face's lower left corner.
 */
export function faceFlat(normal: Vec3, axes: Vec3[], corners: Vec3[], label: string, partId?: string): FlatView {
  const dir = norm(normal);
  const want: Vec3 = Math.abs(dir[1]) < 0.95 ? [0, 1, 0] : dir[1] > 0 ? [0, 0, -1] : [0, 0, 1];
  let up: Vec3 | null = null;
  let best = -Infinity;
  for (const a of axes) {
    // Only part directions that lie in the face (an angled face may have one, or none).
    const inPlane = sub(a, scale(dir, dot(a, dir)));
    if (Math.hypot(...inPlane) < 0.98) continue;
    const along = norm(inPlane);
    // That direction can run up the screen, or across it.
    for (const c of [along, scale(along, -1), cross(dir, along), cross(along, dir)]) {
      const score = dot(c, want);
      if (score > best + 1e-9) {
        best = score;
        up = c;
      }
    }
  }
  if (!up) {
    const p = sub(want, scale(dir, dot(want, dir)));
    up = Math.hypot(...p) > 1e-6 ? norm(p) : norm(sub([1, 0, 0], scale(dir, dir[0])));
  }
  const v: FlatView = { id: "face", dir: tidy(dir), up: tidy(up), label, partId };
  if (corners.length) {
    const right = rightOf(v);
    const u0 = Math.min(...corners.map((c) => dot(c, right)));
    const v0 = Math.min(...corners.map((c) => dot(c, v.up)));
    const d0 = Math.max(...corners.map((c) => dot(c, v.dir)));
    v.origin = [0, 1, 2].map((i) => right[i] * u0 + v.up[i] * v0 + v.dir[i] * d0) as Vec3;
  }
  return v;
}

/** A point in the view's own coordinates: across (u), up (v) and toward you (w), in ticks. */
export function toPlane(v: Pick<FlatView, "dir" | "up">, p: Vec3): Vec3 {
  return [dot(p, rightOf(v)), dot(p, v.up), dot(p, v.dir)];
}

export function fromPlane(v: Pick<FlatView, "dir" | "up">, q: Vec3): Vec3 {
  const r = rightOf(v);
  return [0, 1, 2].map((i) => r[i] * q[0] + v.up[i] * q[1] + v.dir[i] * q[2]) as Vec3;
}

/** How far points spread across and up the view (ticks), or null for none. */
export function extentsIn(v: Pick<FlatView, "dir" | "up">, points: Vec3[]): { u: [number, number]; v: [number, number]; w: [number, number] } | null {
  if (!points.length) return null;
  const u: [number, number] = [Infinity, -Infinity];
  const vv: [number, number] = [Infinity, -Infinity];
  const w: [number, number] = [Infinity, -Infinity];
  for (const p of points) {
    const q = toPlane(v, p);
    u[0] = Math.min(u[0], q[0]);
    u[1] = Math.max(u[1], q[0]);
    vv[0] = Math.min(vv[0], q[1]);
    vv[1] = Math.max(vv[1], q[1]);
    w[0] = Math.min(w[0], q[2]);
    w[1] = Math.max(w[1], q[2]);
  }
  return { u, v: vv, w };
}

/**
 * Grid spacing for a zoom level, in inches. `minor` lines are at least
 * 2 x `minPx` apart and show fully; the next finer step (`fine`) fades in as
 * it opens up from `minPx` to 2 x `minPx` (`fade` 0 to 1), so zooming never
 * pops lines in or out. Each step is a whole number of the one before, so
 * lines carry on as they change role. `major` lines are stronger: every inch
 * while the grid is in fractions, every foot while it's in inches.
 */
const LADDER = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 3, 6, 12, 48, 240];

export function gridStep(pxPerInch: number, minPx = 9): { fine: number; minor: number; major: number; fade: number } {
  let i = LADDER.findIndex((s) => s * pxPerInch >= minPx * 2);
  if (i < 0) i = LADDER.length - 1;
  const minor = LADDER[i];
  const fine = i > 0 ? LADDER[i - 1] : minor;
  const finePx = fine * pxPerInch;
  const fade = fine === minor ? 1 : Math.max(0, Math.min(1, (finePx - minPx) / minPx));
  const major = minor <= 1 / 4 ? 1 : minor <= 3 ? 12 : minor <= 12 ? 48 : 240;
  return { fine, minor, major, fade };
}

/** The grid step as a woodworker writes it: 1/16", 1/4", 1", 6", 1'. */
export function gridLabel(inchesStep: number): string {
  if (inchesStep >= 12 && inchesStep % 12 === 0) return `${inchesStep / 12}'`;
  if (inchesStep >= 1) return `${inchesStep}"`;
  const d = Math.round(1 / inchesStep);
  return `1/${d}"`;
}

/**
 * Look straight at the face of `part` that points along `normal` (world):
 * the grid runs along the part's own edges, starting at that face's corner.
 */
export function partFaceFlat(part: Part, normal: Vec3, name: string): FlatView {
  const m = partMatrix(part);
  const axes: Vec3[] = [0, 1, 2].map((c) => norm([m[c * 4], m[c * 4 + 1], m[c * 4 + 2]]));
  return faceFlat(normal, axes, partCorners(part), name, part.id);
}
