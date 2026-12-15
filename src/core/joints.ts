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
import { applyMatrix, frameMatrix, invertRigid, shareInside, solidContact } from "./contact";
import { qconj, qrot, qSame, type Quat } from "./frame";
import { findContact, intersects, type Axis, type Box, type Contact, type Vec3 } from "./geometry";
import { shiftPartCut, type Dims, type Feature, type PartCut } from "./features";
import { findMaterial } from "./materials";
import { isMade, localSize, partBox, partFrame, partSize, type Joint, type JointType, type Part, type TenonSpec } from "./model";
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

/** A part whose box isn't its shape where it meets things: turned, oval and other made parts, and ends cut to fit or shaped. */
export const shapedPart = (p: Part) => isMade(p) || !!p.features?.some((f) => f.type === "part-cut" || f.type === "facets");

/** Work out contact from the parts' real shapes (contact.ts) rather than their boxes. */
const bySolid = (a: Part, b: Part) => !sameFrame(a, b) || shapedPart(a) || shapedPart(b);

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
 * use exact box math; parts at different angles are checked from their real
 * shapes (contact.ts), so a raked rail meets an upright leg where its cut end
 * lies against it.
 */
export function partContact(a: Part, b: Part): Contact | null {
  const s = bySolid(a, b) ? solidContact(a, b) : undefined;
  if (s !== undefined) return s?.contact ?? null;
  return sameFrame(a, b) ? findContact(partBox(a), partBox(b)) : boxCornerContact(a, b);
}

/** Parts at different angles before the CSG engine loads: B must have a face square to one of A's. */
function boxCornerContact(a: Part, b: Part): Contact | null {
  const ba = partBox(a);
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

export function jointGeometry(a: Part, b: Part, only?: Axis): JointGeometry | null {
  if (bySolid(a, b)) {
    const s = solidContact(a, b, only);
    if (s !== undefined) return s && { contact: s.contact, throughDepth: flange(a, s.through), biteDepth: flange(b, s.bite), frame: partFrame(a) };
  }
  const contact = partContact(a, b);
  if (!contact) return null;
  const ax = contact.axis;
  return {
    contact,
    throughDepth: flange(a, partSize(a)[ax]),
    biteDepth: flange(b, Math.round(extentInFrameOf(a, b, ax))),
    frame: partFrame(a),
  };
}

/** Bought hardware (a base, a bracket) fastens through its mounting plate, not its whole size. */
const FLANGE = inches(1 / 4);
const flange = (p: Part, depth: Ticks) => (isMade(p) && p.form.kind === "hardware" ? Math.min(depth, FLANGE) : depth);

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
/** Bent tube, spun metal and bought metal parts. */
export const isMetal = (p: Part) => isMade(p) && findMaterial(p.materialId)?.kind === "metal";

/** Joints whose parts must overlap (the rest must touch). */
export const needsOverlap = (t: JointType) => t === "housing" || t === "half-lap" || t === "miter";
/** Is the joint's geometry there: overlapping or touching as the type needs? */
export const jointPresent = (j: Joint, a: Part, b: Part) => (needsOverlap(j.type) ? !!overlapBox(a, b) : !!fastenGeometry(a, b));

/**
 * The contact a fastened joint works from, and which part the fasteners go
 * through first. Usually A; at an angle the contact can show only from B's
 * side (on a face of B's box), and then B goes first.
 */
export function fastenGeometry(a: Part, b: Part): { g: JointGeometry; first: Part; second: Part } | null {
  const g = jointGeometry(a, b);
  if (g) return { g, first: a, second: b };
  const f = bySolid(a, b) ? jointGeometry(b, a) : null;
  return f ? { g: f, first: b, second: a } : null;
}

/**
 * Pick a fastener. Wood screws: about 1" of thread in the second part (or
 * 2/3 of it, if it's thin), without coming out the back. Dowels: about a third
 * of the thinner part's thickness.
 */
export function recommendScrew(g: JointGeometry, type: JointType): Screw {
  if (type === "hinge") return getScrew("hinge-cup-overlay");
  if (type === "pocket-screw") {
    // Pocket screws: 1-1/4" for 3/4" stock, 2-1/2" for 1-1/2" stock.
    return getScrew(g.throughDepth >= inches(1.25) ? "pocket-8-2.5" : "pocket-8-1.25");
  }
  if (type === "dowel") {
    const thin = Math.min(...[0, 1, 2].filter((i) => i !== g.contact.axis).map((i) => g.contact.rect.max[i] - g.contact.rect.min[i]));
    const all = SCREWS.filter((s) => s.kind === "dowel");
    // Half of it goes in each part: it has to fit both (see jointIssues), and be well under half as thick as the wood.
    const room = Math.min(g.throughDepth, g.biteDepth) - inches(1 / 8);
    const fits = all.filter((s) => s.length / 2 + inches(1 / 16) <= room && s.diameter! <= thin / 2);
    const dowels = fits.length ? fits : all;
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
  // Doors: two hinges up to 36", three to 60", four above that.
  if (type === "hinge") return long <= inches(36) ? 2 : long <= inches(60) ? 3 : 4;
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
  if (!isMade(a) && lenAxis(a) === ax) ends++;
  if (!isMade(b) && sameFrame(a, b) && lenAxis(b) === ax) ends++;
  return ends;
}

export function jointIssues(j: Joint, parts: Map<string, Part>): string[] {
  let a = parts.get(j.a);
  let b = parts.get(j.b);
  if (!a || !b) return ["This joint refers to a part that no longer exists."];
  if (j.type === "mortise-tenon") {
    if (isMade(a)) return [`"${a.name}" is ${a.form.kind === "turned" ? "turned" : "made"}, so it can't take a cut tenon. Swap the parts, or use dowels.`];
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
  const fg = fastenGeometry(a, b);
  if (!fg) return [`"${a.name}" and "${b.name}" don't touch. Move them face to face.`];
  const { g } = fg;
  // Names in the order the fasteners go in.
  [a, b] = [fg.first, fg.second];
  const issues: string[] = [];
  if (j.type === "glue") {
    if (g.contact.area < inches(1) * inches(1)) issues.push("The glue surface is very small. Add screws or dowels.");
    if (endGrainShare(a, b, g) > 0) issues.push("End grain doesn't glue well. Add screws or dowels.");
    return issues;
  }
  if (j.type === "weld") {
    if (!isMetal(a) || !isMetal(b)) issues.push("Only metal parts can be welded. Use screws or bolts to fix metal to wood.");
    return issues;
  }
  const screw = getScrew(j.screwId);
  if (j.type === "hinge") {
    if (screw.kind !== "hinge") issues.push("Pick a hinge for a hinged joint.");
    if (isMade(a) || isMade(b)) issues.push("Hinges go between boards or plywood.");
    return issues;
  }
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
export function screwPlacements(j: Joint, a0: Part, b0: Part): ScrewPlacement[] {
  if (!usesFastener(j.type) || j.count <= 0) return [];
  const fg = fastenGeometry(a0, b0);
  if (!fg) return [];
  const { g, first: a } = fg;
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
  /** Frame-axis box of the tenon (inside B), in A's frame, which is also the mortise. */
  box: Box;
  /** How deep B is behind the contact face (for checks). */
  bDepth: Ticks;
  spec: TenonSpec;
  /** The axis of A's frame the tenon points along, and which way. */
  axis: Axis;
  side: 1 | -1;
  /** Parts at different angles: from A's frame to B's own coordinates (column-major 4x4, inches). */
  toB?: number[];
  /** How far an angled shoulder runs back into A from its box end (ticks): the tenon's root reaches back this far. */
  root: Ticks;
}

/** A mortise for a tenon coming in at an angle is cut this much deeper than the tenon is long (ticks). */
const MORTISE_CLEARANCE = 4;

/** Sensible tenon sizes for A going into B. */
export function defaultTenon(a: Part, b: Part): TenonSpec | null {
  const g = jointGeometry(a, b, frameAxisOf(a, 0).axis);
  if (!g) return null;
  const [, T, W] = localSize(a);
  const r16 = (t: number) => Math.max(4, Math.round(t / 4) * 4);
  const thickness = Math.max(inches(1 / 4), r16(T / 3));
  const shoulder = W >= inches(2) ? inches(1 / 4) : r16(W / 8);
  // Two thirds of the way into B, measured from A's end (an angled or coped shoulder starts a little inside it).
  const ba = partBox(a);
  const ax = g.contact.axis;
  const end = g.contact.side > 0 ? ba.max[ax] : ba.min[ax];
  const deep = g.biteDepth + (g.contact.side > 0 ? g.contact.plane - end : end - g.contact.plane);
  const spec: TenonSpec = { length: Math.min(inches(1.25), r16((Math.max(0, deep) * 2) / 3)), thickness, shoulder };
  if (!bySolid(a, b)) return spec;
  // At an angle, or into a turned or oval part, a full-size tenon can poke out of B's
  // side (a raked leg leans away from a long tenon): narrow it, then shorten it, until it fits.
  const probe: Joint = { id: "", type: "mortise-tenon", a: a.id, b: b.id, screwId: "", count: 0, modifiesParts: true };
  for (let i = 0; i < 12; i++) {
    const t = tenonGeometry(a, b, { ...probe, tenon: spec });
    const share = t ? shareInside(a, b, t.box) : undefined;
    if (!t || share === undefined || share >= 0.98) break;
    if (W - 2 * spec.shoulder > inches(1.5)) spec.shoulder += inches(1 / 8);
    else if (spec.length > inches(1 / 2)) spec.length = Math.max(inches(1 / 2), spec.length - inches(1 / 16));
    else break;
  }
  return spec;
}

/**
 * Where A's tenon goes. Null unless an end of A (a board) touches B. At
 * different angles the tenon runs straight on from A's end, along A, and
 * the mortise in B is cut at whatever angle that makes.
 */
export function tenonGeometry(a: Part, b: Part, j: Joint): TenonGeometry | null {
  if (isMade(a)) return null;
  // Where B meets A's end (a coped end can also show B beside A's faces).
  const ax = frameAxisOf(a, 0);
  const g = jointGeometry(a, b, ax.axis);
  if (!g) return null;
  if (ax.axis !== g.contact.axis) return null;
  const spec = j.tenon ?? defaultTenon(a, b);
  if (!spec) return null;
  const ba = partBox(a);
  const A = ax.axis;
  // Does B sit past A's max end or its min end?
  const pastMax = g.contact.side === 1;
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
  // B's depth from A's box end (the joint line can sit a little inside it, along an angled shoulder).
  const bDepth = g.biteDepth + (pastMax ? g.contact.plane - plane : plane - g.contact.plane);
  const t: TenonGeometry = { end, box, bDepth, spec, axis: A, side: pastMax ? 1 : -1, root: 0 };
  if (!sameFrame(a, b)) t.toB = invertRigid(frameMatrix(a, b));
  // An end cut to an angle or to a curve meets B inside A's box: the joint line sits midway
  // along the shoulder, so the shoulder runs back twice that far, and the tenon's root with it.
  if (g.contact.plane !== plane) t.root = Math.min(Math.round(localSize(a)[0] / 4), 2 * Math.abs(g.contact.plane - plane) + 2);
  return t;
}

function tenonIssues(t: TenonGeometry, a: Part, b: Part): string[] {
  const out: string[] = [];
  const [, T, W] = localSize(a);
  if (t.spec.thickness >= T) out.push(`The tenon is as thick as "${a.name}".`);
  if (t.spec.shoulder * 2 >= W) out.push("The shoulders leave no tenon.");
  if (t.spec.length >= t.bDepth) out.push(`The tenon is longer than "${b.name}" is deep, so it would come out the far side.`);
  let off = false;
  if (t.toB) {
    // At an angle: the tenon must sit in B's wood (a little slack for round parts).
    const share = shareInside(a, b, t.box);
    off = share !== undefined && share < 0.97;
  } else {
    const bb = partBox(b);
    for (let i = 0; i < 3; i++) if (t.box.min[i] < bb.min[i] || t.box.max[i] > bb.max[i]) off = true;
  }
  if (off) out.push(`The mortise runs off the side of "${b.name}".`);
  return out;
}

/**
 * The mortise a mortise-and-tenon joint cuts into B: a plain mortise when
 * the parts are square to each other, or a mortise at an angle (a box cut
 * along A's tenon, a little deeper than the tenon is long).
 */
export function mortiseFeature(b: Part, t: TenonGeometry, jointId: string, a?: Part): Feature | null {
  if (!t.toB) {
    // Square to each other: a plain mortise (reaching back along the tenon's root, if the shoulder is shaped).
    const box: Box = { min: [...t.box.min] as Vec3, max: [...t.box.max] as Vec3 };
    if (t.side > 0) box.min[t.axis] -= t.root;
    else box.max[t.axis] += t.root;
    return boxAsFeature(frameBoxToLocal(b, box), localSize(b), `joint:${jointId}`);
  }
  const box: Box = { min: [...t.box.min] as Vec3, max: [...t.box.max] as Vec3 };
  // A little deeper than the tenon, and back along the tenon's root where the shoulder is angled.
  if (t.side > 0) {
    box.max[t.axis] += MORTISE_CLEARANCE;
    box.min[t.axis] -= t.root;
  } else {
    box.min[t.axis] -= MORTISE_CLEARANCE;
    box.max[t.axis] += t.root;
  }
  const size = [0, 1, 2].map((i) => box.max[i] - box.min[i]) as Vec3;
  const IN = 1 / 64;
  const at = applyMatrix(t.toB, [box.min[0] * IN, box.min[1] * IN, box.min[2] * IN]);
  const matrix = [...t.toB.slice(0, 12), at[0], at[1], at[2], 1];
  // How far the tenon leans from square to the face it goes into.
  const dir: Vec3 = [0, 0, 0];
  dir[t.axis] = t.side;
  const inB = [0, 1, 2].map((i) => t.toB![i] * dir[0] + t.toB![4 + i] * dir[1] + t.toB![8 + i] * dir[2]);
  const straight = Math.max(...inB.map(Math.abs));
  const angle = Math.round((Math.acos(Math.min(1, straight)) * 180) / Math.PI * 2) / 2;
  const [, , W] = a ? localSize(a) : [0, 0, 0];
  const f: PartCut = {
    id: `joint:${jointId}`,
    type: "part-cut",
    mode: "notch",
    to: a?.id ?? "",
    toName: a?.name ?? "the other part",
    box: size,
    matrix,
    tenon: { depth: t.spec.length + MORTISE_CLEARANCE, thickness: t.spec.thickness, width: Math.max(0, W - 2 * t.spec.shoulder), angle },
  };
  return f;
}

/**
 * Tenons make a part longer than it looks in the design (the tenon is hidden
 * inside the other part). This gives the part as it's cut: its length with
 * tenons, its own features shifted to match, and the cheek and shoulder cuts.
 */
/** A tenon on one end of a board, as the cut list describes it. */
export interface TenonCut {
  jointId: string;
  end: "end1" | "end2";
  spec: TenonSpec;
  /** The part it goes into. */
  into: string;
  /** Its shoulder is cut at an angle to meet a part that isn't square to it. */
  angled: boolean;
}

/** Cheek and shoulder cuts of a tenon have ids starting with this, then the joint id. */
export const TENON_CUT = "tenon:";

export function cutSpec(part: Part, joints: Joint[], byId: Map<string, Part>): { dims: Dims; features: Feature[]; tenons: TenonCut[] } {
  const base = partFeatures(part, joints, byId);
  const [L, T, W] = localSize(part);
  let add1 = 0;
  let add2 = 0;
  const tenons: { end: "end1" | "end2"; spec: TenonSpec; jointId: string; root: Ticks; into: string }[] = [];
  for (const j of joints) {
    if (j.type !== "mortise-tenon" || j.a !== part.id) continue;
    const b = byId.get(j.b);
    if (!b) continue;
    const t = tenonGeometry(part, b, j);
    if (!t) continue;
    tenons.push({ end: t.end, spec: t.spec, jointId: j.id, root: t.root, into: b.name });
    if (t.end === "end1") add1 = Math.max(add1, t.spec.length);
    else add2 = Math.max(add2, t.spec.length);
  }
  if (!tenons.length) return { dims: [L, T, W], features: base, tenons: [] };
  const L2 = L + add1 + add2;
  const dims: Dims = [L2, T, W];
  // An angled shoulder (cut to meet a part at an angle) stops at the tenon: its root runs back into the body.
  const spare: Box[] = [];
  for (const t of tenons) {
    if (!t.root) continue;
    const c0 = Math.round((T - t.spec.thickness) / 2);
    const x0 = t.end === "end1" ? add1 : add1 + L - t.root;
    spare.push({ min: [x0, c0, t.spec.shoulder], max: [x0 + t.root, c0 + t.spec.thickness, W - t.spec.shoulder] });
  }
  const shifted = keepOnBody(add1 ? shiftAlong(base, add1) : base, add1, add1 + L, spare);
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
      const f = boxAsFeature(bx, dims, `${TENON_CUT}${t.jointId}:${i}`);
      if (f) cuts.push(f);
    });
  }
  return {
    dims,
    features: [...shifted, ...cuts],
    tenons: tenons.map((t) => ({ jointId: t.jointId, end: t.end, spec: t.spec, into: t.into, angled: t.root > 0 })),
  };
}

/**
 * With tenons added, cuts that shape a whole end (moved corners, trims to
 * meet another part) stay on the body between `from` and `to`, so they shape
 * the shoulder and leave the tenon alone.
 */
function keepOnBody(fs: Feature[], from: Ticks, to: Ticks, spare: Box[]): Feature[] {
  const keep = spare.length ? { spare } : {};
  return fs.map((f) => {
    if (f.type === "facets") return { ...f, span: [from, to], ...keep };
    if (f.type === "part-cut") return { ...f, span: [from, to], ...keep };
    return f;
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
      const f = t && mortiseFeature(b, t, j.id, a);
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
