/**
 * Reshaping by hand: dragging a corner of a board's outline into a miter,
 * bevel or taper, and pushing or pulling an end or an edge, all without
 * moving anything else.
 *
 * Shapes are checked with the CSG engine: the part's real solid in the room
 * before and after, so "nothing else moved" means the old solid minus the new
 * one is exactly what was cut away.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Manifold } from "manifold-3d";
import type { EndCut, Feature, Taper } from "../src/core/features";
import { qFromAxisAngle } from "../src/core/frame";
import type { Mat3, Vec3 } from "../src/core/geometry";
import { makePart, type Part } from "../src/core/model";
import {
  applyCorner,
  cornerAtAngle,
  cornerPoint,
  dragCorner,
  resizePart,
  snapAngle,
  END_ANGLES,
  type CornerRef,
} from "../src/core/reshape";
import { initShapes } from "../src/core/shape";
import { worldSolid } from "../src/core/snapping";
import { inches } from "../src/core/units";

beforeAll(async () => {
  await initShapes();
});

const solids: Manifold[] = [];
afterEach(() => {
  for (const s of solids.splice(0)) s.delete();
});

const solid = (p: Part) => {
  const s = worldSolid(p, p.features ?? [])!;
  solids.push(s);
  return s;
};
const keep = (m: Manifold) => (solids.push(m), m);
/** Cubic inches in a but not in b. */
const minus = (a: Part, b: Part) => keep(solid(a).subtract(solid(b))).volume();
const volume = (p: Part) => solid(p).volume();

const L = inches(24);
const T = inches(3 / 4);
const W = inches(3.5);
const board = (opts: Partial<Part> = {}) => makePart("board-1x4", { length: L, ...opts });

let n = 0;
const opts = { stick: 2, newId: (k: string) => `${k}-${++n}` };
const ref = (face: CornerRef["face"], end: CornerRef["end"], side: CornerRef["side"]): CornerRef => ({ face, end, side });
const dims = (p: Part): Vec3 => [p.length, T, p.width];

/** Drag a corner of a part to [along, across] and apply it. */
function drag(p: Part, c: CornerRef, target: [number, number], o: Partial<typeof opts> & { snapAngles?: boolean; step?: number } = {}) {
  const r = dragCorner(dims(p), p.features ?? [], c, target, { ...opts, ...o });
  return { r, part: r ? applyCorner(p, r) : null };
}

const endCut = (p: Part) => p.features?.find((f): f is EndCut => f.type === "end-cut");
const taper = (p: Part) => p.features?.find((f): f is Taper => f.type === "taper");
const in3 = (t: number) => t / 64;

describe("dragging a corner", () => {
  it("slides a corner along its side into a 45° miter", () => {
    const p = board();
    const c = ref("face1", "end2", "edge2");
    expect(cornerPoint(dims(p), [], c)).toEqual([L, T, W]);
    const { r, part } = drag(p, c, [L - W, W]);
    expect(r!.endAngle).toBe(45);
    expect(r!.taperAngle).toBeNull();
    expect(part!.length).toBe(L);
    expect(part!.pos).toEqual(p.pos);
    expect(endCut(part!)).toMatchObject({ end: "end2", miter: 45, bevel: 0 });
    expect(taper(part!)).toBeUndefined();
    // Exactly the triangle is cut off, nothing else changes.
    const tri = (in3(W) * in3(W)) / 2 * in3(T);
    expect(minus(p, part!)).toBeCloseTo(tri, 4);
    expect(minus(part!, p)).toBeCloseTo(0, 6);
  });

  it("makes the opposite miter from the other corner", () => {
    const { r, part } = drag(board(), ref("face1", "end2", "edge1"), [L - W, 0]);
    expect(r!.endAngle).toBe(-45);
    expect(endCut(part!)).toMatchObject({ miter: -45 });
  });

  it("mitres End 1 without moving the part", () => {
    const p = board({ pos: [inches(5), 0, inches(2)] });
    const { part } = drag(p, ref("face2", "end1", "edge2"), [W, W]);
    expect(endCut(part!)).toMatchObject({ end: "end1", miter: 45 });
    expect(part!.pos).toEqual(p.pos);
    expect(part!.length).toBe(L);
    expect(minus(part!, p)).toBeCloseTo(0, 6);
  });

  it("makes the part longer when a corner is pulled past the end", () => {
    const p = board();
    const { r, part } = drag(p, ref("face1", "end2", "edge2"), [L + inches(2), W]);
    expect(r!.endAngle).toBeCloseTo(-29.7, 1);
    expect(Math.abs(part!.length - (L + inches(2)))).toBeLessThanOrEqual(1);
    // Everything that was there is still there, plus the wedge.
    expect(minus(p, part!)).toBeLessThan(1e-3);
    expect(minus(part!, p)).toBeCloseTo((2 * 3.5) / 2 * 0.75, 1);
  });

  it("keeps every other cut in place when End 1 grows", () => {
    const dado: Feature = { id: "d", type: "dado", face: "face1", at: inches(10), width: inches(3 / 4), depth: inches(1 / 4) };
    const hole: Feature = { id: "h", type: "hole", face: "face1", u: inches(18), v: inches(1), diameter: inches(1 / 2), depth: inches(1 / 2), through: false };
    const p = board({ features: [dado, hole] });
    const { r, part } = drag(p, ref("face1", "end1", "edge1"), [-inches(2), 0]);
    expect(r!.originShift).toBeCloseTo(-inches(2), 0);
    expect(part!.pos[0]).toBe(p.pos[0] + r!.originShift);
    expect(part!.features!.find((f) => f.id === "d")).toMatchObject({ at: inches(12) });
    expect(part!.features!.find((f) => f.id === "h")).toMatchObject({ u: inches(20) });
    expect(minus(p, part!)).toBeLessThan(1e-3);
    expect(minus(part!, p)).toBeCloseTo((2 * 3.5) / 2 * 0.75, 1);
  });

  it("tapers the side when a corner is dragged across", () => {
    const p = board();
    const { r, part } = drag(p, ref("face1", "end2", "edge2"), [L, W - inches(1)]);
    expect(r!.endAngle).toBeNull();
    expect(r!.taperAngle).toBeCloseTo((Math.atan(1 / 24) * 180) / Math.PI, 3);
    expect(endCut(part!)).toBeUndefined();
    expect(taper(part!)).toMatchObject({ side: "edge2", from: 0, to: L, depthFrom: 0, depthTo: inches(1) });
    expect(minus(p, part!)).toBeCloseTo((24 * 1) / 2 * 0.75, 3);
  });

  it("leaves the side alone when the pointer stays close to it", () => {
    const { part } = drag(board(), ref("face1", "end2", "edge2"), [L - W, W - 1]);
    expect(taper(part!)).toBeUndefined();
    expect(endCut(part!)!.miter).toBeCloseTo(45, 0);
  });

  it("does nothing while the pointer stays on the corner", () => {
    const p = board();
    const { r, part } = drag(p, ref("face1", "end2", "edge2"), [L - 1, W - 1]);
    expect(r!.endAngle).toBeNull();
    expect(r!.taperAngle).toBeNull();
    expect(part!.features).toBeUndefined();
    expect(part!.length).toBe(L);
  });

  it("snaps to common angles with Shift", () => {
    const inset = W * Math.tan((43 * Math.PI) / 180);
    const { r, part } = drag(board(), ref("face1", "end2", "edge2"), [L - inset, W], { snapAngles: true });
    expect(r!.endAngle).toBe(45);
    expect(endCut(part!)!.miter).toBe(45);
    // The corner lands where a true 45° meets the side.
    expect(r!.corner[0]).toBeCloseTo(L - W, 6);

    const t = drag(board(), ref("face1", "end2", "edge2"), [L, W - inches(0.9)], { snapAngles: true });
    expect(t.r!.taperAngle).toBe(2);
    expect(taper(t.part!)!.depthTo).toBe(Math.round(Math.tan((2 * Math.PI) / 180) * L));
  });

  it("knows the common angles", () => {
    expect(snapAngle(43, END_ANGLES)).toBe(45);
    expect(snapAngle(-21, END_ANGLES)).toBe(-22.5);
    expect(snapAngle(2, END_ANGLES)).toBe(0);
  });

  it("rounds a free drag to the grid", () => {
    const { r } = drag(board(), ref("face1", "end2", "edge2"), [L - W + 3, W], { step: 4 });
    // 3 ticks off rounds to 4: inset 220 over 224 wide.
    expect(r!.endAngle).toBeCloseTo(Math.round(((Math.atan(220 / 224) * 180) / Math.PI) * 10) / 10, 6);
  });

  it("bevels the end and tapers the thickness from an edge", () => {
    const p = board();
    const c = ref("edge2", "end2", "face1");
    expect(cornerPoint(dims(p), [], c)).toEqual([L, T, W]);
    const { r, part } = drag(p, c, [L - T, T]);
    expect(r!.endAngle).toBe(45);
    expect(endCut(part!)).toMatchObject({ miter: 0, bevel: 45 });
    expect(minus(p, part!)).toBeCloseTo((0.75 * 0.75) / 2 * 3.5, 4);

    const t = drag(p, c, [L, T - inches(1 / 4)]);
    expect(taper(t.part!)).toMatchObject({ side: "face1", from: 0, to: L, depthFrom: 0, depthTo: inches(1 / 4) });
  });

  it("keeps the bevel when the miter changes", () => {
    const bevel: EndCut = { id: "b", type: "end-cut", end: "end2", miter: 0, bevel: 30 };
    const p = board({ features: [bevel] });
    const c = ref("face1", "end2", "edge2");
    const P = cornerPoint(dims(p), p.features!, c);
    expect(P[0]).toBeCloseTo(L - Math.tan(Math.PI / 6) * T, 6);
    const { r, part } = drag(p, c, [P[0] - W, W]);
    expect(endCut(part!)).toMatchObject({ id: "b", miter: 45, bevel: 30 });
    // The corner is where the drag left it, and the other corner hasn't moved.
    const after = cornerPoint(dims(part!), part!.features!, c);
    expect(after[0]).toBeCloseTo(r!.corner[0], 3);
    expect(after[0]).toBeCloseTo(P[0] - W, 0);
    const other = ref("face1", "end2", "edge1");
    expect(cornerPoint(dims(part!), part!.features!, other)[0]).toBeCloseTo(cornerPoint(dims(p), p.features!, other)[0], 0);
  });

  it("cuts a corner back to a typed angle", () => {
    const p = board();
    const a = cornerAtAngle(dims(p), [], ref("face1", "end2", "edge2"), 22.5, opts.newId)!;
    expect(a.endAngle).toBe(22.5);
    expect(a.corner[0]).toBeCloseTo(L - W * Math.tan((22.5 * Math.PI) / 180), 6);
    expect(a.features).toMatchObject([{ type: "end-cut", end: "end2", miter: 22.5 }]);
    const b = cornerAtAngle(dims(p), [], ref("face1", "end1", "edge1"), 45, opts.newId)!;
    expect(b.features).toMatchObject([{ type: "end-cut", end: "end1", miter: -45 }]);
    expect(b.corner[0]).toBeCloseTo(W, 6);
  });

  it("stops at 75°", () => {
    const { r } = drag(board(), ref("face1", "end2", "edge2"), [L - inches(20), W]);
    expect(r!.endAngle).toBe(75);
    expect(r!.corner[0]).toBeCloseTo(L - W * Math.tan((75 * Math.PI) / 180), 6);
  });

  it("won't cut through a short part", () => {
    const p = board({ length: inches(2) });
    expect(dragCorner(dims(p), [], ref("face1", "end2", "edge2"), [inches(2) - inches(3), W], opts)).toBeNull();
  });

  it("finds corners on tapered, mitered ends", () => {
    const tp: Taper = { id: "t", type: "taper", side: "edge2", from: 0, to: L, depthFrom: 0, depthTo: inches(1) };
    const ec: EndCut = { id: "e", type: "end-cut", end: "end2", miter: 45, bevel: 0 };
    const p = board({ features: [tp, ec] });
    // Side z = W - x/24 meets end x = L - z.
    const x = ((L - W) * 24) / 23;
    const P = cornerPoint(dims(p), p.features!, ref("face1", "end2", "edge2"));
    expect(P[0]).toBeCloseTo(x, 6);
    expect(P[2]).toBeCloseTo(W - x / 24, 6);
  });

  it("slides along a tapered side without changing the taper", () => {
    const tp: Taper = { id: "t", type: "taper", side: "edge2", from: 0, to: L, depthFrom: 0, depthTo: inches(1) };
    const p = board({ features: [tp] });
    const c = ref("face1", "end2", "edge2");
    const x = L - inches(2);
    const { r, part } = drag(p, c, [x, W - x / 24]);
    expect(r!.taperAngle).toBeNull();
    expect(taper(part!)).toEqual(tp);
    expect(r!.endAngle).toBeGreaterThan(25);
    expect(minus(part!, p)).toBeCloseTo(0, 6);
  });

  it("pivots a partial taper about where it starts", () => {
    const tp: Taper = { id: "t", type: "taper", side: "edge2", from: inches(12), to: L, depthFrom: 0, depthTo: inches(1 / 2) };
    const p = board({ features: [tp] });
    const { part } = drag(p, ref("face1", "end2", "edge2"), [L, W - inches(1)]);
    expect(taper(part!)).toMatchObject({ id: "t", from: inches(12), to: L, depthFrom: 0, depthTo: inches(1) });
  });

  it("works the same on a part that's turned and tilted", () => {
    const rot: Mat3 = [0, 0, 1, 0, 1, 0, -1, 0, 0];
    const p = board({ rot, pos: [inches(3), inches(7), -inches(4)], frame: qFromAxisAngle([1, 1, 0], 0.4) });
    const { part } = drag(p, ref("face1", "end1", "edge2"), [-inches(1), W]);
    expect(minus(p, part!)).toBeLessThan(1e-3);
    expect(minus(part!, p)).toBeCloseTo((1 * 3.5) / 2 * 0.75, 1);
    const { part: m } = drag(p, ref("face1", "end1", "edge2"), [W, W]);
    expect(minus(m!, p)).toBeLessThan(1e-6);
    expect(volume(p) - volume(m!)).toBeCloseTo((3.5 * 3.5) / 2 * 0.75, 3);
  });
});

describe("pushing and pulling", () => {
  const dado: Feature = { id: "d", type: "dado", face: "face1", at: inches(10), width: inches(3 / 4), depth: inches(1 / 4) };
  const groove: Feature = { id: "g", type: "groove", face: "face1", at: inches(1), width: inches(1 / 4), depth: inches(1 / 4) };

  it("keeps dados where they are when End 1 is pulled", () => {
    const p = board({ features: [dado, groove] });
    const q = resizePart(p, 0, false, L + inches(3));
    expect(q.length).toBe(L + inches(3));
    expect(q.pos[0]).toBe(p.pos[0] - inches(3));
    expect(q.features!.find((f) => f.id === "d")).toMatchObject({ at: inches(13) });
    expect(minus(p, q)).toBeCloseTo(0, 6);
    // The new 3" of board, with the full-length groove running through it.
    expect(minus(q, p)).toBeCloseTo(3 * 3.5 * 0.75 - 3 * 0.25 * 0.25, 4);
  });

  it("leaves End 1's measurements alone when End 2 moves", () => {
    const p = board({ features: [dado] });
    const q = resizePart(p, 0, true, L - inches(4));
    expect(q.pos).toEqual(p.pos);
    expect(q.features).toEqual([dado]);
  });

  it("carries a taper on to an end that's pulled", () => {
    const tp: Taper = { id: "t", type: "taper", side: "edge2", from: inches(12), to: L, depthFrom: 0, depthTo: inches(1) };
    const p = board({ features: [tp] });
    expect(taper(resizePart(p, 0, true, inches(30)))).toMatchObject({ from: inches(12), to: inches(30), depthTo: inches(1.5) });
    expect(taper(resizePart(p, 0, true, inches(18)))).toMatchObject({ from: inches(12), to: inches(18), depthTo: inches(0.5) });
    // Pushed past where it starts, it's gone.
    expect(taper(resizePart(p, 0, true, inches(10)))).toBeUndefined();
    // From End 1 the taper stays put in the room.
    const q = resizePart(p, 0, false, inches(30));
    expect(taper(q)).toMatchObject({ from: inches(18), to: inches(30), depthTo: inches(1) });
    expect(minus(p, q)).toBeCloseTo(0, 6);
  });

  it("keeps grooves in place when Edge 1 is pulled", () => {
    const p = board({ features: [groove], width: inches(3) });
    const q = resizePart(p, 2, false, inches(4));
    expect(q.width).toBe(inches(4));
    expect(q.pos[2]).toBe(p.pos[2] - inches(1));
    expect(q.features!.find((f) => f.id === "g")).toMatchObject({ at: inches(2) });
    expect(minus(p, q)).toBeCloseTo(0, 6);
  });

  it("keeps everything in place on a turned part", () => {
    const rot: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];
    const p = board({ rot, frame: qFromAxisAngle([0, 1, 0], 0.7), pos: [inches(2), 0, inches(9)], features: [dado, groove] });
    const q = resizePart(p, 0, false, L + inches(2));
    expect(minus(p, q)).toBeLessThan(1e-6);
    expect(minus(q, p)).toBeCloseTo(2 * 3.5 * 0.75 - 2 * 0.25 * 0.25, 3);
    const w = resizePart(p, 2, false, W + inches(1));
    expect(minus(p, w)).toBeLessThan(1e-6);
  });
});
