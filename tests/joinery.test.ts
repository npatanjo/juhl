import { beforeAll, describe, expect, it } from "vitest";
import { quarterTurn, type Mat3 } from "../src/core/geometry";
import { cutSpec, defaultTenon, jointCuts, jointIssues, miterCut, overlapBox, partFeatures, tenonGeometry } from "../src/core/joints";
import { localSize, makePart, partMatrix, type Joint, type Part } from "../src/core/model";
import { buildSolid, initShapes } from "../src/core/shape";
import { inches } from "../src/core/units";

beforeAll(async () => {
  await initShapes();
});

/** Volume of A ∩ B and A ∪ B in the world, after their joint cuts. */
function together(parts: Part[], joints: Joint[]) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const solids = parts.map((p) => buildSolid(localSize(p), partFeatures(p, joints, byId))!.transform(partMatrix(p) as any));
  const inter = solids[0].intersect(solids[1]);
  const uni = solids[0].add(solids[1]);
  const out = { inter: inter.volume(), union: uni.volume(), each: solids.map((s) => s.volume()) };
  [...solids, inter, uni].forEach((s) => s.delete());
  return out;
}

const joint = (type: Joint["type"], a: Part, b: Part, extra: Partial<Joint> = {}): Joint => ({
  id: "j",
  type,
  a: a.id,
  b: b.id,
  screwId: "",
  count: 0,
  modifiesParts: true,
  ...extra,
});

describe("miters", () => {
  // Length along Z, thickness along Y, width along X.
  const ALONG_Z: Mat3 = quarterTurn(1);

  it("miters a flat frame corner so the parts meet without overlapping", () => {
    const a = makePart("board-1x4", { length: inches(20), pos: [0, 0, 0] });
    const b = makePart("board-1x4", { length: inches(20), rot: ALONG_Z, pos: [0, 0, 0] });
    const o = overlapBox(a, b)!;
    const ca = miterCut(a, b, o, "j")!;
    expect(ca).toMatchObject({ type: "end-cut", end: "end1", bevel: 0 });
    expect(Math.abs((ca as any).miter)).toBeCloseTo(45, 6);
    const j = joint("miter", a, b);
    const v = together([a, b], [j]);
    const box = 20 * 0.75 * 3.5;
    const ov = 3.5 * 0.75 * 3.5;
    expect(v.inter).toBeLessThan(1e-3);
    expect(v.union).toBeCloseTo(2 * box - ov, 3);
    expect(v.each[0]).toBeCloseTo(box - ov / 2, 3);
    expect(jointIssues(j, new Map([[a.id, a], [b.id, b]]))).toEqual([]);
  });

  it("bevels a box corner", () => {
    const a = makePart("board-1x6", { length: inches(16), pos: [0, 0, 0] });
    // Standing up: length along Y, thickness along X, width along Z.
    const b = makePart("board-1x6", { length: inches(10), rot: quarterTurn(2), pos: [0, 0, 0] });
    const j = joint("miter", a, b);
    const cuts = jointCuts(a, [j], new Map([[a.id, a], [b.id, b]]));
    expect(cuts[0]).toMatchObject({ type: "end-cut", miter: 0 });
    const v = together([a, b], [j]);
    expect(v.inter).toBeLessThan(1e-3);
    expect(v.union).toBeCloseTo(16 * 0.75 * 5.5 + 10 * 0.75 * 5.5 - 0.75 * 0.75 * 5.5, 3);
  });

  it("refuses parts that just cross", () => {
    const a = makePart("board-1x4", { length: inches(20), pos: [0, 0, inches(5)] });
    const b = makePart("board-1x4", { length: inches(20), rot: ALONG_Z, pos: [inches(5), 0, 0] });
    expect(miterCut(a, b, overlapBox(a, b)!, "j")).toBeNull();
  });
});

describe("mortise and tenon", () => {
  // A 1x4 apron (on edge) butting into a 1-3/4" leg.
  const leg = makePart("board-8/4x4", { width: inches(1.75), length: inches(28), rot: quarterTurn(2), pos: [0, 0, 0] });
  const ON_EDGE: Mat3 = quarterTurn(0, 3);
  const apron = makePart("board-1x4", { length: inches(14), rot: ON_EDGE, pos: [inches(1.75), inches(20), inches(0.5)] });
  const byId = new Map([[leg.id, leg], [apron.id, apron]]);

  it("picks tenon sizes", () => {
    expect(defaultTenon(apron, leg)).toEqual({ length: inches(1 + 3 / 16), thickness: inches(1 / 4), shoulder: inches(1 / 4) });
  });

  it("cuts a mortise in the leg and grows the apron by the tenon", () => {
    const j = joint("mortise-tenon", apron, leg, { tenon: { length: inches(1), thickness: inches(1 / 4), shoulder: inches(1 / 4) } });
    expect(tenonGeometry(apron, leg, j)).not.toBeNull();
    const m = jointCuts(leg, [j], byId);
    expect(m).toHaveLength(1);
    expect(m[0].type).toBe("mortise");
    expect(m[0]).toMatchObject({ depth: inches(1) });
    expect(jointIssues(j, byId)).toEqual([]);
    const spec = cutSpec(apron, [j], byId);
    expect(spec.dims[0]).toBe(inches(15));
    expect(spec.features).toHaveLength(4); // two cheeks, two shoulders
    const vol = (buildSolid(spec.dims, spec.features)!).volume();
    expect(vol).toBeCloseTo(14 * 0.75 * 3.5 + 1 * 0.25 * 3, 3);
  });

  it("warns about a tenon longer than the leg is deep", () => {
    const j = joint("mortise-tenon", apron, leg, { tenon: { length: inches(2), thickness: inches(1 / 4), shoulder: inches(1 / 4) } });
    expect(jointIssues(j, byId).join(" ")).toMatch(/far side/);
  });
});

