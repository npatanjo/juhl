/**
 * Made parts: things that aren't cut square from a board or sheet.
 *
 * - turned: a profile spun round the part's length. Wood on a lathe, clay on
 *   a wheel, spun metal, or a lamp shade (a thin open shell).
 * - tube: bent metal tube along a path of points, with a bend radius.
 * - bent: a curve swept across the part's width. Bent plywood shells, leather
 *   or canvas slings.
 * - cushion: a foam cushion or pad with a cover.
 * - hardware: bought parts with a shape, like a swivel base or a lamp kit.
 *
 * Each form has a native size. The part's length and width stretch it, so the
 * push/pull dots work the same as on boards; `bakeForm` gives the form at the
 * part's actual size for drawings and plans. All lengths are ticks.
 */
import type { Vec3 } from "./geometry";
import { inches, type Ticks } from "./units";

export interface ProfilePoint {
  /** Distance along the axis from the bottom (the part's End 1). */
  x: Ticks;
  /** Radius at that point. */
  r: Ticks;
  /** A crisp corner instead of a smooth curve through this point. */
  sharp?: boolean;
}

export interface TurnedForm {
  kind: "turned";
  /** Outside of the piece, bottom to top. Closed to the axis at both ends unless hollow. */
  profile: ProfilePoint[];
  /** Hollow, with walls this thick (clay, spun metal, shades). */
  wall?: Ticks;
  /** Hollow pieces: thickness of the closed bottom. */
  base?: Ticks;
  /** Hollow pieces: open at the bottom too (shades, spun flares). */
  openBottom?: boolean;
  /** Solid pieces: a hole straight through on the axis (a lamp cord). */
  bore?: Ticks;
  /** Clay: glaze id (see materials.ts). */
  glaze?: string;
}

export interface TubeForm {
  kind: "tube";
  /** Outside diameter. */
  od: Ticks;
  /** Wall thickness. */
  wall: Ticks;
  /** Bend radius at the centerline. */
  bend: Ticks;
  /** Centerline points. Corners are bent at `bend`. */
  path: Vec3[];
  /** Joined back to the first point (a loop). */
  closed?: boolean;
}

export interface CurvePoint {
  x: Ticks;
  y: Ticks;
  sharp?: boolean;
}

export interface BentForm {
  kind: "bent";
  /** Centerline in the part's length-thickness plane, swept across the width. */
  curve: CurvePoint[];
  /** Thickness of the shell, sling or strap. */
  thick: Ticks;
  /** How far the middle of the width bows up (a dished seat). */
  dish?: Ticks;
}

export type CushionStyle = "boxed" | "knife" | "bun";

export interface CushionForm {
  kind: "cushion";
  /** Foam thickness. */
  thick: Ticks;
  /** How much the middle crowns above the edges. */
  crown: Ticks;
  style: CushionStyle;
  /** Button tufts: rows across the length, columns across the width. */
  tufts?: [number, number];
  piping?: boolean;
  /** Foam id (see materials.ts). */
  foam: string;
}

export type HardwareModel = "swivel-base" | "lamp-kit" | "wall-standard" | "shelf-bracket";

/** Slot spacing on wall standards (centers). */
export const STANDARD_PITCH = inches(1);

export interface HardwareForm {
  kind: "hardware";
  model: HardwareModel;
  /** Swivel bases: number of legs. */
  arms?: number;
}

export type Form = TurnedForm | TubeForm | BentForm | CushionForm | HardwareForm;
export type FormKind = Form["kind"];

// ---------------------------------------------------------------------------
// Curves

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

/** The outside of a turned piece as [x, r] samples in ticks (finished size). */
export function profileSamples(f: TurnedForm, per = 12): [number, number][] {
  return smoothCurve(
    f.profile.map((p) => ({ a: p.x, b: p.r, sharp: p.sharp })),
    per,
  ).map(([x, r]) => [x, Math.max(0, r)]);
}

/** A bent form's centerline as [x, y] samples in ticks. */
export function curveSamples(f: BentForm, per = 12): [number, number][] {
  return smoothCurve(
    f.curve.map((p) => ({ a: p.x, b: p.y, sharp: p.sharp })),
    per,
  );
}

/** Both faces of a bent form, as one closed outline ([x, y] ticks, not yet shifted to 0). */
export function bentOutline(f: BentForm, per = 12): [number, number][] {
  const c = curveSamples(f, per);
  const h = f.thick / 2;
  const normals = c.map((_, i) => {
    const a = c[Math.max(0, i - 1)];
    const b = c[Math.min(c.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  });
  const top = c.map((p, i) => [p[0] + normals[i][0] * h, p[1] + normals[i][1] * h] as [number, number]);
  const bottom = c.map((p, i) => [p[0] - normals[i][0] * h, p[1] - normals[i][1] * h] as [number, number]);
  return [...bottom, ...top.reverse()];
}

export function polylineLength(pts: [number, number][]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

// ---------------------------------------------------------------------------
// Tube geometry

export interface TubeRun {
  /** Straight pieces between bends, centerline (ticks). */
  straights: { from: Vec3; to: Vec3 }[];
  /** Bends: the corner point, the arc's start and end, its center and angle (degrees). */
  bends: { corner: Vec3; start: Vec3; end: Vec3; center: Vec3; angle: number; radius: number }[];
  /** Centerline length (ticks), straights plus arcs. */
  length: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Lay out the straights and bends of a tube path. Bends that don't fit get a smaller radius. */
export function tubeRun(f: TubeForm): TubeRun {
  const pts = f.path.filter((p, i, a) => i === 0 || len(sub(p, a[i - 1])) > 0.5);
  const closed = !!f.closed && pts.length >= 3;
  const n = pts.length;
  const bends: TubeRun["bends"] = [];
  // Trim distance at each corner.
  const trim = new Array(n).fill(0);
  const cornerIdx = closed ? [...Array(n).keys()] : [...Array(Math.max(0, n - 2)).keys()].map((i) => i + 1);
  const info = new Map<number, { u1: Vec3; u2: Vec3; theta: number; R: number }>();
  for (const i of cornerIdx) {
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const u1 = norm(sub(pts[i], prev));
    const u2 = norm(sub(next, pts[i]));
    const c = Math.max(-1, Math.min(1, dot(u1, u2)));
    const theta = Math.acos(c);
    if (theta < 1e-3) continue;
    const half = Math.tan(theta / 2);
    // Never use more than half of either neighbouring straight.
    const room = Math.min(len(sub(pts[i], prev)), len(sub(next, pts[i]))) / 2;
    const R = Math.min(f.bend, room / half);
    trim[i] = R * half;
    info.set(i, { u1, u2, theta, R });
  }
  const straights: TubeRun["straights"] = [];
  const segs = closed ? n : n - 1;
  let length = 0;
  for (let s = 0; s < segs; s++) {
    const a = pts[s];
    const b = pts[(s + 1) % n];
    const u = norm(sub(b, a));
    const from = add(a, scale(u, trim[s]));
    const to = sub(b, scale(u, trim[(s + 1) % n]));
    if (len(sub(to, from)) > 0.01) {
      straights.push({ from, to });
      length += len(sub(to, from));
    }
  }
  for (const i of cornerIdx) {
    const k = info.get(i);
    if (!k) continue;
    const start = sub(pts[i], scale(k.u1, trim[i]));
    const end = add(pts[i], scale(k.u2, trim[i]));
    const toCenter = norm(sub(k.u2, k.u1));
    const center = add(start, scale(toCenter, k.R));
    // Correct the center: it sits R from start, square to u1, in the bend plane.
    const inward = norm(sub(toCenter, scale(k.u1, dot(toCenter, k.u1))));
    const c2 = add(start, scale(inward, k.R));
    bends.push({ corner: pts[i], start, end, center: c2 ?? center, angle: (k.theta * 180) / Math.PI, radius: k.R });
    length += k.R * k.theta;
  }
  return { straights, bends, length };
}

function tubeExtent(f: TubeForm): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of f.path)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  if (!f.path.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

// ---------------------------------------------------------------------------
// Sizes

/** The form's own size [length, thickness, width] at scale 1 (width may be free: 0). */
export function nativeSize(f: Form): Vec3 {
  switch (f.kind) {
    case "turned": {
      // From the points you placed, so sizes read as you typed them (the curve may bulge a hair past them).
      const h = Math.max(...f.profile.map((p) => p.x)) - Math.min(...f.profile.map((p) => p.x));
      const d = 2 * Math.max(...f.profile.map((p) => p.r));
      return [h, d, d];
    }
    case "tube": {
      const e = tubeExtent(f);
      return [0, 1, 2].map((i) => e.max[i] - e.min[i] + f.od) as Vec3;
    }
    case "bent": {
      const o = bentOutline(f, 6);
      const xs = o.map((p) => p[0]);
      const ys = o.map((p) => p[1]);
      return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys) + Math.abs(f.dish ?? 0), 0];
    }
    case "cushion":
      return [0, f.thick + f.crown, 0];
    case "hardware":
      return [0, 0, 0];
  }
}

/** The part's own size [length, thickness, width] for a form at a part's length and width. */
export function formDims(f: Form, length: Ticks, width: Ticks): Vec3 {
  switch (f.kind) {
    case "turned":
      return [length, width, width];
    case "tube":
    case "bent":
      return [length, nativeSize(f)[1], width];
    case "cushion":
      return [length, f.thick + f.crown, width];
    case "hardware":
      if (f.model === "wall-standard") return [length, inches(5 / 8), width];
      if (f.model === "shelf-bracket") return [length, inches(3 / 16), width];
      return [length, width, width];
  }
}

/**
 * The form at a part's actual size: profiles and paths stretched to the
 * part's length and width, and moved so the solid starts at 0.
 */
export function bakeForm(f: Form, length: Ticks, width: Ticks): Form {
  switch (f.kind) {
    case "turned": {
      const [h, d] = nativeSize(f);
      // The bottom point may not sit at 0 (a dot dragged up): the piece always starts at 0.
      const x0 = Math.min(...f.profile.map((p) => p.x));
      const sx = h > 0 ? length / h : 1;
      const sr = d > 0 ? width / d : 1;
      if (sx === 1 && sr === 1 && x0 === 0) return f;
      return { ...f, profile: f.profile.map((p) => ({ ...p, x: (p.x - x0) * sx, r: p.r * sr })) };
    }
    case "tube": {
      const e = tubeExtent(f);
      const h = f.od / 2;
      const cx = e.max[0] - e.min[0];
      const cz = e.max[2] - e.min[2];
      const sx = cx > 0 ? Math.max(0, length - f.od) / cx : 1;
      const sz = cz > 0 ? Math.max(0, width - f.od) / cz : 1;
      return {
        ...f,
        path: f.path.map((p) => [(p[0] - e.min[0]) * sx + h, p[1] - e.min[1] + h, (p[2] - e.min[2]) * sz + h] as Vec3),
      };
    }
    case "bent": {
      const o = bentOutline(f, 6);
      const minX = Math.min(...o.map((p) => p[0]));
      const minY = Math.min(...o.map((p) => p[1]));
      const ex = Math.max(...o.map((p) => p[0])) - minX;
      const sx = ex > 0 ? length / ex : 1;
      const dishDown = Math.min(0, f.dish ?? 0);
      return { ...f, curve: f.curve.map((p) => ({ ...p, x: (p.x - minX) * sx, y: p.y - minY - dishDown })) };
    }
    default:
      return f;
  }
}

/** Text key for everything that decides a form's shape (for caching). */
export function formKey(f: Form | undefined): string {
  return f ? JSON.stringify(f) : "";
}

// ---------------------------------------------------------------------------
// Starting shapes

export const UNIT = inches(1);
const pp = (x: number, r: number, sharp?: boolean): ProfilePoint => ({ x: inches(x), r: inches(r), ...(sharp ? { sharp } : {}) });

/** A plain spindle: a gentle taper. */
export function spindleProfile(): ProfilePoint[] {
  return [pp(0, 0.75, true), pp(0.5, 0.75), pp(6, 0.6), pp(11.5, 0.45), pp(12, 0.45, true)];
}

/** A bellied vase, thrown in clay: open at the top. */
export function vaseProfile(): ProfilePoint[] {
  return [pp(0, 2.25, true), pp(0.6, 3), pp(3.5, 3.6), pp(6.5, 2.4), pp(8.5, 1.1), pp(9.5, 1.0), pp(10, 1.2, true)];
}

/** A spun metal flare: wide at the bottom, narrowing to a neck. */
export function flareProfile(): ProfilePoint[] {
  return [pp(0, 3, true), pp(0.6, 2.6), pp(2.5, 1.3), pp(5, 0.75), pp(6, 0.7, true)];
}

/** A drum shade. */
export function drumProfile(): ProfilePoint[] {
  return [pp(0, 8, true), pp(10, 8, true)];
}

/** A squat round base (a turned donut), solid. */
export function baseProfile(): ProfilePoint[] {
  return [pp(0, 3.2, true), pp(0.5, 4), pp(1.2, 4.2), pp(2, 3.6), pp(2.4, 2.4, true)];
}

export function defaultTurned(kind: "wood" | "clay" | "metal" | "shade"): TurnedForm {
  switch (kind) {
    case "wood":
      return { kind: "turned", profile: spindleProfile() };
    case "clay":
      return { kind: "turned", profile: vaseProfile(), wall: inches(5 / 16), base: inches(3 / 8) };
    case "metal":
      return { kind: "turned", profile: flareProfile(), wall: inches(1 / 16), openBottom: true };
    case "shade":
      return { kind: "turned", profile: drumProfile(), wall: inches(1 / 16), openBottom: true };
  }
}

/** Tube path presets (centerline, ticks). */
export const TUBE_PRESETS: { id: string; name: string; path: Vec3[]; closed?: boolean }[] = [
  { id: "straight", name: "Straight", path: [[0, 0, 0], [inches(24), 0, 0]] },
  { id: "l", name: "L bend", path: [[0, 0, 0], [inches(18), 0, 0], [inches(18), inches(16), 0]] },
  {
    id: "u",
    name: "U bend",
    path: [[0, inches(16), 0], [0, 0, 0], [inches(20), 0, 0], [inches(20), inches(16), 0]],
  },
  {
    id: "loop",
    name: "Loop",
    path: [[0, 0, 0], [inches(22), 0, 0], [inches(22), inches(16), 0], [0, inches(16), 0]],
    closed: true,
  },
  {
    id: "sled",
    name: "Sled side",
    // Floor runner, up the front, forward along the seat, down to the floor at the back.
    path: [[0, 0, 0], [inches(24), 0, 0], [inches(24), inches(16), 0], [inches(3), inches(16), 0], [0, inches(26), 0]],
  },
];

export function defaultTube(preset = "u"): TubeForm {
  const p = TUBE_PRESETS.find((t) => t.id === preset) ?? TUBE_PRESETS[0];
  return { kind: "tube", od: inches(7 / 8), wall: inches(1 / 16), bend: inches(2), path: p.path.map((v) => [...v] as Vec3), ...(p.closed ? { closed: true } : {}) };
}

const cp = (x: number, y: number, sharp?: boolean): CurvePoint => ({ x: inches(x), y: inches(y), ...(sharp ? { sharp } : {}) });

/** Bent shapes: a seat shell, a back shell, a sling. */
export const BENT_PRESETS: { id: string; name: string; curve: CurvePoint[]; thick: number; dish?: number }[] = [
  { id: "seat", name: "Seat shell", curve: [cp(0, 1.5), cp(4, 0.3), cp(12, 0), cp(19, 0.8), cp(22, 3)], thick: 5 / 8, dish: 0.5 },
  { id: "back", name: "Back shell", curve: [cp(0, 0), cp(8, 1.2), cp(16, 1.0), cp(22, 2.6), cp(24, 4)], thick: 5 / 8, dish: -0.75 },
  { id: "sling", name: "Sling", curve: [cp(0, 4), cp(8, 1), cp(16, 0), cp(22, 2)], thick: 3 / 16 },
  { id: "arc", name: "Arc", curve: [cp(0, 0), cp(10, 2.5), cp(20, 0)], thick: 3 / 4 },
];

export function defaultBent(preset = "seat"): BentForm {
  const p = BENT_PRESETS.find((b) => b.id === preset) ?? BENT_PRESETS[0];
  return { kind: "bent", curve: p.curve.map((c) => ({ ...c })), thick: inches(p.thick), ...(p.dish ? { dish: inches(p.dish) } : {}) };
}

/** Bought hardware: what it's called, its starting size [length, width], and which way it stands. */
export const HARDWARE: { model: HardwareModel; name: string; hint: string; length: number; width: number; upright: boolean }[] = [
  { model: "swivel-base", name: "Swivel base", hint: "Chrome star base for lounge chairs and ottomans", length: 7, width: 24, upright: true },
  { model: "lamp-kit", name: "Lamp kit", hint: "Socket, harp, finial and cord", length: 9, width: 5, upright: true },
  { model: "wall-standard", name: "Wall standard", hint: "Slotted rail screwed to the wall", length: 72, width: 1, upright: true },
  { model: "shelf-bracket", name: "Shelf bracket", hint: "Hooks into a wall standard", length: 10, width: 2, upright: false },
];

export function defaultCushion(): CushionForm {
  return { kind: "cushion", thick: inches(4), crown: inches(1 / 2), style: "boxed", foam: "hd36", piping: true };
}

// ---------------------------------------------------------------------------
// Checking

const isInt = (n: unknown): n is number => Number.isInteger(n);

/** A form read from a file, cleaned up; null when it can't be used. */
export function cleanForm(x: any): Form | null {
  if (!x || typeof x !== "object") return null;
  switch (x.kind) {
    case "turned": {
      if (!Array.isArray(x.profile)) return null;
      const profile = x.profile
        .filter((p: any) => p && isInt(p.x) && isInt(p.r) && p.r >= 0)
        .map((p: any) => ({ x: p.x, r: p.r, ...(p.sharp ? { sharp: true } : {}) }));
      if (profile.length < 2) return null;
      const out: TurnedForm = { kind: "turned", profile };
      if (isInt(x.wall) && x.wall > 0) out.wall = x.wall;
      if (isInt(x.base) && x.base > 0) out.base = x.base;
      if (x.openBottom) out.openBottom = true;
      if (isInt(x.bore) && x.bore > 0) out.bore = x.bore;
      if (typeof x.glaze === "string") out.glaze = x.glaze;
      return out;
    }
    case "tube": {
      if (!Array.isArray(x.path) || !isInt(x.od) || !isInt(x.wall) || !isInt(x.bend)) return null;
      const path = x.path.filter((p: any) => Array.isArray(p) && p.length === 3 && p.every(isInt));
      if (path.length < 2 || x.od <= 0) return null;
      return { kind: "tube", od: x.od, wall: x.wall, bend: x.bend, path, ...(x.closed ? { closed: true } : {}) };
    }
    case "bent": {
      if (!Array.isArray(x.curve) || !isInt(x.thick) || x.thick <= 0) return null;
      const curve = x.curve.filter((p: any) => p && isInt(p.x) && isInt(p.y)).map((p: any) => ({ x: p.x, y: p.y, ...(p.sharp ? { sharp: true } : {}) }));
      if (curve.length < 2) return null;
      return { kind: "bent", curve, thick: x.thick, ...(isInt(x.dish) && x.dish ? { dish: x.dish } : {}) };
    }
    case "cushion": {
      if (!isInt(x.thick) || !isInt(x.crown) || x.thick <= 0) return null;
      const style: CushionStyle = ["boxed", "knife", "bun"].includes(x.style) ? x.style : "boxed";
      const out: CushionForm = { kind: "cushion", thick: x.thick, crown: Math.max(0, x.crown), style, foam: typeof x.foam === "string" ? x.foam : "hd36" };
      if (Array.isArray(x.tufts) && x.tufts.length === 2 && x.tufts.every((n: unknown) => isInt(n) && (n as number) > 0)) out.tufts = [x.tufts[0], x.tufts[1]];
      if (x.piping) out.piping = true;
      return out;
    }
    case "hardware":
      if (!["swivel-base", "lamp-kit", "wall-standard", "shelf-bracket"].includes(x.model)) return null;
      return { kind: "hardware", model: x.model, ...(isInt(x.arms) ? { arms: Math.max(3, Math.min(6, x.arms)) } : {}) };
  }
  return null;
}

/** True when a turned profile is a straight cone or drum (every point on the line from bottom to top, within 1/16"). */
export function isStraightProfile(f: TurnedForm): boolean {
  const pts = [...f.profile].sort((a, b) => a.x - b.x);
  const a = pts[0];
  const b = pts[pts.length - 1];
  if (b.x === a.x) return true;
  return pts.every((p) => Math.abs(a.r + ((b.r - a.r) * (p.x - a.x)) / (b.x - a.x) - p.r) <= inches(1 / 16));
}

/** Problems with a form at a part's size, for the panel and plan warnings. */
export function formIssues(f: Form, length: Ticks, width: Ticks): string[] {
  const out: string[] = [];
  if (f.kind === "turned") {
    const b = bakeForm(f, length, width) as TurnedForm;
    const s = profileSamples(b, 6);
    if (f.wall) {
      const thin = s.slice(1, -1).some(([, r]) => r < f.wall! * 1.5);
      if (thin && !f.openBottom) out.push("The opening or a neck is narrower than the walls allow. Widen it.");
    }
    if (f.bore && s.slice(1, -1).some(([, r]) => r * 2 < f.bore! + inches(1 / 4))) out.push("Too thin around the cord hole somewhere. Thicken it or use a smaller hole.");
  }
  if (f.kind === "tube") {
    if (f.wall * 2 >= f.od) out.push("The tube wall is thicker than the tube.");
    const r = tubeRun(f);
    if (r.bends.some((b) => b.radius < f.bend - 1)) out.push("Some bends are too close together for the bend radius. They're drawn tighter than a bender can make them.");
    if (f.bend < f.od * 1.5) out.push(`A bend radius under ${1.5}× the tube size usually kinks the tube.`);
  }
  if (f.kind === "cushion" && f.crown > f.thick) out.push("The crown is taller than the foam.");
  return out;
}
