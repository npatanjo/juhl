/**
 * Joints between two parts.
 *
 * Joints that fasten touching parts: screws through the face, pocket screws,
 * glue, and dowels. Joints that cut the parts: a housing (one part sits in a
 * dado, rabbet, notch or mortise cut into the other where they overlap) and a
 * half-lap (both parts are cut halfway where they cross). Joint cuts are not
 * stored on the parts; they are worked out from the joint each time, so
 * deleting a joint always removes its cut.
 */
import { SCREWS, getScrew, type Screw } from "./hardware";
import { qconj, qrot, qSame, type Quat } from "./frame";
import { findContact, intersects, type Axis, type Box, type Contact, type Vec3 } from "./geometry";
import { shiftPartCut, type Dims, type Feature } from "./features";
import { localSize, partBox, partFrame, partSize, type Joint, type JointType, type Part, type TenonSpec } from "./model";
import { formatLength, inches, type Ticks } from "./units";

export interface JointGeometry {
  /** Contact between the parts, in A's frame (see frame.ts). */
  contact: Contact;
  /** Thickness of part A along the screw direction. */
  throughDepth: Ticks;
  /** Depth of part B along the screw direction. */
  biteDepth: Ticks;
  /** A's frame, to turn contact coordinates into world coordinates. */
  frame: Quat;
}

export const sameFrame = (a: Part, b: Part) => qSame(partFrame(a), partFrame(b), 1e-9);

/** B's box corners in A's frame. */
function cornersInFrameOf(a: Part, b: Part): Vec3[] {
  const bb = partBox(b);
  const rel = (v: Vec3) => qrot(qconj(partFrame(a)), qrot(partFrame(b), v));
  const out: Vec3[] = [];
  for (const x of [bb.min[0], bb.max[0]]) for (const y of [bb.min[1], bb.max[1]]) for (const z of [bb.min[2], bb.max[2]]) out.push(rel([x, y, z]));
  return out;
}

/** Clip a convex polygon to an axis-aligned rectangle (Sutherland–Hodgman). */
function clipToRect(poly: [number, number][], x0: number, x1: number, y0: number, y1: number): [number, number][] {
  const edges: [(p: [number, number]) => number][] = [[(p) => p[0] - x0], [(p) => x1 - p[0]], [(p) => p[1] - y0], [(p) => y1 - p[1]]];
  let out = poly;
  for (const [f] of edges) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const p = inp[i];
      const q = inp[(i + 1) % inp.length];
      const fp = f(p);
      const fq = f(q);
      if (fp >= 0) out.push(p);
      if (fp >= 0 !== fq >= 0) {
        const t = fp / (fp - fq);
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
    if (!out.length) break;
  }
  return out;
}

function convexHull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-9) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-9) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const polyArea = (p: [number, number][]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
};

/**
 * Where two parts touch face to face, in A's frame. Parts at the same angle
 * use exact box math; parts at different angles are checked face by face.
 */
export function partContact(a: Part, b: Part): Contact | null {
  const ba = partBox(a);
  if (sameFrame(a, b)) return findContact(ba, partBox(b));
  const cs = cornersInFrameOf(a, b);
  let best: Contact | null = null;
  for (let ax = 0 as Axis; ax < 3; ax = (ax + 1) as Axis) {
    const vals = cs.map((c) => c[ax]);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    // B must have a face square to this axis: four corners at each extreme.
    const nLo = vals.filter((v) => Math.abs(v - lo) < 0.01).length;
    const nHi = vals.filter((v) => Math.abs(v - hi) < 0.01).length;
    if (nLo !== 4 || nHi !== 4) continue;
    let side: 1 | -1 | 0 = 0;
    let plane = 0;
    if (Math.abs(ba.max[ax] - lo) <= 1) {
      side = 1;
      plane = ba.max[ax];
    } else if (Math.abs(hi - ba.min[ax]) <= 1) {
      side = -1;
      plane = ba.min[ax];
    }
    if (!side) continue;
    const [o1, o2] = ([0, 1, 2] as Axis[]).filter((i) => i !== ax);
    const poly = clipToRect(
      convexHull(cs.map((c) => [c[o1], c[o2]] as [number, number])),
      ba.min[o1],
      ba.max[o1],
      ba.min[o2],
      ba.max[o2],
    );
    if (poly.length < 3) continue;
    const area = polyArea(poly);
    if (area < 4) continue;
    const min: Vec3 = [0, 0, 0];
    const max: Vec3 = [0, 0, 0];
    min[o1] = Math.min(...poly.map((p) => p[0]));
    max[o1] = Math.max(...poly.map((p) => p[0]));
    min[o2] = Math.min(...poly.map((p) => p[1]));
    max[o2] = Math.max(...poly.map((p) => p[1]));
    min[ax] = max[ax] = plane;
    if (!best || area > best.area) best = { axis: ax, side, plane, rect: { min, max }, area };
  }
  return best;
}

/** B's size along an axis of A's frame. */
function extentInFrameOf(a: Part, b: Part, ax: Axis): Ticks {
  if (sameFrame(a, b)) return partSize(b)[ax];
  const vals = cornersInFrameOf(a, b).map((c) => c[ax]);
  return Math.max(...vals) - Math.min(...vals);
}

export function jointGeometry(a: Part, b: Part): JointGeometry | null {
  const contact = partContact(a, b);
  if (!contact) return null;
  const ax = contact.axis;
  return {
    contact,
    throughDepth: partSize(a)[ax],
    biteDepth: Math.round(extentInFrameOf(a, b, ax)),
    frame: partFrame(a),
  };
}

/** Where two parts overlap (for joints that cut), in their shared frame. */
export function overlapBox(a: Part, b: Part): Box | null {
  if (!sameFrame(a, b)) return null;
  const ba = partBox(a);
  const bb = partBox(b);
  if (!intersects(ba, bb)) return null;
  return {
    min: [0, 1, 2].map((i) => Math.max(ba.min[i], bb.min[i])) as Vec3,
    max: [0, 1, 2].map((i) => Math.min(ba.max[i], bb.max[i])) as Vec3,
  };
}

/** Longest screw that won't poke out the far side of B. */
const maxScrew = (g: JointGeometry) => g.throughDepth + g.biteDepth - inches(1 / 8);

export const usesFastener = (t: JointType) => t === "screw" || t === "pocket-screw" || t === "dowel";
/** Joints that cut into the parts. */
export const cutsParts = (t: JointType) => t === "housing" || t === "half-lap" || t === "miter" || t === "mortise-tenon";
/** Joints whose parts must overlap (the rest must touch). */
export const needsOverlap = (t: JointType) => t === "housing" || t === "half-lap" || t === "miter";
/** Is the joint's geometry there: overlapping or touching as the type needs? */
export const jointPresent = (j: Joint, a: Part, b: Part) => (needsOverlap(j.type) ? !!overlapBox(a, b) : !!jointGeometry(a, b));

/**
 * Pick a fastener. Wood screws: about 1" of thread in the second part (or
 * 2/3 of it, if it's thin), without coming out the back. Dowels: about a third
 * of the thinner part's thickness.
 */
export function recommendScrew(g: JointGeometry, type: JointType): Screw {
  if (type === "pocket-screw") {
    // Pocket screws: 1-1/4" for 3/4" stock, 2-1/2" for 1-1/2" stock.
    return getScrew(g.throughDepth >= inches(1.25) ? "pocket-8-2.5" : "pocket-8-1.25");
  }
  if (type === "dowel") {
    const thin = Math.min(...[0, 1, 2].filter((i) => i !== g.contact.axis).map((i) => g.contact.rect.max[i] - g.contact.rect.min[i]));
    const dowels = SCREWS.filter((s) => s.kind === "dowel");
    const target = thin / 3;
    return dowels.reduce((best, s) => (Math.abs(s.diameter! - target) < Math.abs(best.diameter! - target) ? s : best));
  }
  const target = g.throughDepth + Math.min(inches(1), Math.round((g.biteDepth * 2) / 3));
  const limit = maxScrew(g);
  const candidates = SCREWS.filter((s) => s.kind === "wood" && s.length <= limit);
  const pool = candidates.length ? candidates : SCREWS.filter((s) => s.kind === "wood").slice(0, 1);
  return pool.reduce((best, s) => (Math.abs(s.length - target) < Math.abs(best.length - target) ? s : best));
}

/** A sensible screw count for the size of the contact face. */
export function recommendCount(g: JointGeometry, type: JointType = "screw"): number {
  const r = g.contact.rect;
  const spans = [0, 1, 2].filter((i) => i !== g.contact.axis).map((i) => r.max[i] - r.min[i]);
  const long = Math.max(...spans);
  if (type === "dowel") return Math.max(2, Math.min(8, Math.round(long / inches(4)) + 1));
  // about one screw per 6", at least 2
  return Math.max(2, Math.min(12, Math.round(long / inches(6)) + 1));
}

/** Contact faces that are mostly end grain glue poorly. */
function endGrainShare(a: Part, b: Part, g: JointGeometry): number {
  // A part's length runs along its local x; find which frame axis that is for each.
  const lenAxis = (p: Part) => {
    const s = partSize(p);
    const L = p.length;
    return s.findIndex((v) => v === L);
  };
  const ax = g.contact.axis;
  let ends = 0;
  if (lenAxis(a) === ax) ends++;
  if (sameFrame(a, b) && lenAxis(b) === ax) ends++;
  return ends;
}

export function jointIssues(j: Joint, parts: Map<string, Part>): string[] {
  const a = parts.get(j.a);
  const b = parts.get(j.b);
  if (!a || !b) return ["This joint refers to a part that no longer exists."];
  if (j.type === "mortise-tenon") {
    if (!sameFrame(a, b)) return ["Joint cuts need both parts at the same angle."];
    const t = tenonGeometry(a, b, j);
    return t ? tenonIssues(t, a, b) : [`The end of "${a.name}" needs to touch a face of "${b.name}" for a mortise and tenon.`];
  }
  if (cutsParts(j.type)) {
    if (!sameFrame(a, b)) return ["Joint cuts need both parts at the same angle."];
    const o = overlapBox(a, b);
    if (!o)
      return [
        `"${a.name}" and "${b.name}" need to overlap where the joint goes. Slide one into the other by the depth of the cut.`,
      ];
    const issues: string[] = [];
    if (j.type === "housing") {
      const cut = housingFeature(b, o, j.id);
      if (!cut) issues.push(`The cut would split "${b.name}" in two. Overlap the parts less.`);
    } else if (j.type === "miter") {
      if (!miterCut(a, b, o, j.id) || !miterCut(b, a, o, j.id))
        issues.push("For a miter, the parts must meet at a corner, each running to the outside of the other.");
    } else {
      if (!halfLapAxis(a, b, o)) issues.push("For a half-lap the parts must cross, each passing fully through the other's thickness.");
    }
    return issues;
  }
  const g = jointGeometry(a, b);
  if (!g) return [`"${a.name}" and "${b.name}" don't touch. Move them face to face.`];
  const issues: string[] = [];
  if (j.type === "glue") {
    if (g.contact.area < inches(1) * inches(1)) issues.push("The glue surface is very small. Add screws or dowels.");
    if (endGrainShare(a, b, g) > 0) issues.push("End grain doesn't glue well. Add screws or dowels.");
    return issues;
  }
  const screw = getScrew(j.screwId);
  if (j.type === "screw" && screw.kind !== "wood") issues.push("Use wood screws for a face-screwed joint.");
  if (j.type === "pocket-screw" && screw.kind !== "pocket") issues.push("Use pocket screws for a pocket screw joint.");
  if (j.type === "dowel" && screw.kind !== "dowel") issues.push("Pick a dowel size for a dowel joint.");
  if (j.type === "screw") {
    if (screw.length > maxScrew(g))
      issues.push(`${formatLength(screw.length)} screws will poke out of "${b.name}". Use ${formatLength(maxScrew(g))} or shorter.`);
    const bite = screw.length - g.throughDepth;
    if (bite < inches(1 / 2))
      issues.push(`Only ${formatLength(Math.max(0, bite))} of thread reaches "${b.name}". Use a longer screw.`);
  }
  if (j.type === "dowel") {
    const half = screw.length / 2 + inches(1 / 16);
    if (half > g.throughDepth - inches(1 / 8)) issues.push(`"${a.name}" is too thin for ${formatLength(screw.length)} dowels.`);
    if (half > g.biteDepth - inches(1 / 8)) issues.push(`"${b.name}" is too thin for ${formatLength(screw.length)} dowels. Use shorter dowels.`);
    const thin = Math.min(...[0, 1, 2].filter((i) => i !== g.contact.axis).map((i) => g.contact.rect.max[i] - g.contact.rect.min[i]));
    if ((screw.diameter ?? 0) > thin / 2) issues.push("The dowels are more than half as thick as the wood they go in.");
  }
  return issues;
}

export interface ScrewPlacement {
  /** Head position (world ticks) and the unit direction into the part (world). */
  head: Vec3;
  dir: Vec3;
  length: Ticks;
  pocket: boolean;
  dowel: boolean;
  diameter: Ticks;
}

/** Where to draw the fasteners in the 3D view, spread along the contact face (world coordinates). */
export function screwPlacements(j: Joint, a: Part, b: Part): ScrewPlacement[] {
  if (!usesFastener(j.type) || j.count <= 0) return [];
  const g = jointGeometry(a, b);
  if (!g) return [];
  const { contact } = g;
  const ax = contact.axis;
  const others = [0, 1, 2].filter((i) => i !== ax) as Axis[];
  const spans = others.map((i) => contact.rect.max[i] - contact.rect.min[i]);
  const longAxis = spans[0] >= spans[1] ? others[0] : others[1];
  const shortAxis = longAxis === others[0] ? others[1] : others[0];
  const screw = getScrew(j.screwId);
  const ba = partBox(a);
  const dowel = j.type === "dowel";
  // Dowels are centered on the joint line; screws start at A's outer face.
  const headPlane = dowel ? contact.plane - (contact.side * screw.length) / 2 : contact.side === 1 ? ba.min[ax] : ba.max[ax];
  const dir: Vec3 = [0, 0, 0];
  dir[ax] = contact.side;
  const out: ScrewPlacement[] = [];
  const lo = contact.rect.min[longAxis];
  const span = contact.rect.max[longAxis] - lo;
  const mid = (contact.rect.min[shortAxis] + contact.rect.max[shortAxis]) / 2;
  const f = g.frame;
  const diameter = screw.diameter ?? inches((0.06 + 0.013 * screw.gauge));
  for (let i = 0; i < j.count; i++) {
    const head: Vec3 = [0, 0, 0];
    head[ax] = headPlane;
    head[longAxis] = lo + (span * (i + 0.5)) / j.count;
    head[shortAxis] = mid;
    out.push({ head: qrot(f, head), dir: qrot(f, dir), length: screw.length, pocket: j.type === "pocket-screw", dowel, diameter });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Joint cuts

/** Convert a box in a part's frame coordinates to its own coordinates. */
export function frameBoxToLocal(p: Part, box: Box): Box {
  const s = partSize(p);
  const d = localSize(p);
  const m = p.rot;
  const toLocal = (v: Vec3): Vec3 => {
    const c = [v[0] - p.pos[0] - s[0] / 2, v[1] - p.pos[1] - s[1] / 2, v[2] - p.pos[2] - s[2] / 2];
    // transpose of rot
    return [
      m[0] * c[0] + m[3] * c[1] + m[6] * c[2] + d[0] / 2,
      m[1] * c[0] + m[4] * c[1] + m[7] * c[2] + d[1] / 2,
      m[2] * c[0] + m[5] * c[1] + m[8] * c[2] + d[2] / 2,
    ];
  };
  const a = toLocal(box.min);
  const b = toLocal(box.max);
  return {
    min: [0, 1, 2].map((i) => Math.round(Math.min(a[i], b[i]))) as Vec3,
    max: [0, 1, 2].map((i) => Math.round(Math.max(a[i], b[i]))) as Vec3,
  };
}

/**
 * Describe a box removed from a part (its own coordinates) as the feature a
 * woodworker would name: dado, rabbet, groove, notch or mortise. Returns null
 * when the cut would split the part.
 */
export function boxAsFeature(b: Box, d: Dims, id: string): Feature | null {
  const [L, T, W] = d;
  const min = b.min.map((v, i) => Math.max(0, Math.min(d[i], v)));
  const max = b.max.map((v, i) => Math.max(0, Math.min(d[i], v)));
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  if (x1 - x0 <= 0 || y1 - y0 <= 0 || z1 - z0 <= 0) return null;
  const end1 = x0 <= 0, end2 = x1 >= L, face2 = y0 <= 0, face1 = y1 >= T, edge1 = z0 <= 0, edge2 = z1 >= W;
  const fullLen = end1 && end2, fullThick = face1 && face2, fullWidth = edge1 && edge2;
  if ((fullLen && fullThick) || (fullLen && fullWidth) || (fullThick && fullWidth)) return null;
  if (fullThick) {
    if (edge1 || edge2)
      return { id, type: "notch", side: edge1 ? "edge1" : "edge2", at: x0, length: x1 - x0, depth: edge1 ? z1 : W - z0, face: "face1", faceDepth: T };
    if (end1 || end2)
      return { id, type: "notch", side: end1 ? "end1" : "end2", at: z0, length: z1 - z0, depth: end1 ? x1 : L - x0, face: "face1", faceDepth: T };
    return { id, type: "mortise", face: "face1", u: x0, v: z0, du: x1 - x0, dv: z1 - z0, depth: T };
  }
  if (face1 || face2) {
    const face = face1 ? "face1" : "face2";
    const depth = face1 ? T - y0 : y1;
    if (fullWidth && !end1 && !end2) return { id, type: "dado", face, at: x0, width: x1 - x0, depth };
    if (fullWidth) return { id, type: "rabbet", face, side: end1 ? "end1" : "end2", width: x1 - x0, depth };
    if (fullLen && (edge1 || edge2)) return { id, type: "rabbet", face, side: edge1 ? "edge1" : "edge2", width: z1 - z0, depth };
    if (fullLen) return { id, type: "groove", face, at: z0, width: z1 - z0, depth };
    if (edge1 || edge2)
      return { id, type: "notch", side: edge1 ? "edge1" : "edge2", at: x0, length: x1 - x0, depth: edge1 ? z1 : W - z0, face, faceDepth: depth };
    if (end1 || end2)
      return { id, type: "notch", side: end1 ? "end1" : "end2", at: z0, length: z1 - z0, depth: end1 ? x1 : L - x0, face, faceDepth: depth };
    return { id, type: "mortise", face, u: x0, v: z0, du: x1 - x0, dv: z1 - z0, depth };
  }
  // Inside the thickness: a mortise in an edge or end.
  if (edge1 || edge2) {
    if (fullLen) return { id, type: "groove", face: edge1 ? "edge1" : "edge2", at: y0, width: y1 - y0, depth: edge1 ? z1 : W - z0 };
    return { id, type: "mortise", face: edge1 ? "edge1" : "edge2", u: x0, v: y0, du: x1 - x0, dv: y1 - y0, depth: edge1 ? z1 : W - z0 };
  }
  if (end1 || end2)
    return { id, type: "mortise", face: end1 ? "end1" : "end2", u: z0, v: y0, du: z1 - z0, dv: y1 - y0, depth: end1 ? x1 : L - x0 };
  return { id, type: "mortise", face: "face1", u: x0, v: z0, du: x1 - x0, dv: z1 - z0, depth: T - y0 };
}

/** The cut a housing joint makes in part B, where part A overlaps it. */
export function housingFeature(b: Part, overlap: Box, jointId: string): Feature | null {
  return boxAsFeature(frameBoxToLocal(b, overlap), localSize(b), `joint:${jointId}`);
}

/**
 * The axis two crossing parts are stacked along for a half-lap: each part
 * spans the whole overlap on it, and it's the shortest such axis.
 */
export function halfLapAxis(a: Part, b: Part, o: Box): Axis | null {
  const ba = partBox(a);
  const bb = partBox(b);
  let best: Axis | null = null;
  for (let ax = 0 as Axis; ax < 3; ax = (ax + 1) as Axis) {
    const both = ba.min[ax] === bb.min[ax] && ba.max[ax] === bb.max[ax];
    if (!both) continue;
    // The other two axes: each part must run past the overlap on at least one.
    if (best === null || o.max[ax] - o.min[ax] < o.max[best] - o.min[best]) best = ax;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Miters

/** Which frame axis a part-local axis lies along, and which way. */
function frameAxisOf(p: Part, local: Axis): { axis: Axis; sign: 1 | -1 } {
  const m = p.rot;
  for (let i = 0 as Axis; i < 3; i = (i + 1) as Axis) {
    const v = m[i * 3 + local];
    if (v) return { axis: i, sign: v > 0 ? 1 : -1 };
  }
  return { axis: 0, sign: 1 };
}

/**
 * The end cut that miters part P where it overlaps Q at a corner. The cut runs
 * from the outside corner of the overlap to the inside corner, so each part
 * keeps the triangle on its own side. Null when the parts don't meet as a corner.
 */
export function miterCut(p: Part, q: Part, o: Box, jointId: string): Feature | null {
  const bp = partBox(p);
  const bq = partBox(q);
  const ap = frameAxisOf(p, 0);
  const aq = frameAxisOf(q, 0);
  if (ap.axis === aq.axis) return null;
  const A = ap.axis;
  const B = aq.axis;
  // The overlap is at one end of each part, and spans each part's full size across.
  const atEnd = (bx: Box, ax: Axis) => (o.min[ax] === bx.min[ax] ? -1 : o.max[ax] === bx.max[ax] ? 1 : 0);
  const pEnd = atEnd(bp, A);
  const qEnd = atEnd(bq, B);
  if (!pEnd || !qEnd) return null;
  if (o.min[B] !== bp.min[B] || o.max[B] !== bp.max[B]) return null;
  if (o.min[A] !== bq.min[A] || o.max[A] !== bq.max[A]) return null;
  // Q's body leaves the overlap toward -qEnd along B; P's short side faces that way.
  const towardQ = -qEnd;
  // Which of P's local axes runs along B.
  const k = ([1, 2] as Axis[]).find((l) => frameAxisOf(p, l).axis === B);
  if (k === undefined) return null;
  const shortPositive = towardQ * frameAxisOf(p, k).sign > 0;
  const angle = (Math.atan((o.max[A] - o.min[A]) / (o.max[B] - o.min[B])) * 180) / Math.PI;
  const deg = Math.round(angle * 100) / 100;
  // The overlap is at P's frame max (pEnd = 1) or min along A; local x may run either way.
  const end = pEnd * ap.sign > 0 ? "end2" : "end1";
  const signed = shortPositive ? deg : -deg;
  return k === 2
    ? { id: `joint:${jointId}`, type: "end-cut", end, miter: signed, bevel: 0 }
    : { id: `joint:${jointId}`, type: "end-cut", end, miter: 0, bevel: signed };
}

// ---------------------------------------------------------------------------
// Mortise and tenon

export interface TenonGeometry {
  /** A's end that carries the tenon. */
  end: "end1" | "end2";
  /** Frame-axis box of the tenon (inside B), which is also the mortise. */
  box: Box;
  /** How deep B is behind the contact face (for checks). */
  bDepth: Ticks;
  spec: TenonSpec;
}

/** Sensible tenon sizes for A going into B. */
export function defaultTenon(a: Part, b: Part): TenonSpec | null {
  const g = jointGeometry(a, b);
  if (!g) return null;
  const [, T, W] = localSize(a);
  const r16 = (t: number) => Math.max(4, Math.round(t / 4) * 4);
  const thickness = Math.max(inches(1 / 4), r16(T / 3));
  const shoulder = W >= inches(2) ? inches(1 / 4) : r16(W / 8);
  const length = Math.min(inches(1.25), r16((g.biteDepth * 2) / 3));
  return { length, thickness, shoulder };
}

/** Where A's tenon goes. Null unless A's end touches a face of B (same angle). */
export function tenonGeometry(a: Part, b: Part, j: Joint): TenonGeometry | null {
  if (!sameFrame(a, b)) return null;
  const g = jointGeometry(a, b);
  if (!g) return null;
  const ax = frameAxisOf(a, 0);
  if (ax.axis !== g.contact.axis) return null;
  const spec = j.tenon ?? defaultTenon(a, b);
  if (!spec) return null;
  const ba = partBox(a);
  const bb = partBox(b);
  const A = ax.axis;
  // Does B sit past A's max end or its min end?
  const pastMax = bb.min[A] >= ba.max[A];
  const plane = pastMax ? ba.max[A] : ba.min[A];
  const th = frameAxisOf(a, 1).axis;
  const wd = frameAxisOf(a, 2).axis;
  const box: Box = { min: [0, 0, 0], max: [0, 0, 0] };
  box.min[A] = pastMax ? plane : plane - spec.length;
  box.max[A] = pastMax ? plane + spec.length : plane;
  const mid = Math.round((ba.min[th] + ba.max[th]) / 2);
  box.min[th] = mid - Math.round(spec.thickness / 2);
  box.max[th] = box.min[th] + spec.thickness;
  box.min[wd] = ba.min[wd] + spec.shoulder;
  box.max[wd] = ba.max[wd] - spec.shoulder;
  const end = (pastMax ? 1 : -1) * ax.sign > 0 ? "end2" : "end1";
  return { end, box, bDepth: pastMax ? bb.max[A] - plane : plane - bb.min[A], spec };
}

function tenonIssues(t: TenonGeometry, a: Part, b: Part): string[] {
  const out: string[] = [];
  const [, T, W] = localSize(a);
  if (t.spec.thickness >= T) out.push(`The tenon is as thick as "${a.name}".`);
  if (t.spec.shoulder * 2 >= W) out.push("The shoulders leave no tenon.");
  if (t.spec.length >= t.bDepth) out.push(`The tenon is longer than "${b.name}" is deep, so it would come out the far side.`);
  const bb = partBox(b);
  for (let i = 0; i < 3; i++)
    if (t.box.min[i] < bb.min[i] || t.box.max[i] > bb.max[i]) {
      out.push(`The mortise runs off the side of "${b.name}".`);
      break;
    }
  return out;
}

/** The mortise a mortise-and-tenon joint cuts into B. */
export function mortiseFeature(b: Part, t: TenonGeometry, jointId: string): Feature | null {
  return boxAsFeature(frameBoxToLocal(b, t.box), localSize(b), `joint:${jointId}`);
}

/**
 * Tenons make a part longer than it looks in the design (the tenon is hidden
 * inside the other part). This gives the part as it's cut: its length with
 * tenons, its own features shifted to match, and the cheek and shoulder cuts.
 */
export function cutSpec(part: Part, joints: Joint[], byId: Map<string, Part>): { dims: Dims; features: Feature[]; tenons: number } {
  const base = partFeatures(part, joints, byId);
  const [L, T, W] = localSize(part);
  let add1 = 0;
  let add2 = 0;
  const tenons: { end: "end1" | "end2"; spec: TenonSpec; jointId: string }[] = [];
  for (const j of joints) {
    if (j.type !== "mortise-tenon" || j.a !== part.id) continue;
    const b = byId.get(j.b);
    if (!b) continue;
    const t = tenonGeometry(part, b, j);
    if (!t) continue;
    tenons.push({ end: t.end, spec: t.spec, jointId: j.id });
    if (t.end === "end1") add1 = Math.max(add1, t.spec.length);
    else add2 = Math.max(add2, t.spec.length);
  }
  if (!tenons.length) return { dims: [L, T, W], features: base, tenons: 0 };
  const L2 = L + add1 + add2;
  const dims: Dims = [L2, T, W];
  const shifted = stretchFacets(add1 ? shiftAlong(base, add1) : base, add1, add2);
  const cuts: Feature[] = [];
  for (const t of tenons) {
    const x0 = t.end === "end1" ? 0 : L2 - t.spec.length;
    const x1 = x0 + t.spec.length;
    const c0 = Math.round((T - t.spec.thickness) / 2);
    const c1 = c0 + t.spec.thickness;
    const boxes: Box[] = [
      { min: [x0, 0, 0], max: [x1, c0, W] },
      { min: [x0, c1, 0], max: [x1, T, W] },
      { min: [x0, 0, 0], max: [x1, T, t.spec.shoulder] },
      { min: [x0, 0, W - t.spec.shoulder], max: [x1, T, W] },
    ];
    boxes.forEach((bx, i) => {
      const f = boxAsFeature(bx, dims, `tenon:${t.jointId}:${i}`);
      if (f) cuts.push(f);
    });
  }
  return { dims, features: [...shifted, ...cuts], tenons: tenons.length };
}

/**
 * Moved corners with tenons added: points the shaping moved stay where they
 * were on the body, while points still at an end go out to the tenon's end,
 * so the shaping doesn't cut the tenon off.
 */
function stretchFacets(fs: Feature[], add1: Ticks, add2: Ticks): Feature[] {
  if (!add1 && !add2) return fs;
  return fs.map((f) => {
    if (f.type !== "facets") return f;
    return {
      ...f,
      points: f.points.map((p) => {
        if (p.at[0] === 0) return p;
        const at: Vec3 = [p.at[0] + (p.far[0] ? add2 : add1), p.at[1], p.at[2]];
        return { ...p, at };
      }),
    };
  });
}

/** Move features along the length (for a tenon added at End 1). */
function shiftAlong(fs: Feature[], dx: Ticks): Feature[] {
  return fs.map((f) => {
    switch (f.type) {
      case "taper":
      case "arc":
        return f.type === "arc" && !f.side.startsWith("edge") ? f : { ...f, from: f.from + dx, to: f.to + dx };
      case "notch":
        return f.side.startsWith("edge") ? { ...f, at: f.at + dx } : f;
      case "dado":
        return { ...f, at: f.at + dx };
      case "mortise":
      case "hole":
      case "hole-row":
        return faceAlongLength(f.face) ? { ...f, u: f.u + dx } : f;
      case "profile":
        return faceAlongLength(f.face) ? { ...f, points: f.points.map((p) => ({ ...p, u: p.u + dx })) } : f;
      case "part-cut":
        return shiftPartCut(f, [dx, 0, 0]);
      default:
        return f;
    }
  });
}
const faceAlongLength = (face: string) => !face.startsWith("end");

/** The cuts a joint makes in a part (empty for joints that don't cut). */
export function jointCuts(part: Part, joints: Joint[], byId: Map<string, Part>): Feature[] {
  const out: Feature[] = [];
  for (const j of joints) {
    if (!cutsParts(j.type) || (j.a !== part.id && j.b !== part.id)) continue;
    const a = byId.get(j.a);
    const b = byId.get(j.b);
    if (!a || !b) continue;
    if (j.type === "mortise-tenon") {
      if (part.id !== j.b) continue;
      const t = tenonGeometry(a, b, j);
      const f = t && mortiseFeature(b, t, j.id);
      if (f) out.push(f);
      continue;
    }
    const o = overlapBox(a, b);
    if (!o) continue;
    if (j.type === "housing") {
      if (part.id !== j.b) continue;
      const f = housingFeature(b, o, j.id);
      if (f) out.push(f);
    } else if (j.type === "miter") {
      const f = part.id === j.a ? miterCut(a, b, o, j.id) : miterCut(b, a, o, j.id);
      if (f) out.push(f);
    } else {
      const ax = halfLapAxis(a, b, o);
      if (ax === null) continue;
      const mid = Math.round((o.min[ax] + o.max[ax]) / 2);
      // A keeps the upper half (cut from below), B keeps the lower half. Flip swaps them.
      const aLow = !j.flip;
      const half: Box = { min: [...o.min] as Vec3, max: [...o.max] as Vec3 };
      const cutLow = part.id === j.a ? aLow : !aLow;
      if (cutLow) half.max[ax] = mid;
      else half.min[ax] = mid;
      const f = boxAsFeature(frameBoxToLocal(part, half), localSize(part), `joint:${j.id}`);
      if (f) out.push(f);
    }
  }
  return out;
}

/** Everything cut into a part: its own features plus joint cuts. */
export function partFeatures(part: Part, joints: Joint[], byId: Map<string, Part>): Feature[] {
  const cuts = jointCuts(part, joints, byId);
  return cuts.length ? [...(part.features ?? []), ...cuts] : (part.features ?? []);
}
