/**
 * The part editor's logic: turning a shape sketched on a face into a cut,
 * snapping sketch points, and copying one part's cuts to its matching parts
 * (mirrored to suit where each one sits, like the four legs of a table).
 */
import { defaultFeature, faceFrame, type Dims, type EndSide, type FaceFrame, type FaceId, type Feature, type FeatureType, type SketchPoint } from "./features";
import type { Axis, Vec3 } from "./geometry";
import { placePoints, withShapePoints, type ShapePoint } from "./facets";
import { mirrorFeatures } from "./mirror";
import { resizePart } from "./reshape";
import { partLimits } from "./shapes";
import { isMade, localSize, localToWorld, partWorldBox, type BoardPart, type Part, type Project } from "./model";
import type { Ticks } from "./units";

/** The sketch tools: straight lines, a rectangle, a circle, and a smooth curve through points. */
export type SketchKind = "line" | "rect" | "circle" | "curve";

/** Cuts you place by clicking where they go on a face. */
export type PlaceTool = "hole" | "hole-row" | "taper" | "end-cut" | "notch" | "dado" | "groove" | "rabbet" | "arc";

/** Every tool in the part editor. Fillet and chamfer drag edges, Point adds a point to move; the rest draw or place cuts. */
export type EditTool = "select" | SketchKind | PlaceTool | "fillet" | "chamfer" | "point";

export const SKETCH_TOOLS: readonly SketchKind[] = ["line", "rect", "circle", "curve"];
export const PLACE_TOOLS: readonly PlaceTool[] = ["hole", "hole-row", "taper", "end-cut", "notch", "dado", "groove", "rabbet", "arc"];
export const isSketchTool = (t: EditTool): t is SketchKind => (SKETCH_TOOLS as readonly string[]).includes(t);
export const isPlaceTool = (t: EditTool): t is PlaceTool => (PLACE_TOOLS as readonly string[]).includes(t);

/** A point on a face, in the face's own measurements (ticks; see faceFrame). */
export interface UV {
  u: number;
  v: number;
}

/** The smallest piece a sketch can make: 1/16". */
const MIN_SIZE = 4;
/** How far past a face's edge a cut that runs off it reaches (1/8"). */
const PAST = 8;

/**
 * A closed sketch on a face as a cut, `depth` deep (or all the way through).
 *
 * - A rectangle inside the face becomes a mortise (a pocket), which the plan
 *   knows how to cut with a chisel or router. One that runs off an edge is a
 *   sketch cut.
 * - A circle becomes a drilled hole.
 * - Lines and curves become a sketch cut through those points.
 *
 * Null when the sketch is too small to cut.
 */
export function sketchCut(kind: SketchKind, face: FaceId, pts: UV[], depth: Ticks, through: boolean, d: Dims, id: string): Feature | null {
  const fr = faceFrame(face, d);
  const deep = through ? fr.maxDepth : Math.max(1, Math.min(fr.maxDepth, Math.round(depth)));
  const r = (x: number) => Math.round(x);
  if (kind === "rect") {
    if (pts.length < 2) return null;
    const u0 = r(Math.min(pts[0].u, pts[1].u));
    const u1 = r(Math.max(pts[0].u, pts[1].u));
    const v0 = r(Math.min(pts[0].v, pts[1].v));
    const v1 = r(Math.max(pts[0].v, pts[1].v));
    if (u1 - u0 < MIN_SIZE || v1 - v0 < MIN_SIZE) return null;
    if (u0 > 0 && v0 > 0 && u1 < fr.su && v1 < fr.sv) {
      return { id, type: "mortise", face, u: u0, v: v0, du: u1 - u0, dv: v1 - v0, depth: deep };
    }
    // Sides on or past the face's edge go a little past it, so the cut leaves no thin skin there.
    const a = u0 <= 0 ? Math.min(u0, -PAST) : u0;
    const b = u1 >= fr.su ? Math.max(u1, fr.su + PAST) : u1;
    const c = v0 <= 0 ? Math.min(v0, -PAST) : v0;
    const e = v1 >= fr.sv ? Math.max(v1, fr.sv + PAST) : v1;
    const points: SketchPoint[] = [
      { u: a, v: c },
      { u: b, v: c },
      { u: b, v: e },
      { u: a, v: e },
    ];
    return { id, type: "profile", face, points, depth: deep, through };
  }
  if (kind === "circle") {
    if (pts.length < 2) return null;
    const diameter = r(2 * Math.hypot(pts[1].u - pts[0].u, pts[1].v - pts[0].v));
    if (diameter < MIN_SIZE) return null;
    return { id, type: "hole", face, u: r(pts[0].u), v: r(pts[0].v), diameter, depth: deep, through };
  }
  const points = dedupe(pts.map((p) => ({ u: r(p.u), v: r(p.v), ...(kind === "curve" ? { round: true } : {}) })));
  if (points.length < 3 || Math.abs(area(points)) < MIN_SIZE * MIN_SIZE) return null;
  return { id, type: "profile", face, points, depth: deep, through };
}

function dedupe(pts: SketchPoint[]): SketchPoint[] {
  const out: SketchPoint[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || q.u !== p.u || q.v !== p.v) out.push(p);
  }
  if (out.length > 1 && out[0].u === out[out.length - 1].u && out[0].v === out[out.length - 1].v) out.pop();
  return out;
}

/** Signed area of a closed outline (ticks²). */
export function area(pts: UV[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.u * q.v - q.u * p.v;
  }
  return a / 2;
}

export interface Snapped {
  at: UV;
  /** What it snapped to, for the label ("Edge", "Middle", "In line"). Absent when it went to the grid. */
  label?: string;
}

/**
 * Where a sketch point goes: onto the face's edges or middle lines, or in line
 * with a point already drawn, when it's within `reach` (ticks); otherwise onto
 * the grid. Each direction snaps on its own, so a point can sit on an edge and
 * on the grid at once.
 */
export function snapOnFace(p: UV, fr: FaceFrame, grid: Ticks, reach: number, drawn: UV[] = []): Snapped {
  const labels: string[] = [];
  const one = (x: number, size: number, others: number[]): number => {
    const marks: [number, string][] = [
      [0, "Edge"],
      [size, "Edge"],
      [size / 2, "Middle"],
      ...others.map((o): [number, string] => [o, "In line"]),
    ];
    let best: [number, string] | null = null;
    for (const m of marks) if (Math.abs(x - m[0]) <= reach && (!best || Math.abs(x - m[0]) < Math.abs(x - best[0]))) best = m;
    if (best) {
      labels.push(best[1]);
      return Math.round(best[0]);
    }
    return grid > 0 ? Math.round(x / grid) * grid : Math.round(x);
  };
  const at = { u: one(p.u, fr.su, drawn.map((d) => d.u)), v: one(p.v, fr.sv, drawn.map((d) => d.v)) };
  const label = labels.includes("Edge") ? "Edge" : labels.includes("Middle") ? "Middle" : labels[0];
  return label ? { at, label } : { at };
}

/** A face point in the part's own coordinates (ticks). */
export function uvToLocal(fr: FaceFrame, p: UV): Vec3 {
  const out: Vec3 = [0, 0, 0];
  out[fr.u] = p.u;
  out[fr.v] = p.v;
  out[fr.n] = fr.plane;
  return out;
}

/** A point in the part's own coordinates on a face, in the face's measurements. */
export function localToUV(fr: FaceFrame, p: Vec3): UV {
  return { u: p[fr.u], v: p[fr.v] };
}

/* ---------- Placing a cut where you click ---------- */

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const r16 = (t: number) => Math.round(t / 4) * 4;

/** The side of a wide face nearest a point on it: an edge or an end. */
function nearestSide(fr: FaceFrame, at: UV): "edge1" | "edge2" | "end1" | "end2" {
  // On a wide face u runs along the length (End 1 to End 2) and v across the width (Edge 1 to Edge 2).
  const d: [number, "edge1" | "edge2" | "end1" | "end2"][] = [
    [at.u, "end1"],
    [fr.su - at.u, "end2"],
    [at.v, "edge1"],
    [fr.sv - at.v, "edge2"],
  ];
  return d.reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}

/**
 * A new cut of `type` on `face`, placed at the point clicked (`at`, on that
 * face): a hole goes right there, a dado or notch is centered on it, an angled
 * end goes on the nearer end, a notch or rabbet on the nearest side, and a
 * taper gets thinnest toward the end nearer the click. Cuts that
 * can't go on that face keep their usual place.
 */
export function placeCut(type: PlaceTool, face: FaceId, at: UV, d: Dims, id: string): Feature {
  const f = defaultFeature(type as FeatureType, d, id);
  const fr = faceFrame(face, d);
  const wide = face === "face1" || face === "face2";
  const isEdge = face === "edge1" || face === "edge2";
  const isEnd = face === "end1" || face === "end2";
  const u = clamp(r16(at.u), 0, fr.su);
  const v = clamp(r16(at.v), 0, fr.sv);
  switch (f.type) {
    case "hole":
      f.face = face;
      f.u = u;
      f.v = v;
      f.diameter = Math.min(f.diameter, r16(Math.min(fr.su, fr.sv) / 2) || 4);
      f.depth = fr.maxDepth;
      break;
    case "hole-row":
      f.face = face;
      f.v = v;
      f.along = "u";
      f.count = Math.max(1, Math.min(f.count, Math.floor((fr.su - inches4) / f.spacing) + 1));
      f.u = r16((fr.su - (f.count - 1) * f.spacing) / 2);
      f.diameter = Math.min(f.diameter, r16(fr.sv / 3) || 4);
      f.depth = Math.min(f.depth, r16(fr.maxDepth / 2) || 4);
      break;
    case "taper":
      if (wide || isEdge) {
        f.side = face as typeof f.side;
        // Thinnest at the end nearer the click: click near the foot of a leg to taper it toward the floor.
        if (at.u < fr.su / 2) {
          const deep = Math.max(f.depthFrom, f.depthTo);
          f.from = 0;
          f.to = r16(d[0] * 0.75);
          f.depthFrom = deep;
          f.depthTo = 0;
        }
      }
      break;
    case "end-cut": {
      // The end clicked, or the one nearer the click along the length.
      const end: EndSide = isEnd ? (face as EndSide) : fr.u === 0 && at.u < fr.su / 2 ? "end1" : "end2";
      f.end = end;
      break;
    }
    case "notch": {
      const side = isEdge || isEnd ? face : nearestSide(fr, at);
      f.side = side as typeof f.side;
      const along = side === face ? u : side.startsWith("edge") ? u : v;
      const span = side.startsWith("edge") ? d[0] : d[2];
      f.length = Math.min(f.length, span);
      f.at = clamp(r16(along - f.length / 2), 0, span - f.length);
      f.depth = Math.min(f.depth, r16((side.startsWith("edge") ? d[2] : d[0]) / 2) || 4);
      if (wide) f.face = face as typeof f.face;
      break;
    }
    case "arc": {
      const side = isEdge || isEnd ? face : nearestSide(fr, at);
      f.side = side as typeof f.side;
      const along = side === face ? u : side.startsWith("edge") ? u : v;
      const span = side.startsWith("edge") ? d[0] : d[2];
      const half = Math.min((f.to - f.from) / 2, span / 2);
      const mid = clamp(along, half, span - half);
      f.from = r16(mid - half);
      f.to = r16(mid + half);
      break;
    }
    case "dado":
      if (wide || isEdge) {
        f.face = face as typeof f.face;
        f.at = clamp(r16(u - f.width / 2), 0, d[0] - f.width);
      }
      break;
    case "groove":
      if (wide || isEdge) {
        f.face = face as typeof f.face;
        f.width = Math.min(f.width, r16(fr.sv / 3) || 4);
        f.at = clamp(r16(v - f.width / 2), 0, fr.sv - f.width);
      }
      break;
    case "rabbet":
      if (wide) {
        f.face = face as typeof f.face;
        f.side = nearestSide(fr, at);
      }
      break;
  }
  return f;
}

/** 4" in ticks: room left at the ends of a row of holes. */
const inches4 = 256;

/* ---------- Copying cuts to matching parts ---------- */

/** Boards cut from the same stock at the same length and width: the other legs, the other rails. */
export function matchingParts(project: Project, id: string): BoardPart[] {
  const src = project.parts.find((p) => p.id === id);
  if (!src || isMade(src)) return [];
  return project.parts.filter(
    (p): p is BoardPart => p.id !== id && !isMade(p) && p.stockId === src.stockId && p.length === src.length && p.width === src.width,
  );
}

/** Where a part's own axes point in the world (unit-ish rows: row i = world direction of local axis i). */
function axesOf(p: Part): Vec3[] {
  const o = localToWorld(p, [0, 0, 0]);
  return [0, 1, 2].map((i) => {
    const e: Vec3 = [0, 0, 0];
    e[i] = 64;
    const w = localToWorld(p, e);
    return [(w[0] - o[0]) / 64, (w[1] - o[1]) / 64, (w[2] - o[2]) / 64] as Vec3;
  });
}

const center = (p: Part): Vec3 => {
  const b = partWorldBox(p);
  return [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2) as Vec3;
};

/** How a copy is placed: "match" mirrors it to suit where the part sits; "same" copies the cuts as they are. */
export type CopyMode = "match" | "same";

/**
 * The part's own axes to mirror the source's cuts across so the target ends up
 * the mirror image of the source, as seen from the middle of the group
 * (`mid`, world ticks). Null when the two parts don't line up axis to axis
 * (one is turned a quarter turn the other way), so mirroring can't match them.
 */
export function mirrorAxesFor(src: Part, dst: Part, mid: Vec3): Axis[] | null {
  const cs = center(src);
  const ct = center(dst);
  // The world mirror: flip each world axis on which the two sit on opposite sides of the middle.
  const flip = [0, 1, 2].map((i) => {
    const a = cs[i] - mid[i];
    const b = ct[i] - mid[i];
    return Math.abs(a) > 8 && Math.abs(b) > 8 && Math.sign(a) !== Math.sign(b) ? -1 : 1;
  });
  const S = axesOf(src);
  const T = axesOf(dst);
  // A[i][j] = target axis i · (mirror of source axis j). It must be a signed identity.
  const axes: Axis[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const m: Vec3 = [S[j][0] * flip[0], S[j][1] * flip[1], S[j][2] * flip[2]];
      const a = T[i][0] * m[0] + T[i][1] * m[1] + T[i][2] * m[2];
      if (i === j) {
        if (Math.abs(Math.abs(a) - 1) > 0.01) return null;
        if (a < 0) axes.push(i as Axis);
      } else if (Math.abs(a) > 0.01) return null;
    }
  }
  return axes;
}

/**
 * Where each part sits among a set of alike parts, in words ("front left",
 * "back right", "top"), to tell four legs apart in a list. Front is toward
 * the front view (+z), left toward -x, top toward +y; an axis on which they
 * all line up isn't mentioned.
 */
export function placeNames(parts: Part[]): Map<string, string> {
  const cs = parts.map(center);
  const words: [number, string, string][] = [
    [1, "bottom", "top"],
    [2, "back", "front"],
    [0, "left", "right"],
  ];
  const out = new Map<string, string>();
  parts.forEach((p, k) => {
    const bits: string[] = [];
    for (const [i, lo, hi] of words) {
      const vals = cs.map((c) => c[i]);
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      if (max - min < 32) continue;
      const mid = (min + max) / 2;
      const v = cs[k][i];
      bits.push(Math.abs(v - mid) < 16 ? "middle" : v < mid ? lo : hi);
    }
    out.set(p.id, bits.join(" "));
  });
  return out;
}

export interface CopyResult {
  project: Project;
  /** Parts that couldn't be mirrored to match (turned differently): they got the cuts as they are. */
  asIs: string[];
}

/**
 * Give each target part the source's cuts, in place of its own (cuts made to
 * fit other parts stay, since they belong to where that part sits).
 */
export function copyCuts(project: Project, sourceId: string, targetIds: string[], mode: CopyMode, newId: () => string): CopyResult {
  const src = project.parts.find((p) => p.id === sourceId);
  if (!src) return { project, asIs: [] };
  const own = (src.features ?? []).filter((f) => f.type !== "part-cut");
  const targets = project.parts.filter((p) => targetIds.includes(p.id) && p.id !== sourceId);
  if (!targets.length) return { project, asIs: [] };
  // The middle of the source and its targets, for working out which way each one faces.
  const cs = [src, ...targets].map(center);
  const mid = [0, 1, 2].map((i) => (Math.min(...cs.map((c) => c[i])) + Math.max(...cs.map((c) => c[i]))) / 2) as Vec3;
  const asIs: string[] = [];
  const byId = new Map<string, Part>();
  for (const t of targets) {
    let axes: Axis[] = [];
    if (mode === "match") {
      const m = mirrorAxesFor(src, t, mid);
      if (m) axes = m;
      else asIs.push(t.id);
    }
    const feats = (mirrorFeatures(own, axes, localSize(t)) ?? []).map((f) => ({ ...f, id: newId() }) as Feature);
    const keep = (t.features ?? []).filter((f) => f.type === "part-cut");
    byId.set(t.id, { ...t, features: [...feats, ...keep] });
  }
  return { project: { ...project, parts: project.parts.map((p) => byId.get(p.id) ?? p) }, asIs };
}

/* ---------- Moving corners and points ---------- */

/**
 * A board shaped by points (see facets.ts), built from `start`, the part as it
 * was before the move: the points are held to its thickness, the part grows
 * at an end or an edge when a point goes past it (the room position of
 * everything else stays put), and the facets feature is set to the points.
 */
export function shapeWithPoints(start: BoardPart, pts: ShapePoint[], id: string): BoardPart {
  const d = localSize(start);
  const lim = partLimits(start);
  // Hold points to what the part can grow to: the stock's longest length and widest width.
  const roomL = Math.max(0, lim.length - d[0]);
  const roomW = Math.max(0, lim.width - d[2]);
  let lo0 = Math.min(0, ...pts.map((p) => p.v[0]));
  let lo2 = Math.min(0, ...pts.map((p) => p.v[2]));
  const clampAxis = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  lo0 = Math.max(lo0, -roomL);
  const hi0 = d[0] + roomL + lo0;
  lo2 = Math.max(lo2, -roomW);
  const hi2 = d[2] + roomW + lo2;
  const held = pts.map((p) => ({ ...p, v: [clampAxis(p.v[0], lo0, Math.max(d[0], hi0)), p.v[1], clampAxis(p.v[2], lo2, Math.max(d[2], hi2))] as Vec3 }));
  const placed = placePoints(
    held.map((p) => p.v),
    d,
  );
  let part: BoardPart = start;
  const g = placed.grow;
  if (g.end1) part = resizePart(part, 0, false, part.length + g.end1) as BoardPart;
  if (g.end2) part = resizePart(part, 0, true, part.length + g.end2) as BoardPart;
  if (g.edge1) part = resizePart(part, 2, false, part.width + g.edge1) as BoardPart;
  if (g.edge2) part = resizePart(part, 2, true, part.width + g.edge2) as BoardPart;
  const shift: Vec3 = [g.end1, 0, g.edge1];
  const next = placed.pts.map((v, i) => ({ ...held[i], v: [v[0] + shift[0], v[1], v[2] + shift[2]] as Vec3 }));
  const features = withShapePoints(part.features, localSize(part), next, id);
  if (features.length) return { ...part, features };
  const { features: _f, ...rest } = part;
  return rest as BoardPart;
}
