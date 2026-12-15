/**
 * Mirroring a part's features. A mirrored part is the same box with every
 * cut flipped: a taper on Edge 1 moves to Edge 2, a notch 2" from End 1 ends
 * up 2" from End 2, and so on.
 */
import { EDGES, faceFrame, mirrorPartCut, type Dims, type EdgeId, type FaceId, type Feature } from "./features";
import type { Form } from "./forms";
import type { Axis } from "./geometry";

const SWAP: Record<FaceId, FaceId> = {
  face1: "face2",
  face2: "face1",
  edge1: "edge2",
  edge2: "edge1",
  end1: "end2",
  end2: "end1",
};

/** The axis a face is square to. */
const normalAxis = (f: FaceId): Axis => (f.startsWith("end") ? 0 : f.startsWith("face") ? 1 : 2);

export function mirrorFace<T extends FaceId>(f: T, axis: Axis): T {
  return (normalAxis(f) === axis ? SWAP[f] : f) as T;
}

function mirrorEdge(id: EdgeId, axis: Axis): EdgeId {
  const e = EDGES.find((x) => x.id === id)!;
  const a = mirrorFace(e.a, axis);
  const b = mirrorFace(e.b, axis);
  return EDGES.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))!.id;
}

/** Mirror one feature across the middle of the part along one of its own axes (0 = length, 1 = thickness, 2 = width). */
export function mirrorFeature(f: Feature, axis: Axis, d: Dims): Feature {
  const D = d[axis];
  switch (f.type) {
    case "end-cut":
      if (axis === 0) return { ...f, end: mirrorFace(f.end, 0) };
      if (axis === 2) return { ...f, miter: -f.miter };
      return { ...f, bevel: -f.bevel };
    case "taper":
      if (axis === 0) return { ...f, from: D - f.to, to: D - f.from, depthFrom: f.depthTo, depthTo: f.depthFrom };
      return { ...f, side: mirrorFace(f.side, axis) };
    case "notch": {
      const fr = faceFrame(f.side, d);
      let g: typeof f = { ...f, side: mirrorFace(f.side, axis) };
      if (fr.u === axis) g = { ...g, at: D - f.at - f.length };
      if (axis === 1) g = { ...g, face: mirrorFace(f.face, 1) };
      return g;
    }
    case "dado":
    case "groove": {
      const fr = faceFrame(f.face, d);
      const along = f.type === "dado" ? fr.u : fr.v;
      let g = { ...f, face: mirrorFace(f.face, axis) };
      if (along === axis) g = { ...g, at: D - f.at - f.width };
      return g as Feature;
    }
    case "rabbet":
      return { ...f, face: mirrorFace(f.face, axis), side: mirrorFace(f.side, axis) };
    case "mortise": {
      const fr = faceFrame(f.face, d);
      let g = { ...f, face: mirrorFace(f.face, axis) };
      if (fr.u === axis) g = { ...g, u: D - f.u - f.du };
      if (fr.v === axis) g = { ...g, v: D - f.v - f.dv };
      return g;
    }
    case "hole": {
      const fr = faceFrame(f.face, d);
      let g = { ...f, face: mirrorFace(f.face, axis) };
      if (fr.u === axis) g = { ...g, u: D - f.u };
      if (fr.v === axis) g = { ...g, v: D - f.v };
      return g;
    }
    case "hole-row": {
      const fr = faceFrame(f.face, d);
      let g = { ...f, face: mirrorFace(f.face, axis) };
      const last = f.spacing * (f.count - 1);
      if (fr.u === axis) g = { ...g, u: D - f.u - (f.along === "u" ? last : 0) };
      if (fr.v === axis) g = { ...g, v: D - f.v - (f.along === "v" ? last : 0) };
      return g;
    }
    case "profile": {
      const fr = faceFrame(f.face, d);
      return {
        ...f,
        face: mirrorFace(f.face, axis),
        points: f.points.map((p) => ({ ...p, u: fr.u === axis ? D - p.u : p.u, v: fr.v === axis ? D - p.v : p.v })),
      };
    }
    case "edge-profile":
      return { ...f, edges: f.edges.map((e) => mirrorEdge(e, axis)) };
    case "part-cut":
      return mirrorPartCut(f, axis, D);
    case "facets":
      // Points are measured from the nearer side: mirroring measures them from the other one.
      return {
        ...f,
        points: f.points.map((p) => ({
          ...p,
          far: p.far.map((x, i) => (i === axis ? !x : x)) as [boolean, boolean, boolean],
          ...(p.corner !== undefined ? { corner: p.corner ^ (1 << axis) } : {}),
        })),
      };
    case "arc": {
      const fr = faceFrame(f.side, d);
      let g = { ...f, side: mirrorFace(f.side, axis) };
      if (fr.u === axis) g = { ...g, from: D - f.to, to: D - f.from };
      return g;
    }
  }
}

export function mirrorFeatures(fs: Feature[] | undefined, axes: Axis[], d: Dims): Feature[] | undefined {
  if (!fs?.length) return fs;
  return fs.map((f) => axes.reduce((g, ax) => mirrorFeature(g, ax, d), f));
}

/**
 * A made part's shape mirrored along one of its own axes (d = its size).
 * Turned and oval pieces are the same either way across; only their length
 * runs the other way. Bent shapes flip their curve, tubes their path.
 */
export function mirrorForm(f: Form, axis: Axis, d: Dims): Form {
  switch (f.kind) {
    case "turned":
      return axis === 0 ? { ...f, profile: [...f.profile].reverse().map((p) => ({ ...p, x: d[0] - p.x })) } : f;
    case "bent":
      if (axis === 2) return f;
      return { ...f, curve: f.curve.map((p) => (axis === 0 ? { ...p, x: d[0] - p.x } : { ...p, y: d[1] - p.y })) };
    case "tube":
      return { ...f, path: f.path.map((p) => p.map((v, i) => (i === axis ? d[axis] - v : v)) as typeof p) };
    default:
      return f;
  }
}
