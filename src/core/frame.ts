/**
 * Free rotation.
 *
 * A part's exact orientation is a 90° matrix (see geometry.ts), which keeps
 * every size and contact exact. Any other angle lives in the part's *frame*: a
 * rotation about the world origin applied on top of everything else. Parts that
 * were turned together share the same frame, so inside that frame they still
 * line up exactly and can be screwed and joined like square parts.
 *
 * Quaternions are [x, y, z, w].
 */
import { isOrientation, type Mat3, type Vec3 } from "./geometry";

export type Quat = [number, number, number, number];

export const QUAT_IDENTITY: Quat = [0, 0, 0, 1];

const DEG = Math.PI / 180;

export function qmul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export const qconj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

export function qnormalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  // Keep w >= 0 so the same rotation always has the same numbers.
  const s = q[3] < 0 ? -1 / n : 1 / n;
  return [q[0] * s, q[1] * s, q[2] * s, q[3] * s];
}

/** Rotate a vector by a quaternion. */
export function qrot(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

export function qFromAxisAngle(axis: Vec3, degrees: number): Quat {
  const n = Math.hypot(...axis) || 1;
  const h = (degrees * DEG) / 2;
  const s = Math.sin(h) / n;
  return qnormalize([axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)]);
}

/** Row-major rotation matrix (floats). */
export function qToMatrix(q: Quat): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

export function qFromMatrix(m: number[]): Quat {
  const [m11, m12, m13, m21, m22, m23, m31, m32, m33] = m;
  const tr = m11 + m22 + m33;
  let q: Quat;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }
  return qnormalize(q);
}

/** True when two quaternions are the same rotation (within `eps`). */
export function qSame(a: Quat, b: Quat, eps = 1e-7): boolean {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return d > 1 - eps;
}

export const isIdentity = (q: Quat | undefined): boolean => !q || qSame(q, QUAT_IDENTITY);

/**
 * The angles shown to people, in degrees:
 *   turn = around the vertical (Y) axis,
 *   tilt = forward or back (around X),
 *   lean = sideways (around Z).
 * Applied lean first, then tilt, then turn.
 */
export interface Angles {
  turn: number;
  tilt: number;
  lean: number;
}

export function qFromAngles(a: Angles): Quat {
  const qy = qFromAxisAngle([0, 1, 0], a.turn);
  const qx = qFromAxisAngle([1, 0, 0], a.tilt);
  const qz = qFromAxisAngle([0, 0, 1], a.lean);
  return qnormalize(qmul(qy, qmul(qx, qz)));
}

const round = (n: number, step = 0.01) => {
  const r = Math.round(n / step) * step;
  return Math.abs(r) < 1e-9 ? 0 : Number(r.toFixed(4));
};

export function qToAngles(q: Quat): Angles {
  const m = qToMatrix(q);
  const [m11, , m13, m21, m22, m23, m31, , m33] = m;
  const tilt = Math.asin(Math.max(-1, Math.min(1, -m23)));
  let turn: number, lean: number;
  if (Math.abs(m23) < 0.9999999) {
    turn = Math.atan2(m13, m33);
    lean = Math.atan2(m21, m22);
  } else {
    turn = Math.atan2(-m31, m11);
    lean = 0;
  }
  return { turn: round(turn / DEG), tilt: round(tilt / DEG), lean: round(lean / DEG) };
}

/**
 * If a rotation is a whole number of quarter turns, the exact 90° matrix for
 * it; otherwise null.
 */
export function quarterTurnOf(q: Quat, eps = 1e-6): Mat3 | null {
  const m = qToMatrix(q);
  const r = m.map((x) => Math.round(x));
  if (m.some((x, i) => Math.abs(x - r[i]) > eps)) return null;
  const mat = r.map((x) => (x === 0 ? 0 : x)) as Mat3; // no -0
  return isOrientation(mat) ? mat : null;
}

export function mat3ToQuat(m: Mat3): Quat {
  return qFromMatrix(m as unknown as number[]);
}

/** Snap an angle to the nearest multiple of `step` degrees. */
export const snapAngle = (deg: number, step: number) => (step > 0 ? Math.round(deg / step) * step : deg);
