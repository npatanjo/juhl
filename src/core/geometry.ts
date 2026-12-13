/**
 * Integer geometry for parts.
 *
 * A part is a box. In its own frame the length runs along X, the thickness
 * along Y and the width along Z (a board lying flat). Parts only rotate in 90°
 * steps, so orientation is one of the 24 signed permutation matrices and every
 * bounding box stays exact in 1/64" ticks.
 */
import type { Ticks } from "./units";

export type Vec3 = [number, number, number];
/** Row-major 3x3 orientation matrix with entries -1, 0 or 1. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
export type Axis = 0 | 1 | 2;

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
  return r;
}

export function apply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/** Quarter turn (counter-clockwise looking down the axis) about a world axis. */
export function quarterTurn(axis: Axis, turns = 1): Mat3 {
  const t = ((turns % 4) + 4) % 4;
  let m = IDENTITY;
  const one: Mat3 =
    axis === 0
      ? [1, 0, 0, 0, 0, -1, 0, 1, 0]
      : axis === 1
        ? [0, 0, 1, 0, 1, 0, -1, 0, 0]
        : [0, -1, 0, 1, 0, 0, 0, 0, 1];
  for (let i = 0; i < t; i++) m = mul(one, m);
  return m;
}

export function isOrientation(m: unknown): m is Mat3 {
  if (!Array.isArray(m) || m.length !== 9) return false;
  if (!m.every((x) => x === 0 || x === 1 || x === -1)) return false;
  // each row and column has exactly one non-zero entry
  for (let i = 0; i < 3; i++) {
    let r = 0,
      c = 0;
    for (let j = 0; j < 3; j++) {
      r += Math.abs(m[i * 3 + j]);
      c += Math.abs(m[j * 3 + i]);
    }
    if (r !== 1 || c !== 1) return false;
  }
  return true;
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** World-space size of a local box (length, thickness, width) after rotation. */
export function rotatedSize(m: Mat3, local: Vec3): Vec3 {
  const v = apply(m, local);
  return [Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])];
}

/** Which world axis a local axis points along, and in which direction. */
export function worldAxisOf(m: Mat3, localAxis: Axis): { axis: Axis; sign: 1 | -1 } {
  for (let i = 0; i < 3; i++) {
    const v = m[i * 3 + localAxis];
    if (v !== 0) return { axis: i as Axis, sign: v > 0 ? 1 : -1 };
  }
  throw new Error("invalid orientation");
}

export const size = (b: Box): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
export const center = (b: Box): Vec3 => [
  (b.min[0] + b.max[0]) / 2,
  (b.min[1] + b.max[1]) / 2,
  (b.min[2] + b.max[2]) / 2,
];

export function unionBoxes(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], b.min[i]);
      max[i] = Math.max(max[i], b.max[i]);
    }
  return { min, max };
}

/** Overlap length of two intervals (negative when apart). */
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** True when the boxes share interior volume (more than touching). */
export function intersects(a: Box, b: Box): boolean {
  for (let i = 0; i < 3; i++) if (overlap(a.min[i], a.max[i], b.min[i], b.max[i]) <= 0) return false;
  return true;
}

export interface Contact {
  /** Axis perpendicular to the shared face. */
  axis: Axis;
  /** +1 when b sits on the positive side of a along `axis`. */
  side: 1 | -1;
  /** Plane coordinate of the shared face. */
  plane: Ticks;
  /** Overlap rectangle on the face, as a box flattened along `axis`. */
  rect: Box;
  area: number;
}

/**
 * Find where two boxes touch face to face. Returns null if they don't touch
 * (or only share an edge). `tolerance` allows a hair of gap.
 */
export function findContact(a: Box, b: Box, tolerance: Ticks = 1): Contact | null {
  let best: Contact | null = null;
  for (let ax = 0 as Axis; ax < 3; ax = (ax + 1) as Axis) {
    const others = [0, 1, 2].filter((i) => i !== ax);
    const ovs = others.map((i) => overlap(a.min[i], a.max[i], b.min[i], b.max[i]));
    if (ovs.some((o) => o <= 0)) continue;
    let side: 1 | -1 | 0 = 0;
    let plane = 0;
    if (Math.abs(a.max[ax] - b.min[ax]) <= tolerance) {
      side = 1;
      plane = a.max[ax];
    } else if (Math.abs(b.max[ax] - a.min[ax]) <= tolerance) {
      side = -1;
      plane = a.min[ax];
    }
    if (!side) continue;
    const min: Vec3 = [0, 0, 0];
    const max: Vec3 = [0, 0, 0];
    for (const i of others) {
      min[i] = Math.max(a.min[i], b.min[i]);
      max[i] = Math.min(a.max[i], b.max[i]);
    }
    min[ax] = max[ax] = plane;
    const area = ovs[0] * ovs[1];
    if (!best || area > best.area) best = { axis: ax, side, plane, rect: { min, max }, area };
  }
  return best;
}

export interface FaceSnapResult {
  min: Vec3;
  /** Which axes snapped to another part's face, for on-screen hints. */
  snapped: [boolean, boolean, boolean];
}

/**
 * Pull a moving box onto nearby faces of other boxes (SketchUp-style
 * inference). For each axis, if one of the moving box's faces is within
 * `threshold` of another box's face, the box jumps so the faces line up.
 */
export function snapToFaces(min: Vec3, sz: Vec3, others: Box[], threshold: Ticks): FaceSnapResult {
  const out: Vec3 = [...min];
  const snapped: [boolean, boolean, boolean] = [false, false, false];
  for (let ax = 0; ax < 3; ax++) {
    let bestDelta = Infinity;
    for (const o of others) {
      for (const face of [o.min[ax], o.max[ax]]) {
        for (const mine of [min[ax], min[ax] + sz[ax]]) {
          const d = face - mine;
          if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(bestDelta)) bestDelta = d;
        }
      }
    }
    if (bestDelta !== Infinity) {
      out[ax] = min[ax] + bestDelta;
      snapped[ax] = true;
    }
  }
  return { min: out, snapped };
}
