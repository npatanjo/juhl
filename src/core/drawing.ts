/**
 * Shop drawings: three flat views of a part with its cuts, made from the same
 * solid the 3D view shows, so a drawing can never disagree with the model.
 *
 * Views use third-angle projection (the US convention):
 *   top   looks down on Face 1, with Edge 2 toward the bottom of the page
 *   front looks at Edge 2, with Face 1 up
 *   end   looks at End 2, placed to the right of the front view
 * Lines you can see are solid; lines hidden behind wood are dashed.
 *
 * Long parts get "break" gaps: stretches with nothing cut in them are drawn
 * short so the cuts stay readable. Dimensions always show true sizes.
 */
import type { Manifold } from "manifold-3d";
import { faceFrame, type Dims, type FaceId, type Feature } from "./features";
import type { Vec3 } from "./geometry";
import { buildSolid, featureBounds } from "./shape";
import type { Form } from "./forms";
import { TICKS_PER_INCH } from "./units";

export type ViewId = "top" | "front" | "end";

/** A 2D line in a view, in inches. u runs right, w runs down the page. */
export type Seg = [number, number, number, number];

export interface View {
  id: ViewId;
  /** Size of the view in inches (u: 0..width, w: 0..height). */
  width: number;
  height: number;
  visible: Seg[];
  hidden: Seg[];
}

export interface Callout {
  /** 1-based number shown on the drawing. */
  n: number;
  view: ViewId;
  u: number;
  w: number;
}

export interface PartDrawing {
  views: Record<ViewId, View>;
  callouts: Callout[];
  /** Distances from End 1 (inches) where cuts start, end or are centered. */
  stations: number[];
}

interface ViewSpec {
  /** Direction toward the viewer. */
  toward: Vec3;
  /** Page coordinates from a part point (inches). */
  u: (p: Vec3) => number;
  w: (p: Vec3) => number;
  /** Distance toward the viewer. */
  depth: (p: Vec3) => number;
}

function specs(T: number, W: number): Record<ViewId, ViewSpec> {
  return {
    top: { toward: [0, 1, 0], u: (p) => p[0], w: (p) => p[2], depth: (p) => p[1] },
    front: { toward: [0, 0, 1], u: (p) => p[0], w: (p) => T - p[1], depth: (p) => p[2] },
    end: { toward: [1, 0, 0], u: (p) => W - p[2], w: (p) => T - p[1], depth: (p) => p[0] },
  };
}

/** Edges worth drawing: sharp creases plus outlines of curved surfaces. */
const CREASE = Math.cos((20 * Math.PI) / 180);

interface MeshEdges {
  pts: Vec3[];
  tris: [number, number, number][];
  normals: Vec3[];
  /** Vertex pairs with the two triangles that share them. */
  edges: { a: number; b: number; t1: number; t2: number }[];
}

function meshEdges(solid: Manifold): MeshEdges {
  const mesh = solid.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  // Weld vertices by position (property seams can split them).
  const index = new Map<string, number>();
  const pts: Vec3[] = [];
  const remap: number[] = [];
  for (let i = 0; i < vp.length / np; i++) {
    const p: Vec3 = [vp[i * np], vp[i * np + 1], vp[i * np + 2]];
    const key = p.map((x) => Math.round(x * 1e5)).join(",");
    let k = index.get(key);
    if (k === undefined) {
      k = pts.length;
      pts.push(p);
      index.set(key, k);
    }
    remap.push(k);
  }
  const tris: [number, number, number][] = [];
  const normals: Vec3[] = [];
  for (let t = 0; t < tv.length / 3; t++) {
    const [a, b, c] = [remap[tv[t * 3]], remap[tv[t * 3 + 1]], remap[tv[t * 3 + 2]]];
    if (a === b || b === c || a === c) continue;
    const pa = pts[a], pb = pts[b], pc = pts[c];
    const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(...n);
    if (len < 1e-12) continue;
    tris.push([a, b, c]);
    normals.push([n[0] / len, n[1] / len, n[2] / len]);
  }
  const open = new Map<string, { a: number; b: number; t1: number }>();
  const edges: MeshEdges["edges"] = [];
  tris.forEach((tri, t) => {
    for (let k = 0; k < 3; k++) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const o = open.get(key);
      if (o) {
        edges.push({ a: o.a, b: o.b, t1: o.t1, t2: t });
        open.delete(key);
      } else open.set(key, { a, b, t1: t });
    }
  });
  // Edges with only one triangle (shouldn't happen for a closed solid): draw them.
  for (const o of open.values()) edges.push({ a: o.a, b: o.b, t1: o.t1, t2: o.t1 });
  return { pts, tris, normals, edges };
}

/** Project the solid into one view, sorting its lines into visible and hidden. */
function project(m: MeshEdges, s: ViewSpec, id: ViewId, size: [number, number]): View {
  const dot = (n: Vec3) => n[0] * s.toward[0] + n[1] * s.toward[1] + n[2] * s.toward[2];
  const front = m.normals.map((n) => dot(n) > 1e-4);

  // Triangles facing the viewer, flattened, for the "is anything in front of this point" test.
  const flat = m.tris
    .map((tri, t) => {
      if (!front[t]) return null;
      const P = tri.map((i) => m.pts[i]);
      const u = P.map(s.u);
      const w = P.map(s.w);
      const d = P.map(s.depth);
      return {
        u,
        w,
        d,
        minU: Math.min(...u),
        maxU: Math.max(...u),
        minW: Math.min(...w),
        maxW: Math.max(...w),
        maxD: Math.max(...d),
      };
    })
    .filter((x) => x !== null);

  const covered = (u: number, w: number, depth: number) => {
    const E = 1e-6;
    for (const f of flat) {
      if (f.maxD <= depth + 1e-4) continue;
      if (u < f.minU - E || u > f.maxU + E || w < f.minW - E || w > f.maxW + E) continue;
      const [u0, u1, u2] = f.u;
      const [w0, w1, w2] = f.w;
      const den = (w1 - w2) * (u0 - u2) + (u2 - u1) * (w0 - w2);
      if (Math.abs(den) < 1e-12) continue;
      const l0 = ((w1 - w2) * (u - u2) + (u2 - u1) * (w - w2)) / den;
      const l1 = ((w2 - w0) * (u - u2) + (u0 - u2) * (w - w2)) / den;
      const l2 = 1 - l0 - l1;
      if (l0 < -E || l1 < -E || l2 < -E) continue;
      const dd = l0 * f.d[0] + l1 * f.d[1] + l2 * f.d[2];
      if (dd > depth + 1e-4) return true;
    }
    return false;
  };

  const visible: Seg[] = [];
  const hidden: Seg[] = [];
  const seen = new Set<string>();
  for (const e of m.edges) {
    const crease = m.normals[e.t1][0] * m.normals[e.t2][0] + m.normals[e.t1][1] * m.normals[e.t2][1] + m.normals[e.t1][2] * m.normals[e.t2][2] < CREASE;
    const outline = front[e.t1] !== front[e.t2];
    if (!crease && !outline) continue;
    const A = m.pts[e.a];
    const B = m.pts[e.b];
    const ua = s.u(A), wa = s.w(A), ub = s.u(B), wb = s.w(B);
    const len = Math.hypot(ub - ua, wb - wa);
    if (len < 1e-4) continue;
    // Split long edges so a partly hidden line is drawn partly dashed.
    const k = Math.max(1, Math.min(16, Math.ceil(len / 0.25)));
    let runStart = 0;
    let runHidden: boolean | null = null;
    const flush = (end: number) => {
      if (runHidden === null) return;
      const t0 = runStart / k, t1 = end / k;
      const seg: Seg = [ua + (ub - ua) * t0, wa + (wb - wa) * t0, ua + (ub - ua) * t1, wa + (wb - wa) * t1];
      const key = seg.map((x) => Math.round(x * 1000)).join(",") + (runHidden ? "h" : "v");
      if (seen.has(key)) return;
      seen.add(key);
      (runHidden ? hidden : visible).push(seg);
    };
    for (let i = 0; i < k; i++) {
      const t = (i + 0.5) / k;
      const P: Vec3 = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
      const h = covered(s.u(P), s.w(P), s.depth(P));
      if (runHidden !== null && h !== runHidden) {
        flush(i);
        runStart = i;
      }
      runHidden = h;
    }
    flush(k);
  }
  // A hidden line right under a visible one adds nothing.
  const onVisible = (u: number, w: number) =>
    visible.some(([u0, w0, u1, w1]) => {
      const du = u1 - u0, dw = w1 - w0;
      const l2 = du * du + dw * dw;
      const t = Math.max(0, Math.min(1, ((u - u0) * du + (w - w0) * dw) / l2));
      return Math.hypot(u0 + du * t - u, w0 + dw * t - w) < 1e-4;
    });
  const shown = hidden.filter(
    ([u0, w0, u1, w1]) => !(onVisible(u0, w0) && onVisible(u1, w1) && onVisible((u0 + u1) / 2, (w0 + w1) / 2)),
  );
  return { id, width: size[0], height: size[1], visible, hidden: shown };
}

/** Which view shows a feature best. */
export function featureView(f: Feature): ViewId {
  const byFace = (face: string): ViewId => (face.startsWith("face") ? "top" : face.startsWith("edge") ? "front" : "end");
  switch (f.type) {
    case "end-cut":
      return f.miter ? "top" : "front";
    case "taper":
      return f.side.startsWith("edge") ? "top" : "front";
    case "notch":
    case "arc":
      return "top";
    case "dado":
    case "groove":
    case "mortise":
    case "hole":
    case "hole-row":
    case "profile":
      return byFace(f.face);
    case "rabbet":
      return f.side.startsWith("edge") ? "end" : "front";
    case "edge-profile":
      return "end";
    case "part-cut":
      return "top";
    case "facets":
      return "front";
  }
}

/** Make a part's drawing. Returns null until the CSG engine has loaded. */
export function partDrawing(d: Dims, features: Feature[], form?: Form): PartDrawing | null {
  const solid = buildSolid(d, features, [], form);
  if (!solid) return null;
  const [L, T, W] = d.map((x) => x / TICKS_PER_INCH);
  let mesh: MeshEdges;
  try {
    mesh = meshEdges(solid);
  } finally {
    solid.delete();
  }
  const sp = specs(T, W);
  const views = {
    top: project(mesh, sp.top, "top", [L, W]),
    front: project(mesh, sp.front, "front", [L, T]),
    end: project(mesh, sp.end, "end", [W, T]),
  };
  const callouts: Callout[] = [];
  const stations = new Set<number>();
  features.forEach((f, i) => {
    const b = featureBounds(d, f, form);
    if (!b) return;
    const view = featureView(f);
    const c: Vec3 = [0, 1, 2].map((k) => (Math.max(b.min[k], 0) + Math.min(b.max[k], [L, T, W][k])) / 2) as Vec3;
    callouts.push({ n: i + 1, view, u: sp[view].u(c), w: sp[view].w(c) });
    for (const x of featureStations(f, d)) if (x > 1e-3 && x < L - 1e-3) stations.add(round(x));
  });
  // Nudge callouts that land on top of each other.
  for (let i = 0; i < callouts.length; i++)
    for (let j = 0; j < i; j++)
      if (callouts[j].view === callouts[i].view && Math.hypot(callouts[j].u - callouts[i].u, callouts[j].w - callouts[i].w) < 0.3)
        callouts[i] = { ...callouts[i], u: callouts[i].u + 0.45 };
  return { views, callouts, stations: [...stations].sort((a, b) => a - b) };
}

const round = (x: number) => Math.round(x * 1e4) / 1e4;

/**
 * Distances from End 1 (inches) worth marking for a feature, taken from its
 * own numbers so they are exact (not from the faceted solid).
 */
export function featureStations(f: Feature, d: Dims): number[] {
  const t = (x: number) => x / TICKS_PER_INCH;
  const alongLength = (face: FaceId) => faceFrame(face, d).u === 0;
  switch (f.type) {
    case "dado":
      return alongLength(f.face) ? [t(f.at), t(f.at + f.width)] : [];
    case "notch":
      return f.side.startsWith("edge") ? [t(f.at), t(f.at + f.length)] : [];
    case "mortise":
      return alongLength(f.face) ? [t(f.u), t(f.u + f.du)] : [];
    case "hole":
      return alongLength(f.face) ? [t(f.u)] : [];
    case "hole-row":
      return alongLength(f.face) && f.along === "u" ? Array.from({ length: f.count }, (_, i) => t(f.u + i * f.spacing)) : alongLength(f.face) ? [t(f.u)] : [];
    case "profile":
      return [];
    case "taper":
      return [t(f.from), t(f.to)];
    case "arc":
      return f.side.startsWith("edge") ? [t(f.from), t(f.to)] : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Breaks for long parts

/** A piecewise map along the length that shortens stretches with nothing to show. */
export interface LengthMap {
  map: (x: number) => number;
  /** Drawn length after shortening. */
  length: number;
  /** Where the breaks are, in drawn coordinates (center of each gap). */
  breaks: number[];
}

/**
 * Shorten every stretch longer than `minGap` that has no cut in it down to
 * `gap`. `busy` are the x ranges (inches) that must stay true to scale.
 */
export function lengthMap(L: number, busy: [number, number][], minGap: number, gap: number): LengthMap {
  const pad = Math.min(1, gap / 2);
  const ranges = busy
    .map(([a, b]) => [Math.max(0, a - pad), Math.min(L, b + pad)] as [number, number])
    .concat([
      [0, Math.min(L, pad)],
      [Math.max(0, L - pad), L],
    ])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  // Gaps between kept ranges that are long enough to break.
  const cuts: { from: number; to: number }[] = [];
  for (let i = 1; i < merged.length; i++) {
    const from = merged[i - 1][1];
    const to = merged[i][0];
    if (to - from > minGap) cuts.push({ from, to });
  }
  const breaks: number[] = [];
  let removed = 0;
  const knots: { x: number; y: number }[] = [{ x: 0, y: 0 }];
  for (const c of cuts) {
    knots.push({ x: c.from, y: c.from - removed });
    breaks.push(c.from - removed + gap / 2);
    removed += c.to - c.from - gap;
    knots.push({ x: c.to, y: c.to - removed });
  }
  knots.push({ x: L, y: L - removed });
  const map = (x: number) => {
    if (x <= 0) return x;
    for (let i = 1; i < knots.length; i++) {
      const a = knots[i - 1], b = knots[i];
      if (x <= b.x) return b.x === a.x ? b.y : a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x);
    }
    return x - removed;
  };
  return { map, length: L - removed, breaks };
}

/** The x ranges (inches) where a part has cuts, for `lengthMap`. */
export function busyRanges(d: Dims, features: Feature[]): [number, number][] {
  const L = d[0] / TICKS_PER_INCH;
  const out: [number, number][] = [];
  for (const f of features) {
    if (f.type === "edge-profile") continue;
    const b = featureBounds(d, f);
    if (b) out.push([Math.max(0, b.min[0]), Math.min(L, b.max[0])]);
  }
  return out;
}
