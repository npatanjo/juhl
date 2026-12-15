/** Attach face to face lines two mitered boards up edge to edge, not just point to point. */
import { beforeAll, describe, expect, it } from "vitest";
import { qFromAxisAngle } from "../src/core/frame";
import type { Vec3 } from "../src/core/geometry";
import { localToWorld, makePart, type Part } from "../src/core/model";
import { initShapes } from "../src/core/shape";
import { faceAt, overlapVolume, worldSolid, type FacePick } from "../src/core/snapping";
import { rotateParts, translateParts } from "../src/core/transform";
import { inches } from "../src/core/units";
import { mateParts } from "../src/store";
import { edgeChain, edgeSpan } from "../src/core/edgeChain";

beforeAll(async () => {
  await initShapes();
});

/** A board with a 45° miter on End 2 (-45: the other way, for the other half of a corner). */
const mitered = (name: string, miter = 45): Part => ({
  ...makePart("board-1x4", { name, length: inches(18) }),
  features: [{ id: `m-${name}`, type: "end-cut", end: "end2", miter, bevel: 0 }],
});

const axesOf = (p: Part): Vec3[] => {
  const o = localToWorld(p, [0, 0, 0]);
  return [0, 1, 2].map((i) => {
    const e: Vec3 = [0, 0, 0];
    e[i] = 64;
    const w = localToWorld(p, e);
    return [(w[0] - o[0]) / 64, (w[1] - o[1]) / 64, (w[2] - o[2]) / 64] as Vec3;
  });
};

/** A pick somewhere on the part's miter face (not its middle), with the whole face. */
function pickMiter(p: Part, where = 0.3): FacePick {
  const s = worldSolid(p, p.features ?? [])!;
  const m = s.getMesh();
  const v = (i: number): Vec3 => [m.vertProperties[i * m.numProp], m.vertProperties[i * m.numProp + 1], m.vertProperties[i * m.numProp + 2]];
  for (let t = 0; t < m.triVerts.length; t += 3) {
    const [a, b, c] = [v(m.triVerts[t]), v(m.triVerts[t + 1]), v(m.triVerts[t + 2])];
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n);
    const nn = n.map((x) => x / l) as Vec3;
    // The miter: the face that isn't square to any world axis but stands up.
    if (Math.abs(nn[1]) > 0.1 || Math.max(Math.abs(nn[0]), Math.abs(nn[2])) > 0.95) continue;
    const point: Vec3 = [a[0] + (b[0] - a[0]) * where + (c[0] - a[0]) * 0.1, a[1] + (b[1] - a[1]) * where + (c[1] - a[1]) * 0.1, a[2] + (b[2] - a[2]) * where + (c[2] - a[2]) * 0.1];
    const face = faceAt(s, point, nn, axesOf(p))!;
    s.delete();
    return { point, normal: nn, face };
  }
  throw new Error("no miter face");
}

describe("attach two mitered boards", () => {
  it("puts the miter faces together edge to edge, even picked at different spots", () => {
    const a = mitered("A");
    // B, the other half of the corner, starts off a bit crooked and away from A.
    let b = mitered("B", -45);
    b = rotateParts([b], qFromAxisAngle([0, 1, 0], -97), [0, 0, 0])[0];
    b = rotateParts([b], qFromAxisAngle([1, 0, 0], 4), [0, 0, 0])[0];
    b = translateParts([b], [inches(30), inches(2), inches(10)])[0];
    const from = pickMiter(b, 0.2);
    const to = pickMiter(a, 0.6);
    const [moved] = mateParts([b], b.id, from, to);
    const after = pickMiter(moved);
    // The faces meet: same middle, facing each other, same size.
    const fa = to.face!;
    const fb = after.face!;
    for (let i = 0; i < 3; i++) expect(Math.abs(fa.center[i] - fb.center[i])).toBeLessThan(1 / 32);
    expect(after.normal[0] * to.normal[0] + after.normal[1] * to.normal[1] + after.normal[2] * to.normal[2]).toBeLessThan(-0.9999);
    // And the boards don't run into each other.
    const sa = worldSolid(a, a.features!)!;
    const sb = worldSolid(moved, moved.features!)!;
    expect(overlapVolume(sa, sb)).toBeLessThan(0.01);
    sa.delete();
    sb.delete();
    // The two halves of a corner make an L.
    const ax = axesOf(a)[0];
    const bx = axesOf(moved)[0];
    expect(Math.abs(ax[0] * bx[0] + ax[1] * bx[1] + ax[2] * bx[2])).toBeLessThan(1e-6);
  });

  it("two boards mitered the same way make a straight splice", () => {
    const a = mitered("A");
    let b = mitered("B");
    b = rotateParts([b], qFromAxisAngle([0, 1, 0], 183), [0, 0, 0])[0];
    b = translateParts([b], [inches(45), 0, inches(4)])[0];
    const [moved] = mateParts([b], b.id, pickMiter(b), pickMiter(a));
    const ax = axesOf(a)[0];
    const bx = axesOf(moved)[0];
    expect(Math.abs(ax[0] * bx[0] + ax[1] * bx[1] + ax[2] * bx[2])).toBeGreaterThan(0.9999);
    const sa = worldSolid(a, a.features!)!;
    const sb = worldSolid(moved, moved.features!)!;
    expect(overlapVolume(sa, sb)).toBeLessThan(0.01);
    sa.delete();
    sb.delete();
  });
});

describe("round edges along a miter joint", () => {
  const frame = () => {
    const a = mitered("A");
    let b = mitered("B", -45);
    b = rotateParts([b], qFromAxisAngle([0, 1, 0], -97), [0, 0, 0])[0];
    b = translateParts([b], [inches(30), 0, inches(10)])[0];
    const [moved] = mateParts([b], b.id, pickMiter(b), pickMiter(a));
    return [a, moved];
  };

  it("an angled end trims where an edge stops", () => {
    const a = mitered("A");
    const [p0, p1] = edgeSpan(a, "face1-edge2");
    expect(p0[0]).toBe(0);
    expect(p1[0]).toBe(a.length - a.width); // 45°: cut back by the width
    expect(edgeSpan(a, "face1-edge1")[1][0]).toBe(a.length);
  });

  it("the outside edge carries on round the corner onto the other board, and so does the inside", () => {
    const [a, b] = frame();
    const out = edgeChain([a, b], { partId: a.id, edge: "face1-edge1" });
    expect(out.map((r) => r.partId)).toEqual([a.id, b.id]);
    const inside = edgeChain([a, b], { partId: a.id, edge: "face1-edge2" });
    expect(inside.map((r) => r.partId)).toEqual([a.id, b.id]);
    expect(inside[1].edge).not.toBe(out[1].edge);
  });

  it("a board on its own has nothing to carry on to", () => {
    const a = mitered("A");
    expect(edgeChain([a], { partId: a.id, edge: "face1-edge1" })).toHaveLength(1);
  });
});
