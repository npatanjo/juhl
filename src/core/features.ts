/**
 * Shaping a part: angled ends, tapers, notches, dados, grooves, rabbets,
 * mortises, holes, chamfers, round-overs and curved cuts.
 *
 * Every feature is stored in the part's own coordinates, so it moves and
 * rotates with the part. The part's untouched shape is the box
 *   x: 0..length   y: 0..thickness   z: 0..width
 * and its six sides are named:
 *   face1 (y = thickness) and face2 (y = 0): the two wide faces
 *   edge1 (z = 0) and edge2 (z = width): the two long edges
 *   end1 (x = 0) and end2 (x = length): the two ends
 * Lengths are 1/64" ticks; angles are degrees.
 *
 * This module only describes features. shape.ts turns them into solids.
 */
import type { Form } from "./forms";
import type { Axis, Vec3 } from "./geometry";
import { boxCorners, facetPlanes, facetPoint, hullOf, pointAt } from "./facets";
import { formatLength, inches, snap, type Ticks } from "./units";

export type FaceId = "face1" | "face2" | "edge1" | "edge2" | "end1" | "end2";
export type EdgeSide = "edge1" | "edge2";
export type EndSide = "end1" | "end2";
export type WideFace = "face1" | "face2";

export const FACE_IDS: FaceId[] = ["face1", "face2", "edge1", "edge2", "end1", "end2"];

export const FACE_LABEL: Record<FaceId, string> = {
  face1: "Face 1",
  face2: "Face 2",
  edge1: "Edge 1",
  edge2: "Edge 2",
  end1: "End 1",
  end2: "End 2",
};

interface FeatureBase {
  id: string;
}

/** Cut an end off square: miter (across the width) and/or bevel (through the thickness). */
export interface EndCut extends FeatureBase {
  type: "end-cut";
  end: EndSide;
  /** Degrees off square across the width. Positive makes Edge 2 the short side. */
  miter: number;
  /** Degrees off square through the thickness. Positive makes Face 1 the short side. */
  bevel: number;
}

/** A straight angled cut along the length, like a tapered leg. */
export interface Taper extends FeatureBase {
  type: "taper";
  side: EdgeSide | WideFace;
  /** Where the taper starts and ends, measured from End 1. */
  from: Ticks;
  to: Ticks;
  /** How much is removed at each end of the taper. */
  depthFrom: Ticks;
  depthTo: Ticks;
}

/** A rectangular piece cut out of an edge or end. */
export interface Notch extends FeatureBase {
  type: "notch";
  side: EdgeSide | EndSide;
  /** Start of the notch along that side (from End 1 on an edge, from Edge 1 on an end). */
  at: Ticks;
  /** Size along the side. */
  length: Ticks;
  /** How far into the part from that side. */
  depth: Ticks;
  /** Cut through the thickness from this face. A depth at or past the thickness goes through. */
  face: WideFace;
  faceDepth: Ticks;
}

/** A channel across the grain (a shelf housing). */
export interface Dado extends FeatureBase {
  type: "dado";
  face: WideFace | EdgeSide;
  /** Distance from End 1 to the near side of the dado. */
  at: Ticks;
  width: Ticks;
  depth: Ticks;
}

/** A channel along the grain (for a panel or a drawer bottom). */
export interface Groove extends FeatureBase {
  type: "groove";
  face: WideFace | EdgeSide;
  /** On a face: distance from Edge 1. On an edge: distance from Face 2. */
  at: Ticks;
  width: Ticks;
  depth: Ticks;
}

/** A step cut along an edge or end of a face. */
export interface Rabbet extends FeatureBase {
  type: "rabbet";
  face: WideFace;
  side: EdgeSide | EndSide;
  width: Ticks;
  depth: Ticks;
}

/** A rectangular pocket in any side (a mortise). */
export interface Mortise extends FeatureBase {
  type: "mortise";
  face: FaceId;
  /** Corner of the pocket in the face's own measurements (see faceFrame). */
  u: Ticks;
  v: Ticks;
  du: Ticks;
  dv: Ticks;
  depth: Ticks;
}

export interface Hole extends FeatureBase {
  type: "hole";
  face: FaceId;
  /** Center of the hole in the face's own measurements. */
  u: Ticks;
  v: Ticks;
  diameter: Ticks;
  depth: Ticks;
  through: boolean;
}

export interface EdgeProfile extends FeatureBase {
  type: "edge-profile";
  /** Chamfer (flat 45°), round-over (convex) or cove (concave). */
  profile: "chamfer" | "round" | "cove";
  size: Ticks;
  edges: EdgeId[];
}

/** A curved cut into an edge or end, like the arch under an apron. */
export interface Arc extends FeatureBase {
  type: "arc";
  side: EdgeSide | EndSide;
  from: Ticks;
  to: Ticks;
  /** How deep the curve goes at its middle. */
  rise: Ticks;
}

/** A row of equally spaced holes, like shelf-pin holes. */
export interface HoleRow extends FeatureBase {
  type: "hole-row";
  face: FaceId;
  /** First hole's center, in the face's own measurements. */
  u: Ticks;
  v: Ticks;
  /** The row runs along the face's u or v direction. */
  along: "u" | "v";
  count: number;
  spacing: Ticks;
  diameter: Ticks;
  depth: Ticks;
  through: boolean;
}

/** A point of a sketched outline, in the face's own measurements. Round points get a smooth curve through them. */
export interface SketchPoint {
  u: Ticks;
  v: Ticks;
  round?: boolean;
}

/** Any outline you draw on a face, cut in to a depth or all the way through. */
export interface Profile extends FeatureBase {
  type: "profile";
  face: FaceId;
  points: SketchPoint[];
  depth: Ticks;
  through: boolean;
}

/**
 * Cut to fit another part it overlaps ("cut to touching part"). Worked out
 * once, when it's made, and stored in this part's own coordinates, so it moves
 * with the part; it doesn't follow the other part if that moves later.
 *
 * - butt: trim this part back to the other part's face. Removes everything
 *   where dot(normal, p) > offset (ticks); any angle.
 * - notch: cut away the other part's shape where they overlap, so this part
 *   fits around it.
 */
export interface PartCut extends FeatureBase {
  type: "part-cut";
  mode: "butt" | "notch";
  /** The part it was fitted to, and its name when the cut was made. */
  to: string;
  toName: string;
  normal?: Vec3;
  offset?: number;
  /** notch: the other part's size (ticks) and its placement in this part's coordinates (column-major 4x4, inches). */
  box?: Vec3;
  matrix?: number[];
  /** notch: the other part's shape when it's turned, oval or otherwise made, so the notch follows its curves. */
  form?: Form;
  /** Set when the notch is a mortise for another part's tenon coming in at an angle (joints.ts). */
  tenon?: { depth: Ticks; thickness: Ticks; width: Ticks; angle: number };
  /** Only cut within this stretch of the length (ticks), so a tenon added past it is left alone. */
  span?: [Ticks, Ticks];
  /** Boxes the cut leaves alone (the root of a tenon on an angled shoulder), ticks. */
  spare?: Box3[];
}

/** A point that shapes a board (see facets.ts): measured in from the nearer side on each axis. */
export interface FacetPoint {
  /** Distance in from a side along each axis (length, thickness, width), ticks. */
  at: Vec3;
  /** Per axis: measured from the far side (End 2, Face 1, Edge 2) instead of the near one. */
  far: [boolean, boolean, boolean];
  /** The box corner it started at (0-7, see boxCorners); none for a point you added. */
  corner?: number;
}

/**
 * Corners and points moved to shape the board (facets.ts): the board is cut
 * down to the flat-faced shape the points span. Each angled face is one cut.
 */
export interface Facets extends FeatureBase {
  type: "facets";
  points: FacetPoint[];
  /**
   * The stretch of the length the points are measured in (ticks), when it isn't
   * the whole part: set on a part with tenons added (joints.ts cutSpec), so
   * the shaping stays on the body and leaves the tenons alone.
   */
  span?: [Ticks, Ticks];
  /** Boxes the shaping leaves alone (the root of a tenon on an angled shoulder), ticks. */
  spare?: Box3[];
}

/** The box moved corners are measured in: the part, or the stretch of it in `span`. */
export const facetBody = (f: Facets, d: Dims): Dims => (f.span ? [f.span[1] - f.span[0], d[1], d[2]] : d);

export type Feature = EndCut | Taper | Notch | Dado | Groove | Rabbet | Mortise | Hole | HoleRow | EdgeProfile | Arc | Profile | PartCut | Facets;
export type FeatureType = Feature["type"];

/** Feature types a person can add from the part panel, in menu order. */
export const FEATURE_MENU: { type: FeatureType; label: string; hint: string }[] = [
  { type: "end-cut", label: "Angled end (miter / bevel)", hint: "Cut an end at an angle, for frames, braces and splayed legs." },
  { type: "taper", label: "Taper", hint: "A straight angled cut along the length, like a tapered table leg." },
  { type: "notch", label: "Notch", hint: "Cut a rectangle out of an edge or end, to fit around a leg or post." },
  { type: "dado", label: "Dado (across the grain)", hint: "A channel across the part for a shelf to sit in." },
  { type: "groove", label: "Groove (along the grain)", hint: "A channel along the part for a panel or drawer bottom." },
  { type: "rabbet", label: "Rabbet (step on an edge)", hint: "A step along an edge or end, for a back panel or a corner joint." },
  { type: "mortise", label: "Mortise / pocket", hint: "A rectangular hole for a tenon, or a recess." },
  { type: "hole", label: "Hole", hint: "A drilled hole, through or partway." },
  { type: "hole-row", label: "Row of holes (shelf pins)", hint: "Evenly spaced holes, like shelf-pin holes or a dowel row." },
  { type: "edge-profile", label: "Chamfer, round-over or cove", hint: "Ease sharp edges, round them, or cut a hollow." },
  { type: "arc", label: "Curved cut", hint: "An arch cut into an edge or end." },
  { type: "profile", label: "Sketch a shape…", hint: "Draw any outline on a face and cut it out or sink it in." },
];

export const FEATURE_NAME: Record<FeatureType, string> = {
  "end-cut": "Angled end",
  taper: "Taper",
  notch: "Notch",
  dado: "Dado",
  groove: "Groove",
  rabbet: "Rabbet",
  mortise: "Mortise",
  hole: "Hole",
  "hole-row": "Row of holes",
  "edge-profile": "Edge profile",
  arc: "Curved cut",
  profile: "Sketch cut",
  "part-cut": "Cut to fit",
  facets: "Moved corners",
};

// ---------------------------------------------------------------------------
// Faces and edges

/** Part size in its own frame: [length, thickness, width]. */
export type Dims = Vec3;

export interface FaceFrame {
  /** Part axis for the face's first measurement (u) and second (v), and its normal. */
  u: Axis;
  v: Axis;
  n: Axis;
  /** +1 when going into the part means increasing along n. */
  inward: 1 | -1;
  /** Coordinate of the face along n. */
  plane: Ticks;
  /** Size of the face along u and v, and the most a cut can go in. */
  su: Ticks;
  sv: Ticks;
  maxDepth: Ticks;
  /** What u and v are measured from, for labels. */
  uFrom: string;
  vFrom: string;
}

export function faceFrame(face: FaceId, d: Dims): FaceFrame {
  const [L, T, W] = d;
  switch (face) {
    case "face1":
      return { u: 0, v: 2, n: 1, inward: -1, plane: T, su: L, sv: W, maxDepth: T, uFrom: "End 1", vFrom: "Edge 1" };
    case "face2":
      return { u: 0, v: 2, n: 1, inward: 1, plane: 0, su: L, sv: W, maxDepth: T, uFrom: "End 1", vFrom: "Edge 1" };
    case "edge1":
      return { u: 0, v: 1, n: 2, inward: 1, plane: 0, su: L, sv: T, maxDepth: W, uFrom: "End 1", vFrom: "Face 2" };
    case "edge2":
      return { u: 0, v: 1, n: 2, inward: -1, plane: W, su: L, sv: T, maxDepth: W, uFrom: "End 1", vFrom: "Face 2" };
    case "end1":
      return { u: 2, v: 1, n: 0, inward: 1, plane: 0, su: W, sv: T, maxDepth: L, uFrom: "Edge 1", vFrom: "Face 2" };
    case "end2":
      return { u: 2, v: 1, n: 0, inward: -1, plane: L, su: W, sv: T, maxDepth: L, uFrom: "Edge 1", vFrom: "Face 2" };
  }
}

/** Outward unit normal of a face in part coordinates. */
export function faceNormal(face: FaceId): Vec3 {
  const f = faceFrame(face, [1, 1, 1]);
  const n: Vec3 = [0, 0, 0];
  n[f.n] = -f.inward;
  return n;
}

/** Which face of the box an outward normal (in part coordinates) points out of. */
export function faceFromNormal(n: Vec3): FaceId {
  const a = n.map(Math.abs);
  const ax = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
  const pos = n[ax] > 0;
  return ax === 0 ? (pos ? "end2" : "end1") : ax === 1 ? (pos ? "face1" : "face2") : pos ? "edge2" : "edge1";
}

export interface Box3 {
  min: Vec3;
  max: Vec3;
}

/** A box sunk into a face: u0..u1 and v0..v1 on the face, `depth` deep. */
export function boxOnFace(face: FaceId, d: Dims, u0: number, u1: number, v0: number, v1: number, depth: number): Box3 {
  const f = faceFrame(face, d);
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  min[f.u] = Math.min(u0, u1);
  max[f.u] = Math.max(u0, u1);
  min[f.v] = Math.min(v0, v1);
  max[f.v] = Math.max(v0, v1);
  if (f.inward > 0) {
    min[f.n] = f.plane;
    max[f.n] = f.plane + depth;
  } else {
    min[f.n] = f.plane - depth;
    max[f.n] = f.plane;
  }
  return { min, max };
}

export type EdgeId =
  | "face1-edge1"
  | "face1-edge2"
  | "face2-edge1"
  | "face2-edge2"
  | "face1-end1"
  | "face1-end2"
  | "face2-end1"
  | "face2-end2"
  | "edge1-end1"
  | "edge1-end2"
  | "edge2-end1"
  | "edge2-end2";

export interface EdgeInfo {
  id: EdgeId;
  a: FaceId;
  b: FaceId;
  /** Part axis the edge runs along. */
  along: Axis;
  group: "long" | "end" | "corner";
}

export const EDGES: EdgeInfo[] = (
  [
    ["face1", "edge1", 0, "long"],
    ["face1", "edge2", 0, "long"],
    ["face2", "edge1", 0, "long"],
    ["face2", "edge2", 0, "long"],
    ["face1", "end1", 2, "end"],
    ["face1", "end2", 2, "end"],
    ["face2", "end1", 2, "end"],
    ["face2", "end2", 2, "end"],
    ["edge1", "end1", 1, "corner"],
    ["edge1", "end2", 1, "corner"],
    ["edge2", "end1", 1, "corner"],
    ["edge2", "end2", 1, "corner"],
  ] as const
).map(([a, b, along, group]) => ({ id: `${a}-${b}` as EdgeId, a, b, along, group }));

export const EDGE_BY_ID = new Map(EDGES.map((e) => [e.id, e]));

export const edgeLabel = (id: EdgeId) => {
  const e = EDGE_BY_ID.get(id)!;
  return `${FACE_LABEL[e.a]} / ${FACE_LABEL[e.b]}`;
};

/** Handy groups of edges for the round-over and chamfer picker. */
export const EDGE_PRESETS: { label: string; edges: EdgeId[] }[] = [
  { label: "Face 1 edges", edges: ["face1-edge1", "face1-edge2", "face1-end1", "face1-end2"] },
  { label: "Face 2 edges", edges: ["face2-edge1", "face2-edge2", "face2-end1", "face2-end2"] },
  { label: "4 long edges", edges: ["face1-edge1", "face1-edge2", "face2-edge1", "face2-edge2"] },
  { label: "4 corners", edges: ["edge1-end1", "edge1-end2", "edge2-end1", "edge2-end2"] },
  { label: "All edges", edges: EDGES.map((e) => e.id) },
];

// ---------------------------------------------------------------------------
// Cutters: the plain shapes each feature removes, in part coordinates (ticks).

export type Cutter =
  /** Remove a box. */
  | { kind: "box"; box: Box3 }
  /** Remove everything where dot(normal, p) > offset (inside `within`, if given). */
  | { kind: "plane"; normal: Vec3; offset: number; within?: Box3 }
  /** Remove a cylinder along a part axis. */
  | { kind: "cylinder"; axis: Axis; center: [number, number]; radius: number; from: number; to: number }
  /** Remove a prism: an outline (on axes u, v) swept along axis n from `from` to `to`. */
  | { kind: "prism"; u: Axis; v: Axis; n: Axis; outline: [number, number][]; from: number; to: number }
  /** Remove a box placed anywhere (another part's shape): its size in ticks and a column-major 4x4 matrix in inches. Only inside `clip`, if given. */
  | { kind: "obox"; size: Vec3; matrix: number[]; clip?: Box3[] }
  /** Remove a made part's shape (turned, oval...) at its size, placed like "obox". */
  | { kind: "form"; form: Form; size: Vec3; matrix: number[]; clip?: Box3[] }
  /** Remove a chamfer, round-over or cove along an edge. */
  | {
      kind: "edge";
      profile: "chamfer" | "round" | "cove";
      along: Axis;
      /** The two other axes, the corner's coordinate on each, and which way is into the part. */
      p: Axis;
      q: Axis;
      corner: [number, number];
      inward: [1 | -1, 1 | -1];
      size: number;
      from: number;
      to: number;
    };

/** Shapes a feature removes. Housings need the other part, so shape.ts handles them. */
export function cuttersFor(f: Feature, d: Dims): Cutter[] {
  const [L, T, W] = d;
  switch (f.type) {
    case "end-cut": {
      const tm = Math.tan((clampAngle(f.miter) * Math.PI) / 180);
      const tb = Math.tan((clampAngle(f.bevel) * Math.PI) / 180);
      if (!tm && !tb) return [];
      // The long point sits on the side that isn't shortened.
      const y0 = f.bevel >= 0 ? 0 : T;
      const z0 = f.miter >= 0 ? 0 : W;
      const sx = f.end === "end2" ? 1 : -1;
      const x0 = f.end === "end2" ? L : 0;
      const normal: Vec3 = [sx, tb, tm];
      return [{ kind: "plane", normal, offset: sx * x0 + tb * y0 + tm * z0 }];
    }
    case "taper": {
      const from = Math.max(0, Math.min(f.from, f.to));
      const to = Math.min(L, Math.max(f.from, f.to));
      if (to - from <= 0 || (f.depthFrom <= 0 && f.depthTo <= 0)) return [];
      const frame = faceFrame(f.side, d);
      const n = frame.n;
      // depth(x) = depthFrom + slope * (x - from), measured in from the side.
      const slope = (f.depthTo - f.depthFrom) / (to - from);
      // Points removed: inward distance < depth(x)  <=>  slope*x - s*(c - plane) > slope*from - depthFrom
      // with s = inward and c the coordinate along n.
      const normal: Vec3 = [0, 0, 0];
      normal[0] = slope;
      normal[n] = -frame.inward;
      const offset = slope * from - f.depthFrom - frame.inward * frame.plane;
      const within: Box3 = { min: [from, -1, -1], max: [to, T + 1, W + 1] };
      return [{ kind: "plane", normal, offset, within }];
    }
    case "notch": {
      const side = faceFrame(f.side, d);
      // Along the side (u), into the part (n), and through the thickness from a face.
      const min: Vec3 = [0, 0, 0];
      const max: Vec3 = [0, 0, 0];
      min[side.u] = f.at;
      max[side.u] = f.at + f.length;
      if (side.inward > 0) {
        min[side.n] = side.plane;
        max[side.n] = side.plane + f.depth;
      } else {
        min[side.n] = side.plane - f.depth;
        max[side.n] = side.plane;
      }
      const fd = Math.min(f.faceDepth, T);
      if (f.face === "face1") {
        min[1] = T - fd;
        max[1] = T;
      } else {
        min[1] = 0;
        max[1] = fd;
      }
      return [{ kind: "box", box: { min, max } }];
    }
    case "dado": {
      const fr = faceFrame(f.face, d);
      return [{ kind: "box", box: boxOnFace(f.face, d, f.at, f.at + f.width, 0, fr.sv, f.depth) }];
    }
    case "groove": {
      const fr = faceFrame(f.face, d);
      return [{ kind: "box", box: boxOnFace(f.face, d, 0, fr.su, f.at, f.at + f.width, f.depth) }];
    }
    case "rabbet": {
      const fr = faceFrame(f.face, d);
      // On a wide face, u runs along the length (ends) and v across the width (edges).
      let u0 = 0,
        u1 = fr.su,
        v0 = 0,
        v1 = fr.sv;
      if (f.side === "edge1") v1 = f.width;
      else if (f.side === "edge2") v0 = fr.sv - f.width;
      else if (f.side === "end1") u1 = f.width;
      else u0 = fr.su - f.width;
      return [{ kind: "box", box: boxOnFace(f.face, d, u0, u1, v0, v1, f.depth) }];
    }
    case "mortise":
      return [{ kind: "box", box: boxOnFace(f.face, d, f.u, f.u + f.du, f.v, f.v + f.dv, f.depth) }];
    case "hole": {
      const fr = faceFrame(f.face, d);
      const depth = f.through ? fr.maxDepth : Math.min(f.depth, fr.maxDepth);
      const from = fr.inward > 0 ? fr.plane : fr.plane - depth;
      const to = fr.inward > 0 ? fr.plane + depth : fr.plane;
      // center: [coordinate on the lower-numbered other axis, coordinate on the higher]
      const [a] = [fr.u, fr.v].sort();
      const center: [number, number] = a === fr.u ? [f.u, f.v] : [f.v, f.u];
      return [{ kind: "cylinder", axis: fr.n, center, radius: f.diameter / 2, from, to }];
    }
    case "hole-row":
      return rowHoles(f).flatMap((h) => cuttersFor(h, d));
    case "profile": {
      const fr = faceFrame(f.face, d);
      const outline = sketchOutline(f.points);
      if (outline.length < 3) return [];
      const depth = f.through ? fr.maxDepth : Math.min(f.depth, fr.maxDepth);
      if (!(depth > 0)) return [];
      const from = fr.inward > 0 ? fr.plane : fr.plane - depth;
      const to = fr.inward > 0 ? fr.plane + depth : fr.plane;
      return [{ kind: "prism", u: fr.u, v: fr.v, n: fr.n, outline, from, to }];
    }
    case "edge-profile": {
      const out: Cutter[] = [];
      for (const id of new Set(f.edges)) {
        const e = EDGE_BY_ID.get(id);
        if (!e) continue;
        const fa = faceFrame(e.a, d);
        const fb = faceFrame(e.b, d);
        out.push({
          kind: "edge",
          profile: f.profile,
          along: e.along,
          p: fa.n,
          q: fb.n,
          corner: [fa.plane, fb.plane],
          inward: [fa.inward, fb.inward],
          size: f.size,
          from: 0,
          to: d[e.along],
        });
      }
      return out;
    }
    case "facets": {
      const [x0, x1] = f.span ?? [0, d[0]];
      const body = facetBody(f, d);
      const planes = facetPlanes(
        f.points.map((p) => pointAt(p, body)),
        body,
      );
      if (!f.span) return planes.map((pl) => ({ kind: "plane", normal: pl.n, offset: pl.c }));
      return clipPlanes(
        planes.map((pl) => ({ normal: pl.n, offset: pl.c + pl.n[0] * x0 })),
        { min: [x0, 0, 0], max: [x1, d[1], d[2]] },
        f.spare,
      );
    }
    case "part-cut":
      if (f.mode === "butt" && f.normal && f.offset !== undefined && Math.hypot(...f.normal) > 0) {
        if (!f.span) return [{ kind: "plane", normal: f.normal, offset: f.offset }];
        return clipPlanes([{ normal: f.normal, offset: f.offset }], { min: [f.span[0], 0, 0], max: [f.span[1], d[1], d[2]] }, f.spare);
      }
      if (f.mode === "notch" && f.box && f.matrix?.length === 16) {
        const clip = f.span ? keepBoxes({ min: [f.span[0], 0, 0], max: [f.span[1], d[1], d[2]] }, f.spare) : undefined;
        if (f.form) return [{ kind: "form", form: f.form, size: f.box, matrix: f.matrix, ...(clip ? { clip } : {}) }];
        return [{ kind: "obox", size: f.box, matrix: f.matrix, ...(clip ? { clip } : {}) }];
      }
      return [];
    case "arc": {
      const fr = faceFrame(f.side, d);
      const from = Math.min(f.from, f.to);
      const to = Math.max(f.from, f.to);
      const chord = to - from;
      if (chord <= 0 || f.rise <= 0) return [];
      const r = (chord * chord) / (8 * f.rise) + f.rise / 2;
      const cu = (from + to) / 2;
      // Circle center sits outside the part, so the curve dips `rise` into it.
      const cn = fr.plane - fr.inward * (r - f.rise);
      const axis = fr.v; // the cylinder runs through the thickness
      const center: [number, number] = fr.u < fr.n ? [cu, cn] : [cn, cu];
      return [{ kind: "cylinder", axis, center, radius: r, from: -1, to: d[axis] + 1 }];
    }
  }
}

/** A box with another taken out of it, as up to six boxes. */
export function minusBox(b: Box3, s: Box3): Box3[] {
  for (let i = 0; i < 3; i++) if (s.max[i] <= b.min[i] || s.min[i] >= b.max[i]) return [b];
  const out: Box3[] = [];
  const rest: Box3 = { min: [...b.min] as Vec3, max: [...b.max] as Vec3 };
  for (let i = 0; i < 3; i++) {
    if (s.min[i] > rest.min[i]) {
      const lo: Box3 = { min: [...rest.min] as Vec3, max: [...rest.max] as Vec3 };
      lo.max[i] = s.min[i];
      out.push(lo);
      rest.min[i] = s.min[i];
    }
    if (s.max[i] < rest.max[i]) {
      const hi: Box3 = { min: [...rest.min] as Vec3, max: [...rest.max] as Vec3 };
      hi.min[i] = s.max[i];
      out.push(hi);
      rest.max[i] = s.max[i];
    }
  }
  return out;
}

/** A box less the spared boxes, as boxes. */
function keepBoxes(within: Box3, spare: Box3[] = []): Box3[] {
  let boxes = [within];
  for (const s of spare) boxes = boxes.flatMap((b) => minusBox(b, s));
  return boxes;
}

/** Plane cuts kept inside a box, leaving the spared boxes alone. */
function clipPlanes(planes: { normal: Vec3; offset: number }[], within: Box3, spare: Box3[] = []): Cutter[] {
  const boxes = keepBoxes(within, spare);
  return planes.flatMap((pl) => boxes.map((b): Cutter => ({ kind: "plane", normal: pl.normal, offset: pl.offset, within: b })));
}

/** A fit cut slid by `delta` (ticks) in the part's own coordinates. */
export function shiftPartCut(f: PartCut, delta: Vec3): PartCut {
  if (f.mode === "butt" && f.normal && f.offset !== undefined)
    return { ...f, offset: f.offset + f.normal[0] * delta[0] + f.normal[1] * delta[1] + f.normal[2] * delta[2] };
  if (f.matrix?.length === 16) {
    const m = [...f.matrix];
    for (let i = 0; i < 3; i++) m[12 + i] += delta[i] / 64;
    return { ...f, matrix: m };
  }
  return f;
}

/** A fit cut mirrored across the middle of the part along one of its axes (D = the part's size there). */
export function mirrorPartCut(f: PartCut, axis: Axis, D: number): PartCut {
  if (f.mode === "butt" && f.normal && f.offset !== undefined) {
    const n = [...f.normal] as Vec3;
    n[axis] = -n[axis];
    return { ...f, normal: n, offset: f.offset - f.normal[axis] * D };
  }
  if (f.matrix?.length === 16) {
    const m = [...f.matrix];
    for (let c = 0; c < 4; c++) m[c * 4 + axis] = -m[c * 4 + axis];
    m[12 + axis] += D / 64;
    return { ...f, matrix: m };
  }
  return f;
}

const clampAngle = (a: number) => Math.max(-75, Math.min(75, a || 0));

/** The single holes of a row. */
export function rowHoles(f: HoleRow): Hole[] {
  const n = Math.max(0, Math.min(200, Math.round(f.count)));
  return Array.from({ length: n }, (_, i) => ({
    id: `${f.id}:${i}`,
    type: "hole" as const,
    face: f.face,
    u: f.along === "u" ? f.u + i * f.spacing : f.u,
    v: f.along === "v" ? f.v + i * f.spacing : f.v,
    diameter: f.diameter,
    depth: f.depth,
    through: f.through,
  }));
}

/**
 * The outline of a sketch as a closed polygon (ticks). Straight lines join
 * sharp points; the curve passes smoothly through round points
 * (Catmull-Rom with zero tangents at sharp points).
 */
export function sketchOutline(points: SketchPoint[], stepsPerCurve = 12): [number, number][] {
  const n = points.length;
  if (n < 3) return points.map((p) => [p.u, p.v]);
  const out: [number, number][] = [];
  const tangent = (i: number): [number, number] => {
    const p = points[(i + n) % n];
    if (!p.round) return [0, 0];
    const a = points[(i - 1 + n) % n];
    const b = points[(i + 1) % n];
    return [(b.u - a.u) / 2, (b.v - a.v) / 2];
  };
  for (let i = 0; i < n; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % n];
    const m0 = tangent(i);
    const m1 = tangent(i + 1);
    out.push([p0.u, p0.v]);
    if (!p0.round && !p1.round) continue;
    for (let k = 1; k < stepsPerCurve; k++) {
      const t = k / stepsPerCurve;
      const t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push([
        h00 * p0.u + h10 * m0[0] + h01 * p1.u + h11 * m1[0],
        h00 * p0.v + h10 * m0[1] + h01 * p1.v + h11 * m1[1],
      ]);
    }
  }
  return out;
}

/** Area of a sketch's outline, in square ticks (always positive). */
export function sketchArea(points: SketchPoint[]): number {
  const o = sketchOutline(points);
  let a = 0;
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a / 2);
}

// ---------------------------------------------------------------------------
// New features with sensible starting sizes

const r16 = (t: number) => Math.max(1, snap(t, 4));

export function defaultFeature(type: FeatureType, d: Dims, id: string): Feature {
  const [L, T, W] = d;
  switch (type) {
    case "part-cut":
      // Made by "cut to touching part" (fitCut.ts), never from a blank menu entry.
      return { id, type, mode: "butt", to: "", toName: "another part" };
    case "facets":
      // Made by moving corners in the part editor, never from a blank menu entry.
      return { id, type, points: boxCorners(d).map((v, corner) => facetPoint(v, d, corner)) };
    case "end-cut":
      return { id, type, end: "end2", miter: 45, bevel: 0 };
    case "taper":
      return { id, type, side: "edge2", from: r16(L * 0.25), to: L, depthFrom: 0, depthTo: r16(Math.min(W / 3, inches(1))) };
    case "notch":
      return {
        id,
        type,
        side: "edge2",
        at: 0,
        length: r16(Math.min(inches(3.5), L / 3)),
        depth: r16(W / 2),
        face: "face1",
        faceDepth: T,
      };
    case "dado":
      return { id, type, face: "face1", at: r16(L / 2 - inches(3 / 8)), width: inches(3 / 4), depth: r16(Math.min(T / 3, inches(3 / 8))) };
    case "groove":
      return { id, type, face: "face1", at: r16(Math.min(inches(1 / 2), W / 4)), width: inches(1 / 4), depth: r16(Math.min(T / 3, inches(3 / 8))) };
    case "rabbet":
      return { id, type, face: "face1", side: "edge1", width: r16(Math.min(inches(3 / 8), W / 3)), depth: r16(T / 2) };
    case "mortise": {
      const du = r16(Math.min(inches(2), L / 3));
      const dv = r16(Math.min(T / 3, W / 3) || inches(1 / 4));
      return { id, type, face: "edge2", u: r16(L / 2 - du / 2), v: r16(T / 2 - dv / 2), du, dv, depth: r16(Math.min(inches(1), W / 2)) };
    }
    case "hole":
      return { id, type, face: "face1", u: r16(L / 2), v: r16(W / 2), diameter: inches(3 / 8), depth: T, through: true };
    case "hole-row": {
      // Shelf pins: 1/4" holes, 3/8" deep, every 1-1/4", 1-1/2" in from an edge.
      const fr = faceFrame("face1", d);
      const spacing = inches(1.25);
      const count = Math.max(1, Math.min(30, Math.floor((fr.su - inches(4)) / spacing) + 1));
      return {
        id,
        type,
        face: "face1",
        u: r16((fr.su - (count - 1) * spacing) / 2),
        v: r16(Math.min(inches(1.5), fr.sv / 4)),
        along: "u",
        count,
        spacing,
        diameter: inches(1 / 4),
        depth: Math.min(inches(3 / 8), r16(T / 2)),
        through: false,
      };
    }
    case "profile": {
      // A rounded bracket shape cut from a corner, to start from.
      const s = Math.min(r16(W * 0.6), r16(L * 0.4));
      return {
        id,
        type,
        face: "face1",
        points: [
          { u: L - s, v: W + inches(1 / 4) },
          { u: L + inches(1 / 4), v: W + inches(1 / 4) },
          { u: L + inches(1 / 4), v: W - s },
          { u: L - r16(s * 0.3), v: W - r16(s * 0.3), round: true },
        ],
        depth: T,
        through: true,
      };
    }
    case "edge-profile":
      return { id, type, profile: "round", size: inches(1 / 8), edges: ["face1-edge1", "face1-edge2", "face1-end1", "face1-end2"] };
    case "arc":
      return { id, type, side: "edge1", from: r16(L * 0.15), to: r16(L * 0.85), rise: r16(Math.min(W / 3, inches(1.5))) };
  }
}

// ---------------------------------------------------------------------------
// Words for the panel, cut list and drawings

const fl = (t: Ticks) => formatLength(t);

export function describeFeature(f: Feature, d: Dims): string {
  const [, T] = d;
  switch (f.type) {
    case "end-cut": {
      const parts: string[] = [];
      if (f.miter) parts.push(`${Math.abs(f.miter)}° miter`);
      if (f.bevel) parts.push(`${Math.abs(f.bevel)}° bevel`);
      return `${FACE_LABEL[f.end]} cut at ${parts.join(" and ") || "90°"}`;
    }
    case "taper":
      return `Taper ${FACE_LABEL[f.side]} from ${fl(f.depthFrom)} at ${fl(f.from)} to ${fl(f.depthTo)} at ${fl(f.to)} (from End 1)`;
    case "notch": {
      const through = f.faceDepth >= T ? "through" : `${fl(f.faceDepth)} deep from ${FACE_LABEL[f.face]}`;
      const from = f.side.startsWith("edge") ? "End 1" : "Edge 1";
      return `Notch in ${FACE_LABEL[f.side]}: ${fl(f.length)} long × ${fl(f.depth)} in, ${fl(f.at)} from ${from}, ${through}`;
    }
    case "dado":
      return `Dado in ${FACE_LABEL[f.face]}: ${fl(f.width)} wide × ${fl(f.depth)} deep, ${fl(f.at)} from End 1`;
    case "groove": {
      const from = f.face.startsWith("face") ? "Edge 1" : "Face 2";
      return `Groove in ${FACE_LABEL[f.face]}: ${fl(f.width)} wide × ${fl(f.depth)} deep, ${fl(f.at)} from ${from}`;
    }
    case "rabbet":
      return `Rabbet on ${FACE_LABEL[f.face]} along ${FACE_LABEL[f.side]}: ${fl(f.width)} wide × ${fl(f.depth)} deep`;
    case "mortise": {
      const fr = faceFrame(f.face, d);
      return `Mortise in ${FACE_LABEL[f.face]}: ${fl(f.du)} × ${fl(f.dv)}, ${fl(f.depth)} deep, ${fl(f.u)} from ${fr.uFrom} and ${fl(f.v)} from ${fr.vFrom}`;
    }
    case "hole": {
      const fr = faceFrame(f.face, d);
      return `${fl(f.diameter)} hole in ${FACE_LABEL[f.face]}, ${f.through ? "through" : `${fl(f.depth)} deep`}, centered ${fl(f.u)} from ${fr.uFrom} and ${fl(f.v)} from ${fr.vFrom}`;
    }
    case "hole-row": {
      const fr = faceFrame(f.face, d);
      const first = `first centered ${fl(f.u)} from ${fr.uFrom} and ${fl(f.v)} from ${fr.vFrom}`;
      return `${f.count} × ${fl(f.diameter)} holes in ${FACE_LABEL[f.face]}, ${f.through ? "through" : `${fl(f.depth)} deep`}, ${fl(f.spacing)} apart along ${f.along === "u" ? `the ${fr.u === 0 ? "length" : "width"}` : `the ${fr.v === 2 ? "width" : "thickness"}`}; ${first}`;
    }
    case "profile":
      return `Sketch cut in ${FACE_LABEL[f.face]}: ${f.points.length}-point outline${f.points.some((p) => p.round) ? " with curves" : ""}, ${f.through ? "through" : `${fl(f.depth)} deep`}`;
    case "edge-profile": {
      const what = f.profile === "chamfer" ? `${fl(f.size)} chamfer` : f.profile === "cove" ? `${fl(f.size)} cove` : `${fl(f.size)} round-over`;
      const preset = EDGE_PRESETS.find((p) => p.edges.length === f.edges.length && p.edges.every((e) => f.edges.includes(e)));
      return `${what} on ${preset ? preset.label.toLowerCase() : `${f.edges.length} edge${f.edges.length === 1 ? "" : "s"}`}`;
    }
    case "part-cut":
      if (f.tenon)
        return `Mortise for the tenon on ${f.toName}, ${formatLength(f.tenon.thickness)} x ${formatLength(f.tenon.width)}, ${formatLength(f.tenon.depth)} deep${f.tenon.angle ? `, ${f.tenon.angle}° off square` : ""}`;
      if (f.mode === "notch" && f.form) return `Shaped to fit the curve of ${f.toName}`;
      return f.mode === "butt" ? `Trimmed to meet ${f.toName}` : `Notched to fit around ${f.toName}`;
    case "facets": {
      const body = facetBody(f, d);
      const n = facetPlanes(f.points.map((p) => pointAt(p, body)), body).length;
      const added = f.points.filter((p) => p.corner === undefined).length;
      return `${n} angled face${n === 1 ? "" : "s"} from moved corners${added ? ` (${added} added point${added === 1 ? "" : "s"})` : ""}`;
    }
    case "arc":
      return `Curve in ${FACE_LABEL[f.side]} from ${fl(f.from)} to ${fl(f.to)}, ${fl(f.rise)} deep at the middle`;
  }
}

/** Problems with a feature's sizes, for the panel and plan warnings. */
export function featureIssues(f: Feature, d: Dims): string[] {
  const [L, T, W] = d;
  const out: string[] = [];
  const pos = (n: number, what: string) => {
    if (!(n > 0)) out.push(`${what} must be more than zero.`);
  };
  switch (f.type) {
    case "end-cut":
      if (Math.abs(f.miter) > 75 || Math.abs(f.bevel) > 75) out.push("Angles over 75° can't be cut.");
      if (Math.abs(Math.tan((f.miter * Math.PI) / 180) * W) >= L) out.push("The miter is longer than the part.");
      break;
    case "taper":
      if (f.to <= f.from) out.push("The taper must end after it starts.");
      if (f.from < 0 || f.to > L) out.push("The taper runs past the end of the part.");
      if (Math.max(f.depthFrom, f.depthTo) >= faceFrame(f.side, d).maxDepth) out.push("The taper cuts all the way through.");
      break;
    case "notch": {
      pos(f.length, "Notch length");
      pos(f.depth, "Notch depth");
      const fr = faceFrame(f.side, d);
      if (f.at < 0 || f.at + f.length > fr.su) out.push("The notch runs past the end of the side.");
      if (f.depth >= fr.maxDepth && f.faceDepth >= T) out.push("The notch cuts the part in two.");
      break;
    }
    case "dado":
    case "groove": {
      pos(f.width, "Width");
      pos(f.depth, "Depth");
      const fr = faceFrame(f.face, d);
      const span = f.type === "dado" ? fr.su : fr.sv;
      if (f.at < 0 || f.at + f.width > span) out.push(`The ${f.type} runs off the part.`);
      if (f.depth >= fr.maxDepth) out.push(`The ${f.type} is as deep as the part is thick.`);
      break;
    }
    case "rabbet":
      pos(f.width, "Width");
      pos(f.depth, "Depth");
      if (f.depth >= T) out.push("The rabbet is as deep as the part is thick.");
      break;
    case "mortise": {
      pos(f.du, "Mortise length");
      pos(f.dv, "Mortise width");
      pos(f.depth, "Depth");
      const fr = faceFrame(f.face, d);
      if (f.u < 0 || f.v < 0 || f.u + f.du > fr.su || f.v + f.dv > fr.sv) out.push("The mortise runs off the face.");
      break;
    }
    case "hole": {
      pos(f.diameter, "Diameter");
      const fr = faceFrame(f.face, d);
      const r = f.diameter / 2;
      if (f.u - r < 0 || f.v - r < 0 || f.u + r > fr.su || f.v + r > fr.sv) out.push("The hole runs off the face.");
      if (!f.through) pos(f.depth, "Depth");
      break;
    }
    case "hole-row": {
      pos(f.diameter, "Diameter");
      if (f.count < 1) out.push("A row needs at least one hole.");
      if (f.count > 1) pos(f.spacing, "Spacing");
      if (!f.through) pos(f.depth, "Depth");
      const fr = faceFrame(f.face, d);
      const r = f.diameter / 2;
      const lastU = f.along === "u" ? f.u + (f.count - 1) * f.spacing : f.u;
      const lastV = f.along === "v" ? f.v + (f.count - 1) * f.spacing : f.v;
      if (f.u - r < 0 || f.v - r < 0 || lastU + r > fr.su || lastV + r > fr.sv) out.push("The row runs off the face.");
      if (f.count > 1 && f.spacing < f.diameter) out.push("The holes overlap.");
      break;
    }
    case "profile":
      if (f.points.length < 3) out.push("Draw at least three points.");
      else if (sketchArea(f.points) < 4) out.push("The outline has no area.");
      if (!f.through) pos(f.depth, "Depth");
      break;
    case "edge-profile":
      pos(f.size, "Size");
      if (!f.edges.length) out.push("Pick at least one edge.");
      if (f.size * 2 > Math.min(T, W) + 1 && f.edges.some((e) => EDGE_BY_ID.get(e)?.group !== "corner"))
        out.push("The profile is bigger than half the thickness.");
      break;
    case "part-cut":
      if (!cuttersFor(f, d).length) out.push("This fit cut is damaged. Delete it and cut to the part again.");
      break;
    case "facets":
      if (!hullOf(f.points.map((p) => pointAt(p, facetBody(f, d))))) out.push("The points don't leave any wood. Put some corners back.");
      break;
    case "arc":
      pos(f.rise, "Depth");
      if (f.to <= f.from) out.push("The curve must end after it starts.");
      if (f.rise >= faceFrame(f.side, d).maxDepth) out.push("The curve cuts all the way through.");
      break;
  }
  return out;
}

/** A stable text key for a feature list, ignoring ids (for grouping identical parts). */
export function featuresKey(features: Feature[] | undefined): string {
  if (!features?.length) return "";
  return JSON.stringify(
    features.map((f) => {
      const { id: _id, ...rest } = f;
      return rest;
    }),
  );
}

/** The edge shapes you can drag onto an edge in the 3D view. */
export type EdgeShape = "round" | "chamfer";

/**
 * Set one edge's round-over or chamfer to `size` (0 takes it off). An edge
 * has one shape at a time: it leaves any round-over, chamfer or cove it was
 * in, then joins one of that shape and size if there is one, else gets a new
 * one.
 */
export function setEdgeProfile(features: Feature[], edge: EdgeId, size: Ticks, shape: EdgeShape, newId: () => string): Feature[] {
  const out: Feature[] = [];
  for (const f of features) {
    if (f.type === "edge-profile" && f.edges.includes(edge)) {
      const edges = f.edges.filter((e) => e !== edge);
      if (edges.length) out.push({ ...f, edges });
      continue;
    }
    out.push(f);
  }
  if (size <= 0) return out;
  const same = out.findIndex((f) => f.type === "edge-profile" && f.profile === shape && f.size === size);
  if (same >= 0) {
    const f = out[same] as EdgeProfile;
    out[same] = { ...f, edges: [...f.edges, edge] };
    return out;
  }
  return [...out, { id: newId(), type: "edge-profile", profile: shape, size, edges: [edge] }];
}

/** Set the round-over on one edge (see setEdgeProfile). */
export function setEdgeRound(features: Feature[], edge: EdgeId, size: Ticks, newId: () => string): Feature[] {
  return setEdgeProfile(features, edge, size, "round", newId);
}

/** The shape on an edge, if any. */
export function edgeProfileOf(features: Feature[] | undefined, edge: EdgeId): { profile: EdgeProfile["profile"]; size: Ticks } | null {
  for (const f of features ?? []) if (f.type === "edge-profile" && f.edges.includes(edge)) return { profile: f.profile, size: f.size };
  return null;
}

/** The round-over on an edge (0 when it has none). */
export function edgeRoundOf(features: Feature[] | undefined, edge: EdgeId): Ticks {
  const p = edgeProfileOf(features, edge);
  return p?.profile === "round" ? p.size : 0;
}

/** The largest round-over an edge can take: half the smaller of the two sides it joins. */
export function maxEdgeRound(edge: EdgeId, d: Dims): Ticks {
  const e = EDGE_BY_ID.get(edge)!;
  const a = faceFrame(e.a, d).n;
  const b = faceFrame(e.b, d).n;
  return Math.floor(Math.min(d[a], d[b]) / 2);
}
