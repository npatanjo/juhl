/**
 * Reshaping a part by hand: pushing or pulling an end or an edge, and dragging
 * a corner of its outline.
 *
 * Both keep everything that isn't being changed where it is in the room. A dado
 * 12" up a cabinet side stays lined up with its shelf when the bottom end is
 * pulled down, and a taper that runs to an end keeps running to it.
 *
 * Dragging a corner works on the outline of one of the four long faces. The
 * end beside the corner swings about the end's other corner (a miter on a wide
 * face, a bevel on an edge), and the side beside it swings about where that
 * side starts sloping (a taper). Pulling a corner past the end makes the part
 * longer. Angles can snap to the common ones, and a line the pointer stays
 * close to is left alone, so a clean miter or a clean taper is easy to get.
 *
 * Everything is in the part's own coordinates (ticks, see features.ts).
 */
import { faceFrame, shiftPartCut, type Dims, type EndCut, type EndSide, type Feature, type Taper } from "./features";
import type { Axis, Vec3 } from "./geometry";
import { localSize, localToWorld, type Part } from "./model";
import { inches, type Ticks } from "./units";

/** The four long faces: the ones whose outline shows both ends. */
export type LongFace = "face1" | "face2" | "edge1" | "edge2";
export const LONG_FACES: LongFace[] = ["face1", "face2", "edge1", "edge2"];

/** A corner of a long face's outline. */
export interface CornerRef {
  /** The face the corner is dragged on. */
  face: LongFace;
  end: EndSide;
  /** The long face on the corner's other side. */
  side: LongFace;
}

/** End angles Shift snaps to (degrees off square). 22.5° and 30° make octagons and hexagons. */
export const END_ANGLES = [0, 5, 10, 15, 22.5, 30, 45, 60, 75];
/** Taper angles Shift snaps to (degrees off the side). */
export const TAPER_ANGLES = [0, 1, 2, 3, 4, 5, 7.5, 10, 15, 22.5, 30, 45];
/** The steepest end a saw can cut (matches the end-cut limit in features.ts). */
export const MAX_END_ANGLE = 75;
/** Always leave this much wood. */
const MIN_STOCK = inches(1 / 4);

const isWide = (f: LongFace) => f === "face1" || f === "face2";

/** The two sides of a face's outline: the low one first (Edge 1 or Face 2). */
export function sidesOf(face: LongFace): [LongFace, LongFace] {
  return isWide(face) ? ["edge1", "edge2"] : ["face2", "face1"];
}

const otherSide = (c: CornerRef): LongFace => {
  const [a, b] = sidesOf(c.face);
  return c.side === a ? b : a;
};

/** The part axis across a face's outline: width on a wide face, thickness on an edge. */
export const acrossAxis = (face: LongFace): Axis => (isWide(face) ? 2 : 1);

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const clampEnd = (a: number) => Math.max(-MAX_END_ANGLE, Math.min(MAX_END_ANGLE, a || 0));

/* ---------- Where a corner is ---------- */

/** A plane n·p = c in part coordinates. */
interface Plane {
  n: Vec3;
  c: number;
}

/** The surface of an end: square, or the end cut's plane. */
function endPlane(d: Dims, end: EndSide, cut: EndCut | undefined): Plane {
  const L = d[0];
  if (!cut) return { n: [1, 0, 0], c: end === "end2" ? L : 0 };
  const { tm, tb, k } = endInset(cut, d);
  // Inset from the end: a(y, z) = k + tm z + tb y. End 2 is at x = L - a, End 1 at x = a.
  return end === "end2" ? { n: [1, tb, tm], c: L - k } : { n: [1, -tb, -tm], c: k };
}

/** An end cut as an inset from the end: a(y, z) = k + tm·z + tb·y (never below zero on the box). */
function endInset(cut: EndCut, d: Dims): { tm: number; tb: number; k: number } {
  const [, T, W] = d;
  const tm = Math.tan(rad(clampEnd(cut.miter)));
  const tb = Math.tan(rad(clampEnd(cut.bevel)));
  // The long point is on the side that isn't shortened (see cuttersFor).
  const z0 = cut.miter >= 0 ? 0 : W;
  const y0 = cut.bevel >= 0 ? 0 : T;
  return { tm, tb, k: -tm * z0 - tb * y0 };
}

/** Taper depth at x (it runs on as a straight line past its ends). */
const taperDepth = (t: Taper, x: number) => {
  const span = t.to - t.from;
  const slope = span > 0 ? (t.depthTo - t.depthFrom) / span : 0;
  return t.depthFrom + slope * (x - t.from);
};
const taperSlope = (t: Taper) => (t.to - t.from > 0 ? (t.depthTo - t.depthFrom) / (t.to - t.from) : 0);

/** The surface of a long face near x: flat, or the taper on it there. */
function sidePlane(d: Dims, side: LongFace, taper: Taper | undefined): Plane {
  const f = faceFrame(side, d);
  const n: Vec3 = [0, 0, 0];
  n[f.n] = 1;
  if (!taper) return { n, c: f.plane };
  // Coordinate across = plane + inward·depth(x).
  const slope = taperSlope(taper);
  n[0] = -f.inward * slope;
  return { n, c: f.plane + f.inward * (taper.depthFrom - slope * taper.from) };
}

/** The taper on a side that covers x, if any (the deepest one there). */
function taperAt(features: Feature[], side: LongFace, x: number): Taper | undefined {
  let best: Taper | undefined;
  for (const f of features) {
    if (f.type !== "taper" || f.side !== side) continue;
    const lo = Math.min(f.from, f.to);
    const hi = Math.max(f.from, f.to);
    if (x < lo - 1 || x > hi + 1) continue;
    if (!best || taperDepth(f, x) > taperDepth(best, x)) best = f;
  }
  return best;
}

const endCutOf = (features: Feature[], end: EndSide) =>
  features.filter((f): f is EndCut => f.type === "end-cut" && f.end === end).pop();

function solve3(a: Plane, b: Plane, c: Plane): Vec3 | null {
  const [a1, a2, a3] = a.n;
  const [b1, b2, b3] = b.n;
  const [c1, c2, c3] = c.n;
  const det = a1 * (b2 * c3 - b3 * c2) - a2 * (b1 * c3 - b3 * c1) + a3 * (b1 * c2 - b2 * c1);
  if (Math.abs(det) < 1e-12) return null;
  const x = (a.c * (b2 * c3 - b3 * c2) - a2 * (b.c * c3 - b3 * c.c) + a3 * (b.c * c2 - b2 * c.c)) / det;
  const y = (a1 * (b.c * c3 - b3 * c.c) - a.c * (b1 * c3 - b3 * c1) + a3 * (b1 * c.c - b.c * c1)) / det;
  const z = (a1 * (b2 * c.c - b.c * c2) - a2 * (b1 * c.c - b.c * c1) + a.c * (b1 * c2 - b2 * c1)) / det;
  return [x, y, z];
}

/**
 * Where a corner of a face's outline really is, with the end's cut and any
 * tapers on the two long faces that meet there (part coordinates, ticks).
 */
export function cornerPoint(d: Dims, features: Feature[], c: CornerRef): Vec3 {
  const end = endPlane(d, c.end, endCutOf(features, c.end));
  let x = c.end === "end2" ? d[0] : 0;
  let p: Vec3 = [x, 0, 0];
  // Tapers that reach the corner depend on where it is along the length, so settle it in a couple of passes.
  for (let i = 0; i < 3; i++) {
    const q = solve3(end, sidePlane(d, c.side, taperAt(features, c.side, x)), sidePlane(d, c.face, taperAt(features, c.face, x)));
    if (!q) break;
    p = q;
    if (Math.abs(q[0] - x) < 1e-6) break;
    x = q[0];
  }
  return p;
}

/** The four corners of a face's outline. */
export function faceCorners(d: Dims, features: Feature[], face: LongFace): { ref: CornerRef; point: Vec3 }[] {
  const out: { ref: CornerRef; point: Vec3 }[] = [];
  for (const end of ["end1", "end2"] as EndSide[])
    for (const side of sidesOf(face)) {
      const ref = { face, end, side };
      out.push({ ref, point: cornerPoint(d, features, ref) });
    }
  return out;
}

/* ---------- Keeping things in place ---------- */

/** Slide every position measured along `axis` from the part's low side by `s` ticks. */
export function shiftFeatures(features: Feature[], axis: 0 | 2, s: number, d: Dims): Feature[] {
  if (!s) return features;
  return features.map((f): Feature => {
    switch (f.type) {
      case "end-cut":
      case "rabbet":
      case "edge-profile":
        return f;
      case "taper":
        return axis === 0 ? { ...f, from: f.from + s, to: f.to + s } : f;
      case "notch":
        return faceFrame(f.side, d).u === axis ? { ...f, at: f.at + s } : f;
      case "dado":
        return faceFrame(f.face, d).u === axis ? { ...f, at: f.at + s } : f;
      case "groove":
        return faceFrame(f.face, d).v === axis ? { ...f, at: f.at + s } : f;
      case "arc":
        return faceFrame(f.side, d).u === axis ? { ...f, from: f.from + s, to: f.to + s } : f;
      case "mortise":
      case "hole":
      case "hole-row": {
        const fr = faceFrame(f.face, d);
        return { ...f, u: fr.u === axis ? f.u + s : f.u, v: fr.v === axis ? f.v + s : f.v };
      }
      case "profile": {
        const fr = faceFrame(f.face, d);
        return { ...f, points: f.points.map((p) => ({ ...p, u: fr.u === axis ? p.u + s : p.u, v: fr.v === axis ? p.v + s : p.v })) };
      }
      case "part-cut":
        return shiftPartCut(f, axis === 0 ? [s, 0, 0] : [0, 0, s]);
      case "facets":
        // Measured from the nearer side, so they go with whichever end or edge moved.
        return f;
    }
  });
}

/**
 * Fit a taper to the length 0..L: a taper that ran to an end that moved
 * follows it (its slope carries on), and a taper is cut off where it would
 * leave the part or run out of depth. Returns null when nothing is left.
 */
function fitTaper(t: Taper, L: Ticks, reaches: { end1: boolean; end2: boolean }): Taper | null {
  const slope = taperSlope(t);
  let from = Math.min(t.from, t.to);
  let to = Math.max(t.from, t.to);
  if (reaches.end1) from = 0;
  if (reaches.end2) to = L;
  from = Math.max(0, from);
  to = Math.min(L, to);
  if (to - from < 1) return null;
  const at = (x: number) => t.depthFrom + slope * (x - t.from);
  let dFrom = at(from);
  let dTo = at(to);
  // Where the slope runs out of wood, the taper stops.
  if (dFrom < 0 && dTo <= 0) return null;
  if (dFrom < 0) {
    from = t.from - t.depthFrom / slope;
    dFrom = 0;
  } else if (dTo < 0) {
    to = t.from - t.depthFrom / slope;
    dTo = 0;
  }
  const r = (v: number) => Math.round(v);
  const out = { ...t, from: r(from), to: r(to), depthFrom: Math.max(0, r(dFrom)), depthTo: Math.max(0, r(dTo)) };
  if (out.to - out.from < 1 || (out.depthFrom <= 0 && out.depthTo <= 0)) return null;
  return out;
}

/**
 * Features after an end moves to `at` (old part coordinates along the length),
 * in the new part's coordinates. Returns the new length too.
 */
export function moveEndFeatures(features: Feature[], d: Dims, end: EndSide, at: number): { length: Ticks; features: Feature[]; originShift: Ticks } {
  const L = d[0];
  const length = Math.round(end === "end2" ? at : L - at);
  const originShift = end === "end1" ? L - length : 0;
  const shifted = shiftFeatures(features, 0, -originShift, d);
  const out: Feature[] = [];
  for (let i = 0; i < shifted.length; i++) {
    const f = shifted[i];
    if (f.type !== "taper") {
      out.push(f);
      continue;
    }
    // Did the taper run to the end that moved (in the old part)?
    const old = features[i] as Taper;
    const reaches = {
      end1: end === "end1" && Math.min(old.from, old.to) <= 1,
      end2: end === "end2" && Math.max(old.from, old.to) >= L - 1,
    };
    const fit = fitTaper(f, length, reaches);
    if (fit) out.push(fit);
  }
  return { length, features: out, originShift };
}

/**
 * Move the part's corner so that its own coordinate `origin` (old) becomes the
 * new origin, with a new size. Everything stays put in the room.
 */
function placed(p: Part, origin: Vec3, next: Pick<Part, "length" | "width">): Vec3 {
  const flat: Part = { ...p, frame: undefined };
  const [L, T, W] = [next.length, localSize(p)[1], next.width];
  const min: Vec3 = [Infinity, Infinity, Infinity];
  for (const x of [0, L])
    for (const y of [0, T])
      for (const z of [0, W]) {
        const w = localToWorld(flat, [origin[0] + x, origin[1] + y, origin[2] + z]);
        for (let i = 0; i < 3; i++) min[i] = Math.min(min[i], w[i]);
      }
  return min.map((v) => Math.round(v)) as Vec3;
}

/**
 * Push or pull one end (localAxis 0) or long edge (localAxis 2) so the part's
 * size there is `extent`. The opposite side stays where it is, and so does
 * every cut that isn't on the side that moves.
 */
export function resizePart(p: Part, localAxis: 0 | 2, atMax: boolean, extent: Ticks): Part {
  const d = localSize(p);
  if (localAxis === 0) {
    const end: EndSide = atMax ? "end2" : "end1";
    const r = moveEndFeatures(p.features ?? [], d, end, atMax ? extent : d[0] - extent);
    const pos = placed(p, [r.originShift, 0, 0], { length: r.length, width: p.width });
    return withFeatures({ ...p, length: r.length, pos }, r.features);
  }
  const W = d[2];
  const shift = atMax ? 0 : extent - W;
  const pos = placed(p, [0, 0, -shift], { length: p.length, width: extent });
  return withFeatures({ ...p, width: extent, pos }, shiftFeatures(p.features ?? [], 2, shift, d));
}

/** The same features moved the way resizePart moves a part's own (for joint cuts and snapping checks). */
export function resizeFeatures(features: Feature[], d: Dims, localAxis: 0 | 2, atMax: boolean, extent: Ticks): Feature[] {
  if (localAxis === 0) return moveEndFeatures(features, d, atMax ? "end2" : "end1", atMax ? extent : d[0] - extent).features;
  return shiftFeatures(features, 2, atMax ? 0 : extent - d[2], d);
}

function withFeatures(p: Part, features: Feature[]): Part {
  if (features.length) return { ...p, features };
  const { features: _f, ...rest } = p;
  return rest;
}

/* ---------- Dragging a corner ---------- */

export interface CornerOptions {
  /** Snap the end and the side to END_ANGLES and TAPER_ANGLES. */
  snapAngles?: boolean;
  /** A line the pointer stays this close to (ticks) is left as it was. */
  stick?: number;
  /** The grid: how far the corner moves is rounded to this (ticks), unless angles snap. */
  step?: Ticks;
  /** Id for a new feature. */
  newId: (kind: "end-cut" | "taper") => string;
}

export interface CornerResult {
  length: Ticks;
  /** The old coordinate along the length that is the new End 1 (non-zero when End 1 moved). */
  originShift: Ticks;
  features: Feature[];
  /** The end's angle off square (a miter on a wide face, a bevel on an edge), when it changed. */
  endAngle: number | null;
  /** The side's taper angle, when it changed. */
  taperAngle: number | null;
  /** Where the corner ended up, in the new part's coordinates. */
  corner: Vec3;
}

/** 2D point in a face's outline: u along the length, v across. */
type P2 = [number, number];
const cross2 = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const sub2 = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];

/** Distance from p to the line through o with direction dir. */
const lineDist = (p: P2, o: P2, dir: P2) => Math.abs(cross2(dir, sub2(p, o))) / Math.hypot(dir[0], dir[1]);

/** Foot of p on the line through o with direction dir. */
function project(p: P2, o: P2, dir: P2): P2 {
  const t = ((p[0] - o[0]) * dir[0] + (p[1] - o[1]) * dir[1]) / (dir[0] * dir[0] + dir[1] * dir[1]);
  return [o[0] + dir[0] * t, o[1] + dir[1] * t];
}

/** Where two lines (point, direction) cross, or null when they're parallel. */
function meet(o1: P2, d1: P2, o2: P2, d2: P2): P2 | null {
  const den = cross2(d1, d2);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross2(sub2(o2, o1), d2) / den;
  return [o1[0] + d1[0] * t, o1[1] + d1[1] * t];
}

/** The nearest angle in a list, keeping the sign. */
export function snapAngle(a: number, list: number[]): number {
  const m = Math.abs(a);
  let best = list[0];
  for (const x of list) if (Math.abs(x - m) < Math.abs(best - m)) best = x;
  return a < 0 ? -best : best;
}

/**
 * Drag a corner of a face's outline to `target` ([along the length, across],
 * old part coordinates in ticks). Returns the reshaped part's length and
 * features, or null when the shape can't be made (it would cut through the
 * part or leave less than 1/4" of wood).
 */
/** The lines meeting at a corner as it is now, in its face's outline. */
function cornerSetup(d: Dims, features: Feature[], c: CornerRef) {
  const [L] = d;
  const across = acrossAxis(c.face);
  const third: Axis = across === 2 ? 1 : 2;
  const toward = c.end === "end2" ? -1 : 1; // going into the part along the length
  const endX = c.end === "end2" ? L : 0;
  const P3 = cornerPoint(d, features, c);
  const Q3 = cornerPoint(d, features, { ...c, side: otherSide(c) });
  const P: P2 = [P3[0], P3[across]];

  // The end now: its cut's other angle stays as it is.
  const cut = endCutOf(features, c.end);
  const ins = cut ? endInset(cut, d) : { tm: 0, tb: 0, k: 0 };
  const keepSlope = across === 2 ? ins.tb : ins.tm; // the angle this face doesn't show
  // The end's line in this face (at the corner's depth): inset a = aQ + ke·(v - vQ).
  const insetOf = (x: number) => toward * (x - endX);
  const aQ = insetOf(Q3[0]) + keepSlope * (P3[third] - Q3[third]);
  const Q: P2 = [endX + toward * aQ, Q3[across]];
  const endDir = (ke: number): P2 => [toward * ke, 1];

  // The side now: the taper that reaches this corner, or the flat side.
  const sf = faceFrame(c.side, d);
  const tp = taperAt(features, c.side, P3[0]);
  const pivotX = tp ? (c.end === "end2" ? Math.min(tp.from, tp.to) : Math.max(tp.from, tp.to)) : c.end === "end2" ? 0 : L;
  const pivotDepth = tp ? taperDepth(tp, pivotX) : 0;
  const R: P2 = [pivotX, sf.plane + sf.inward * pivotDepth];
  const sideDir = (ks: number): P2 => [1, sf.inward * ks]; // ks: depth gained per tick along the length
  const ks0 = tp ? taperSlope(tp) : 0;
  const ke0 = (insetOf(P[0]) - aQ) / (P[1] - Q[1] || 1);
  return { L, across, third, toward, endX, P3, Q3, P, cut, ins, keepSlope, insetOf, aQ, Q, endDir, sf, tp, pivotX, pivotDepth, R, sideDir, ks0, ke0 };
}

/**
 * The two lines that meet at a corner now, for guides while it's dragged: the
 * end (through the end's other corner) and the side (along the length), as
 * pairs of points in part coordinates.
 */
export function cornerLines(d: Dims, features: Feature[], c: CornerRef): { end: [Vec3, Vec3]; side: [Vec3, Vec3] } {
  const s = cornerSetup(d, features, c);
  const at = (p: P2): Vec3 => {
    const v: Vec3 = [p[0], 0, 0];
    v[s.across] = p[1];
    v[s.third] = s.P3[s.third];
    return v;
  };
  const dir = s.sideDir(s.ks0);
  return { end: [at(s.Q), at(s.P)], side: [at(s.P), at([s.P[0] + dir[0] * s.toward, s.P[1] + dir[1] * s.toward])] };
}

/** Cut a corner back so its end is `angle` degrees off square, the end's other corner staying where it is. */
export function cornerAtAngle(d: Dims, features: Feature[], c: CornerRef, angle: number, newId: CornerOptions["newId"]): CornerResult | null {
  const s = cornerSetup(d, features, c);
  const ke = Math.tan(rad(clampEnd(Math.abs(angle)))) * Math.sign(s.P[1] - s.Q[1]);
  const target = meet(s.Q, s.endDir(ke), s.P, s.sideDir(s.ks0));
  return target ? dragCorner(d, features, c, target, { stick: 0.5, newId }) : null;
}

export function dragCorner(d: Dims, features: Feature[], c: CornerRef, target: P2, opts: CornerOptions): CornerResult | null {
  const { L, across, third, toward, endX, P3, P, cut, ins, keepSlope, insetOf, aQ, Q, endDir, sf, tp, pivotX, pivotDepth, R, sideDir, ks0, ke0 } =
    cornerSetup(d, features, c);

  // Where the pointer wants the corner, on the grid.
  const step = !opts.snapAngles && opts.step && opts.step > 1 ? opts.step : 1;
  let T: P2 = [P[0] + Math.round((target[0] - P[0]) / step) * step, P[1] + Math.round((target[1] - P[1]) / step) * step];
  // Never past the far side, and never off the near one: always leave some wood.
  const maxDepth = sf.maxDepth - MIN_STOCK;
  const depthAt = (v: number) => sf.inward * (v - sf.plane);
  const dT = depthAt(T[1]);
  if (dT < 0) T = [T[0], sf.plane];
  else if (dT > maxDepth) T = [T[0], sf.plane + sf.inward * maxDepth];

  // Lines the pointer stays close to are left alone.
  const stick = opts.stick ?? 0;
  const keepSide = lineDist(T, R, sideDir(ks0)) <= stick || depthAt(T[1]) <= 0 && !tp;
  const keepEnd = lineDist(T, Q, endDir(ke0)) <= stick;
  if (keepSide && keepEnd) return { length: L, originShift: 0, features, endAngle: null, taperAngle: null, corner: P3 };
  if (keepSide) T = project(T, R, sideDir(ks0));
  else if (keepEnd) T = project(T, Q, endDir(ke0));

  // The new lines through the corner.
  let ke = keepEnd ? ke0 : (insetOf(T[0]) - aQ) / (T[1] - Q[1]);
  let ks = keepSide ? ks0 : Math.abs(T[0] - R[0]) < 1e-9 ? ks0 : (depthAt(T[1]) - pivotDepth) / (T[0] - R[0]);
  if (!Number.isFinite(ke) || !Number.isFinite(ks)) return null;
  let endAngle = keepEnd ? null : deg(Math.atan(ke));
  let taperAngle = keepSide ? null : deg(Math.atan(ks));
  if (endAngle !== null) {
    endAngle = opts.snapAngles ? snapAngle(endAngle, END_ANGLES) : Math.round(endAngle * 10) / 10;
    endAngle = clampEnd(endAngle);
    ke = Math.tan(rad(endAngle));
  }
  if (taperAngle !== null) {
    if (opts.snapAngles) taperAngle = snapAngle(taperAngle, TAPER_ANGLES);
    ks = Math.tan(rad(taperAngle));
  }
  const corner = meet(Q, endDir(ke), R, sideDir(ks));
  if (!corner) return null;

  // The end's new cut, measured from where its long point now is.
  const [, Th, W] = d;
  const tm = across === 2 ? ke : ins.tm;
  const tb = across === 2 ? ins.tb : ke;
  // a(y, z) = k + tm·z + tb·y passes through Q (in this face's plane).
  const k = aQ - ke * Q[1] - keepSlope * P3[third];
  const aMin = k + Math.min(0, tm * W) + Math.min(0, tb * Th);
  const newEnd = endX + toward * aMin;
  const miter = across === 2 ? (endAngle ?? (cut?.miter ?? 0)) : (cut?.miter ?? 0);
  const bevel = across === 2 ? (cut?.bevel ?? 0) : (endAngle ?? (cut?.bevel ?? 0));

  // Rebuild the features in the old coordinates (each in its old place in the list), then move the end.
  const ec: EndCut | null =
    Math.abs(miter) >= 0.05 || Math.abs(bevel) >= 0.05
      ? { id: cut?.id ?? opts.newId("end-cut"), type: "end-cut", end: c.end, miter: round2(miter), bevel: round2(bevel) }
      : null;
  const taper: Taper | null = keepSide
    ? (tp ?? null)
    : {
        id: tp?.id ?? opts.newId("taper"),
        type: "taper",
        side: c.side as Taper["side"],
        // It runs to this end; moveEndFeatures carries it on to wherever the end ends up.
        from: c.end === "end2" ? pivotX : endX,
        to: c.end === "end2" ? endX : pivotX,
        depthFrom: c.end === "end2" ? pivotDepth : pivotDepth + ks * (endX - pivotX),
        depthTo: c.end === "end2" ? pivotDepth + ks * (endX - pivotX) : pivotDepth,
      };
  const next: Feature[] = [];
  for (const f of features) {
    if (f === cut) {
      if (ec) next.push(ec);
    } else if (f === tp) {
      if (taper) next.push(taper);
    } else next.push(f);
  }
  if (ec && !cut) next.push(ec);
  if (taper && !tp) next.push(taper);

  const moved = moveEndFeatures(next, d, c.end, newEnd);
  const result: CornerResult = {
    length: moved.length,
    originShift: moved.originShift,
    features: moved.features,
    endAngle,
    taperAngle,
    corner: [corner[0] - moved.originShift, 0, 0],
  };
  result.corner[across] = corner[1];
  result.corner[third] = P3[third];
  if (!fits(result, d)) return null;
  return result;
}

const round2 = (a: number) => Math.round(a * 100) / 100;

/** Enough wood left between the ends, and nothing longer than a saw can cut. */
function fits(r: CornerResult, d: Dims): boolean {
  const [, T, W] = d;
  const L = r.length;
  if (L < MIN_STOCK) return false;
  let shortest = L;
  for (const f of r.features) {
    if (f.type === "end-cut") {
      const tm = Math.abs(Math.tan(rad(clampEnd(f.miter))));
      const tb = Math.abs(Math.tan(rad(clampEnd(f.bevel))));
      shortest -= tm * W + tb * T;
    }
    if (f.type === "taper" && Math.max(f.depthFrom, f.depthTo) > faceFrame(f.side, [L, T, W]).maxDepth - MIN_STOCK + 1) return false;
  }
  return shortest >= MIN_STOCK;
}

/** Apply a corner drag's result to the part, keeping the rest of it where it was. */
export function applyCorner(p: Part, r: CornerResult): Part {
  const pos = placed(p, [r.originShift, 0, 0], { length: r.length, width: p.width });
  return withFeatures({ ...p, length: r.length, pos }, r.features);
}
