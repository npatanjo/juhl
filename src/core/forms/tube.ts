/** Bent metal tube along a path of corners, bent at a radius. */
import type { Manifold } from "manifold-3d";
import type { Vec3 } from "../geometry";
import { inches, TICKS_PER_INCH } from "../units";
import { add, cross, del, dot, isInt, len, norm, scale, segmentsFor, sub } from "./curves";
import type { FormDef } from "./def";
import type { TubeForm } from "./types";

const IN = 1 / TICKS_PER_INCH;

export interface TubeRun {
  /** Straight pieces between bends, centerline (ticks). */
  straights: { from: Vec3; to: Vec3 }[];
  /** Bends: the corner point, the arc's start and end, its center and angle (degrees). */
  bends: { corner: Vec3; start: Vec3; end: Vec3; center: Vec3; angle: number; radius: number }[];
  /** Centerline length (ticks), straights plus arcs. */
  length: number;
}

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
    // The center sits R from the start, square to the way in, in the bend's plane.
    const toCenter = norm(sub(k.u2, k.u1));
    const inward = norm(sub(toCenter, scale(k.u1, dot(toCenter, k.u1))));
    const center = add(start, scale(inward, k.R));
    bends.push({ corner: pts[i], start, end, center, angle: (k.theta * 180) / Math.PI, radius: k.R });
    length += k.R * k.theta;
  }
  return { straights, bends, length };
}

function extent(f: TubeForm): { min: Vec3; max: Vec3 } {
  if (!f.path.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of f.path)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  return { min, max };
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

/** Column-major 4x4 taking x, y, z to the given axes, then moving by t. */
function basis(ex: Vec3, ey: Vec3, ez: Vec3, t: Vec3): number[] {
  return [...ex, 0, ...ey, 0, ...ez, 0, ...t, 1];
}

function anyPerp(u: Vec3): Vec3 {
  return norm(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
}

export const tube: FormDef<"tube"> = {
  kind: "tube",
  materials: ["metal"],
  shapeSets: { length: true, width: true },

  clean(x) {
    if (!Array.isArray(x.path) || !isInt(x.od) || !isInt(x.wall) || !isInt(x.bend)) return null;
    const path = x.path.filter((p: any) => Array.isArray(p) && p.length === 3 && p.every(isInt));
    if (path.length < 2 || x.od <= 0) return null;
    return { kind: "tube", od: x.od, wall: x.wall, bend: x.bend, path, ...(x.closed ? { closed: true } : {}) };
  },

  nativeSize(f) {
    const e = extent(f);
    return [0, 1, 2].map((i) => e.max[i] - e.min[i] + f.od) as Vec3;
  },

  dims: (f, length, width) => [length, tube.nativeSize(f)[1], width],
  origin(f) {
    const e = extent(f);
    const h = Math.round(f.od / 2);
    return [e.min[0] - h, e.min[1] - h, e.min[2] - h];
  },

  fit(f, length, width) {
    const e = extent(f);
    const h = Math.round(f.od / 2);
    const cx = e.max[0] - e.min[0];
    const cz = e.max[2] - e.min[2];
    const sx = cx > 0 ? Math.max(0, length - f.od) / cx : 1;
    const sz = cz > 0 ? Math.max(0, width - f.od) / cz : 1;
    const path = f.path.map((p) => [Math.round((p[0] - e.min[0]) * sx) + h, p[1] - e.min[1] + h, Math.round((p[2] - e.min[2]) * sz) + h] as Vec3);
    return path.every((p, i) => p.every((x, k) => x === f.path[i][k])) ? f : { ...f, path };
  },

  issues(f) {
    const out: string[] = [];
    if (f.wall * 2 >= f.od) out.push("The tube wall is thicker than the tube.");
    const r = tubeRun(f);
    if (r.bends.some((b) => b.radius < f.bend - 1)) out.push("Some bends are too close together for the bend radius. They're drawn tighter than a bender can make them.");
    if (f.bend < f.od * 1.5) out.push(`A bend radius under ${1.5}× the tube size usually kinks the tube.`);
    return out;
  },

  solid(m, f, _d, o) {
    const run = tubeRun(f);
    const r = (f.od / 2) * IN;
    const segs = segmentsFor(r, o.detail, 20, 40);
    const pieces: Manifold[] = [];
    const toIn = (v: Vec3): Vec3 => [v[0] * IN, v[1] * IN, v[2] * IN];
    for (const s of run.straights) {
      const a = toIn(s.from);
      const v = sub(toIn(s.to), a);
      const h = len(v);
      if (h < 1e-4) continue;
      const ez = scale(v, 1 / h);
      const ex = anyPerp(ez);
      const ey = cross(ez, ex);
      // A hair longer at each end so it fuses with the bends.
      const cyl = m.Manifold.cylinder(h + 0.002, r, r, segs).translate([0, 0, -0.001]);
      pieces.push(cyl.transform(basis(ex, ey, ez, a) as any));
      cyl.delete();
    }
    for (const bend of run.bends) {
      const C = toIn(bend.center);
      const R = bend.radius * IN;
      if (R < 1e-4) continue;
      const ex = scale(sub(toIn(bend.start), C), 1 / R);
      const toEnd = sub(toIn(bend.end), C);
      // In-plane direction square to ex, toward the end of the arc.
      const ey = norm(sub(toEnd, scale(ex, dot(toEnd, ex))));
      const ez = cross(ex, ey);
      const circle = m.CrossSection.circle(r, segs).translate([R, 0]);
      // revolve() spins round y and maps y -> z: the ring lies in x-y, starting on +x toward +y.
      const arc = circle.revolve(Math.max(12, Math.round((segs * bend.angle) / 90)), bend.angle + 0.05);
      circle.delete();
      pieces.push(arc.transform(basis(ex, ey, ez, C) as any));
      arc.delete();
    }
    if (!pieces.length) return null;
    const out = m.Manifold.union(pieces);
    del(...pieces);
    return out;
  },
};
