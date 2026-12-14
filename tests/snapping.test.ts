/**
 * Snapping against angled cuts: a part dragged toward another part that has
 * been mitered, beveled, tapered or turned to an angle must stop where it
 * first touches the real cut face, not the part's square box.
 *
 * Each test finds the true first touch independently, by stepping the moving
 * part in with the CSG engine until the solids overlap, and checks the snap
 * lands there.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Manifold } from "manifold-3d";
import type { Feature } from "../src/core/features";
import { qFromAxisAngle } from "../src/core/frame";
import type { Vec3 } from "../src/core/geometry";
import { makePart, partFrame, type Part } from "../src/core/model";
import { initShapes } from "../src/core/shape";
import {
  movingEnd,
  overlapVolume,
  partShape,
  roundSnap,
  snapCandidates,
  SnapSession,
  TOUCH_VOLUME,
  worldSolid,
} from "../src/core/snapping";
import { inches } from "../src/core/units";
import { mateParts, translateParts } from "../src/store";

beforeAll(async () => {
  await initShapes();
});

const live: { dispose(): void }[] = [];
const solids: Manifold[] = [];
afterEach(() => {
  for (const s of live.splice(0)) s.dispose();
  for (const s of solids.splice(0)) s.delete();
});

const feats = (p: Part): Feature[] => p.features ?? [];
const solid = (p: Part) => {
  const s = worldSolid(p, feats(p))!;
  solids.push(s);
  return s;
};

/** Overlap of two parts with `a` shifted by `off` (inches). */
const overlap = (a: Part, b: Part, off: Vec3 = [0, 0, 0]) => overlapVolume(solid(a), solid(b), off);

/** The true first touch moving `a` along `dir`: bisection on the overlap volume. */
function firstTouch(a: Part, b: Part, dir: Vec3, hi: number): number {
  const sa = solid(a);
  const sb = solid(b);
  const at = (s: number) => overlapVolume(sa, sb, [dir[0] * s, dir[1] * s, dir[2] * s]);
  let lo = 0;
  expect(at(lo)).toBeLessThanOrEqual(1e-12);
  expect(at(hi)).toBeGreaterThan(1e-6);
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) > 1e-12) hi = mid;
    else lo = mid;
  }
  return lo;
}

function session(a: Part, b: Part) {
  const s = new SnapSession([{ part: a, features: feats(a) }], [{ part: b, features: feats(b) }]);
  live.push(s);
  return s;
}

/**
 * Drag `a` toward `b` along `dir`, letting go a little short and a little past
 * the touch: both must snap onto it, and the parts must touch without
 * overlapping.
 */
function expectSnapsToTouch(a: Part, b: Part, dir: Vec3, hi: number) {
  const truth = firstTouch(a, b, dir, hi);
  const ses = session(a, b);
  for (const miss of [-0.2, 0.15]) {
    const hit = ses.along(dir, [0, 0, 0], truth + miss, inches(3 / 8) / 64);
    expect(hit, `snap near ${truth + miss}`).not.toBeNull();
    // Within a thousandth of an inch.
    expect(Math.abs(hit!.s - truth)).toBeLessThan(1e-3);
  }
  const off = (s: number): Vec3 => [dir[0] * s, dir[1] * s, dir[2] * s];
  expect(overlap(a, b, off(truth))).toBeLessThanOrEqual(TOUCH_VOLUME);
  // A hair further and they overlap: it really is touching.
  expect(overlap(a, b, off(truth + 1 / 16))).toBeGreaterThan(0);
  return truth;
}

const board = (stock: string, opts: Partial<Part>) => makePart(stock, opts);
const endCut = (end: "end1" | "end2", miter: number, bevel: number): Feature => ({ id: `ec-${end}`, type: "end-cut", end, miter, bevel });

describe("snapping to angled cuts", () => {
  it("stops at a 45° miter, not the board's square end", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 45, 0)] });
    // A narrower board off the mitered end, over the middle of the width.
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(14), 0, inches(1)] });
    const s = expectSnapsToTouch(b, a, [-1, 0, 0], 6);
    // Its square end meets the miter where the cut is longest across its width: 14 - (12 - 1).
    expect(s).toBeCloseTo(3, 3);
    // The old box snap would have stopped at x = 12, a full inch short of the miter face.
    expect(Math.abs(s - 2)).toBeGreaterThan(0.5);
  });

  it("finds the touch when the boards cross edge to edge (thicker board)", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 45, 0)] });
    const b = board("board-2x4", { length: inches(6), width: inches(2), pos: [inches(14), -inches(3 / 8), inches(1)] });
    const s = expectSnapsToTouch(b, a, [-1, 0, 0], 6);
    expect(s).toBeCloseTo(3, 3);
  });

  it("stops at a bevel through the thickness", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 0, 30)] });
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(14), inches(3 / 8), inches(1 / 2)] });
    const s = expectSnapsToTouch(b, a, [-1, 0, 0], 6);
    expect(s).toBeCloseTo(2 + (3 / 8) * Math.tan((30 * Math.PI) / 180), 3);
  });

  it("stops at a compound miter and bevel, from either side", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 30, 20)] });
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(14), inches(1 / 4), inches(1)] });
    expectSnapsToTouch(b, a, [-1, 0, 0], 6);
    // Coming down onto the cut end from above.
    const c = board("board-1x2", { length: inches(3), pos: [inches(10), inches(4), inches(1)] });
    expectSnapsToTouch(c, a, [0, -1, 0], 4.4);
  });

  it("stops at a taper on a leg", () => {
    // A 2x2 leg, tapered on Edge 2 from 10" to the end, 1/2" deep at the end.
    const leg = board("board-2x2", {
      length: inches(28),
      features: [{ id: "t", type: "taper", side: "edge2", from: inches(10), to: inches(28), depthFrom: 0, depthTo: inches(1 / 2) }],
    });
    const rail = board("board-1x2", { length: inches(4), pos: [inches(20), inches(1 / 4), inches(4)] });
    const s = expectSnapsToTouch(rail, leg, [0, 0, -1], 4);
    // The rail's near corner meets the taper surface at x = 20.
    const zAt20 = 1.5 - 0.5 * (10 / 18);
    expect(s).toBeCloseTo(4 - zAt20, 3);
    // Lining up with the leg's square part (z = 1.5) would leave a gap at the taper; the touch wins.
    expect(session(rail, leg).along([0, 0, -1], [0, 0, 0], 2.55, 0.375)!.kind).toBe("corner");
  });

  it("meets a part turned to an angle", () => {
    const a = board("board-1x4", { length: inches(12), frame: qFromAxisAngle([0, 1, 0], 30), pos: [0, 0, 0] });
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(16), inches(1 / 8), -inches(4)] });
    expectSnapsToTouch(b, a, [-1, 0, 0], 12);
  });

  it("meets a mitered part that is itself turned to an angle", () => {
    const a = board("board-1x4", {
      length: inches(12),
      frame: qFromAxisAngle([0, 0, 1], 15),
      features: [endCut("end2", 30, 10)],
    });
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(16), inches(2), inches(1)] });
    expectSnapsToTouch(b, a, [-1, 0, 0], 8);
  });

  it("lays two matching miters face to face (a frame corner)", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 45, 0)] });
    // The matching piece: mitered the other way at End 1, so the cut faces are parallel.
    const b = board("board-1x4", { length: inches(12), pos: [inches(13), 0, 0], features: [endCut("end1", -45, 0)] });
    const s = expectSnapsToTouch(b, a, [-1, 0, 0], 6);
    expect(s).toBeCloseTo(1 + 3.5, 3);
    // It snaps as faces meeting, the strongest kind of snap.
    const hit = session(b, a).along([-1, 0, 0], [0, 0, 0], s + 0.1, 0.375);
    expect(hit!.kind).toBe("face");
  });

  it("rounds a touch back to whole ticks without overlapping", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 0, 30)] });
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(14), inches(3 / 8), inches(1 / 2)] });
    const hit = session(b, a).along([-1, 0, 0], [0, 0, 0], 2.3, 0.375)!;
    const ticks = roundSnap(hit.s * 64, hit.kind);
    const moved = translateParts([b], [-ticks, 0, 0])[0];
    expect(overlap(moved, a)).toBeLessThanOrEqual(TOUCH_VOLUME);
    // Within a tick of touching.
    expect(overlap(moved, a, [-1 / 64, 0, 0])).toBeGreaterThan(0);
  });

  it("doesn't snap to a touch that would leave the parts overlapping", () => {
    // The moving board's far corner would reach the miter, but its near end is already past it.
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 45, 0)] });
    const b = board("board-1x4", { length: inches(6), width: inches(2), pos: [inches(14), 0, inches(1)] });
    const ses = session(b, a);
    // At s = 5 the board's far corner meets the miter, but its end is deep inside the other board.
    const raw = snapCandidates(ses.moving, ses.targets, [-1, 0, 0], [0, 0, 0], 4.9, 0.375);
    expect(raw.some((c) => c.kind === "corner" && Math.abs(c.s - 5) < 1e-6)).toBe(true);
    const hit = ses.along([-1, 0, 0], [0, 0, 0], 4.9, 0.375);
    if (hit) expect(["flush", "inline"]).toContain(hit.kind);
  });

  it("still lines square parts up flush, like before", () => {
    const a = board("board-1x4", { length: inches(12) });
    const b = board("board-1x4", { length: inches(12), pos: [0, inches(1 / 8), inches(6)] });
    // Dragging b down by a hair less than 1/8": its bottom lines up with a's bottom.
    const hit = session(b, a).along([0, -1, 0], [0, 0, 0], 0.1, 0.375)!;
    expect(hit.kind).toBe("flush");
    expect(hit.s).toBeCloseTo(1 / 8, 9);
  });

  it("is quick enough to run on every mouse move", () => {
    const targets: Part[] = [];
    for (let i = 0; i < 30; i++)
      targets.push(
        board("board-1x6", {
          length: inches(24),
          pos: [inches((i % 6) * 8), 0, inches(Math.floor(i / 6) * 8)],
          features: [
            endCut("end2", 30, 15),
            { id: "h", type: "hole-row", face: "face2", u: inches(2), v: inches(2), along: "u", count: 5, spacing: inches(2), diameter: inches(1 / 4), depth: inches(1 / 2), through: false },
          ],
        }),
      );
    const moving = board("board-1x4", { length: inches(10), features: [endCut("end1", 45, 0)], pos: [inches(10), inches(3), inches(10)] });
    const t0 = performance.now();
    const ses = new SnapSession([{ part: moving, features: feats(moving) }], targets.map((p) => ({ part: p, features: feats(p) })));
    live.push(ses);
    const built = performance.now() - t0;
    const t1 = performance.now();
    for (let k = 0; k < 20; k++) ses.along([0, -1, 0], [0, 0, 0], 2 + k * 0.05, 0.375);
    const per = (performance.now() - t1) / 20;
    expect(built).toBeLessThan(1500);
    expect(per).toBeLessThan(40);
  });

  it("describes cut faces as flat faces", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 30, 20)] });
    const shape = partShape(a, feats(a));
    // Six faces, one of them the compound cut (not square to any axis).
    expect(shape.faces.length).toBe(6);
    const angled = shape.faces.filter((f) => f.n.every((c) => Math.abs(Math.abs(c) - 1) > 1e-6 && Math.abs(c) > 1e-6) || f.n.filter((c) => Math.abs(c) > 1e-6).length > 1);
    expect(angled.length).toBe(1);
    expect(shape.verts.length).toBe(8);
    expect(shape.edges.length).toBe(12);
  });
});

describe("push and pull against angled cuts", () => {
  /** Lengthen `a` at End 2 (it lies along +x) until it meets `b`. */
  function lengthen(a: Part, b: Part, raw: number) {
    const fa = feats(a);
    const ses = new SnapSession(
      [{ part: a, features: fa, keep: movingEnd([a.length, inches(3 / 4), a.width], fa, 0, true) }],
      [{ part: b, features: feats(b) }],
      (s) => worldSolid({ ...a, length: a.length + s * 64 }, fa),
    );
    live.push(ses);
    return ses.along([1, 0, 0], [0, 0, 0], raw, 0.375);
  }

  it("pulls a square end up to a mitered board", () => {
    // b's miter faces back toward a: its long point is at z = 0.
    const b = board("board-1x4", { length: inches(12), pos: [inches(15), 0, 0], features: [endCut("end1", 45, 0)] });
    const a = board("board-1x4", { length: inches(10), width: inches(2), pos: [0, 0, inches(1)] });
    // b's End 1 runs from x = 15 at z = 0 back to 18.5 at z = 3.5; a's end (z 1..3) first meets it at z = 1.
    const hit = lengthen(a, b, 5.8)!;
    expect(hit.s).toBeCloseTo(6, 6);
    expect(overlap({ ...a, length: a.length + inches(6) }, b)).toBeLessThanOrEqual(TOUCH_VOLUME);
  });

  it("pulls a mitered end until its long point touches", () => {
    const a = board("board-1x4", { length: inches(10), features: [endCut("end2", 30, 0)] });
    const wall = board("board-1x4", { length: inches(12), pos: [inches(15), 0, 0] });
    const hit = lengthen(a, wall, 4.8)!;
    expect(hit.s).toBeCloseTo(5, 6);
  });
});

describe("attach face to face", () => {
  /** The face of `p` facing along `n` (world), with its plane. */
  const faceAlong = (p: Part, n: Vec3) => partShape(p, feats(p)).faces.find((f) => f.n[0] * n[0] + f.n[1] * n[1] + f.n[2] * n[2] > 1 - 1e-6)!;
  const centroid = (t: number[]): Vec3 => {
    const c: Vec3 = [0, 0, 0];
    for (let i = 0; i < t.length; i += 3) for (let j = 0; j < 3; j++) c[j] += t[i + j];
    return c.map((x) => (x * 3) / t.length) as Vec3;
  };

  function attach(moving: Part, movingFaceN: Vec3, target: Part, targetFaceN: Vec3) {
    const g = faceAlong(moving, movingFaceN);
    const f = faceAlong(target, targetFaceN);
    expect(g).toBeTruthy();
    expect(f).toBeTruthy();
    const [out] = mateParts([moving], moving.id, { point: centroid(g.tris), normal: g.n }, { point: centroid(f.tris), normal: f.n });
    // The picked face now faces the target face exactly, and sits on it.
    const g2 = faceAlong(out, f.n.map((x) => -x) as Vec3);
    expect(g2, "picked face turned to face the target").toBeTruthy();
    const gap = -g2.d - f.d;
    expect(gap).toBeGreaterThanOrEqual(-1e-6);
    expect(gap).toBeLessThanOrEqual(1 / 64);
    expect(overlap(out, target)).toBeLessThanOrEqual(TOUCH_VOLUME);
    return out;
  }

  it("attaches a square end to a 30° miter", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 30, 0)] });
    const n: Vec3 = [Math.cos(Math.PI / 6), 0, Math.sin(Math.PI / 6)];
    const b = board("board-1x2", { length: inches(8), pos: [inches(20), inches(5), inches(10)] });
    const out = attach(b, [-1, 0, 0], a, n);
    expect(out.frame).toBeTruthy();
  });

  it("attaches to a compound cut", () => {
    const a = board("board-1x4", { length: inches(12), features: [endCut("end2", 25, 15)] });
    const cut = partShape(a, feats(a)).faces.find((f) => f.n.filter((c) => Math.abs(c) > 1e-6).length > 1)!;
    const b = board("board-1x2", { length: inches(8), pos: [inches(20), inches(5), inches(10)] });
    attach(b, [-1, 0, 0], a, cut.n);
  });

  it("attaches a face to a part turned to an angle", () => {
    const a = board("board-1x6", { length: inches(16), frame: qFromAxisAngle([1, 1, 0], 40) });
    const top = faceAlong(a, partShapeTopNormal(a));
    const b = board("board-1x2", { length: inches(6), pos: [inches(-10), inches(8), 0] });
    attach(b, [0, -1, 0], a, top.n);
  });

  it("turning to square leaves the part exactly square", () => {
    const a = board("board-1x4", { length: inches(12) });
    // Lay a board's face on the other's top: a quarter turn, which stays exact (no frame).
    const b = board("board-1x2", { length: inches(6), pos: [inches(30), 0, 0] });
    const out = attach(b, [1, 0, 0], a, [0, 1, 0]);
    expect(partFrame(out)).toEqual([0, 0, 0, 1]);
  });
});

/** The outward normal of a turned part's Face 2 (its top before turning). */
function partShapeTopNormal(p: Part): Vec3 {
  const f = p.frame!;
  // Rotate +y by the frame.
  const [x, y, z, w] = f;
  return [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)];
}
