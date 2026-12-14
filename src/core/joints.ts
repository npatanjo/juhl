/**
 * Screw joints (phase one): parts that touch, fastened with screws through one
 * into the other. These joints never cut into the parts.
 */
import { SCREWS, getScrew, type Screw } from "./hardware";
import { findContact, type Axis, type Contact, type Vec3 } from "./geometry";
import { partBox, type Joint, type JointType, type Part } from "./model";
import { formatLength, inches, type Ticks } from "./units";

export interface JointGeometry {
  contact: Contact;
  /** Thickness of part A along the screw direction. */
  throughDepth: Ticks;
  /** Depth of part B along the screw direction. */
  biteDepth: Ticks;
}

export function jointGeometry(a: Part, b: Part): JointGeometry | null {
  const ba = partBox(a);
  const bb = partBox(b);
  const contact = findContact(ba, bb);
  if (!contact) return null;
  const ax = contact.axis;
  return {
    contact,
    throughDepth: ba.max[ax] - ba.min[ax],
    biteDepth: bb.max[ax] - bb.min[ax],
  };
}

/** Longest screw that won't poke out the far side of B. */
const maxScrew = (g: JointGeometry) => g.throughDepth + g.biteDepth - inches(1 / 8);

/**
 * Pick a wood screw for a face-screwed joint: aim for about 1" of thread in
 * the second part (or 2/3 of it, if it's thin), without coming out the back.
 */
export function recommendScrew(g: JointGeometry, type: JointType): Screw {
  if (type === "pocket-screw") {
    // Pocket screws: 1-1/4" for 3/4" stock, 2-1/2" for 1-1/2" stock.
    return getScrew(g.throughDepth >= inches(1.25) ? "pocket-8-2.5" : "pocket-8-1.25");
  }
  const target = g.throughDepth + Math.min(inches(1), Math.round((g.biteDepth * 2) / 3));
  const limit = maxScrew(g);
  const candidates = SCREWS.filter((s) => s.kind === "wood" && s.length <= limit);
  const pool = candidates.length ? candidates : SCREWS.filter((s) => s.kind === "wood").slice(0, 1);
  return pool.reduce((best, s) => (Math.abs(s.length - target) < Math.abs(best.length - target) ? s : best));
}

/** A sensible screw count for the size of the contact face. */
export function recommendCount(g: JointGeometry): number {
  const r = g.contact.rect;
  const spans = [0, 1, 2].filter((i) => i !== g.contact.axis).map((i) => r.max[i] - r.min[i]);
  const long = Math.max(...spans);
  // about one screw per 6", at least 2
  return Math.max(2, Math.min(12, Math.round(long / inches(6)) + 1));
}

export function jointIssues(j: Joint, parts: Map<string, Part>): string[] {
  const a = parts.get(j.a);
  const b = parts.get(j.b);
  if (!a || !b) return ["This joint refers to a part that no longer exists."];
  const g = jointGeometry(a, b);
  if (!g) return [`"${a.name}" and "${b.name}" don't touch. Move them face to face.`];
  const issues: string[] = [];
  const screw = getScrew(j.screwId);
  if (j.type === "screw" && screw.kind !== "wood") issues.push("Use wood screws for a face-screwed joint.");
  if (j.type === "pocket-screw" && screw.kind !== "pocket") issues.push("Use pocket screws for a pocket screw joint.");
  if (j.type === "screw") {
    if (screw.length > maxScrew(g))
      issues.push(`${formatLength(screw.length)} screws will poke out of "${b.name}". Use ${formatLength(maxScrew(g))} or shorter.`);
    const bite = screw.length - g.throughDepth;
    if (bite < inches(1 / 2))
      issues.push(`Only ${formatLength(Math.max(0, bite))} of thread reaches "${b.name}". Use a longer screw.`);
  }
  return issues;
}

export interface ScrewPlacement {
  /** Head position (on A's outer face) and the unit direction into B. */
  head: Vec3;
  dir: Vec3;
  length: Ticks;
  pocket: boolean;
}

/** Where to draw the screws in the 3D view, spread along the contact face. */
export function screwPlacements(j: Joint, a: Part, b: Part): ScrewPlacement[] {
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
  const headPlane = contact.side === 1 ? ba.min[ax] : ba.max[ax];
  const dir: Vec3 = [0, 0, 0];
  dir[ax] = contact.side;
  const out: ScrewPlacement[] = [];
  const lo = contact.rect.min[longAxis];
  const span = contact.rect.max[longAxis] - lo;
  const mid = (contact.rect.min[shortAxis] + contact.rect.max[shortAxis]) / 2;
  for (let i = 0; i < j.count; i++) {
    const head: Vec3 = [0, 0, 0];
    head[ax] = headPlane;
    head[longAxis] = lo + (span * (i + 0.5)) / j.count;
    head[shortAxis] = mid;
    out.push({ head, dir, length: screw.length, pocket: j.type === "pocket-screw" });
  }
  return out;
}
