import { beforeAll, describe, expect, it } from "vitest";
import { cuttersFor, defaultFeature, describeFeature, FEATURE_MENU, featureIssues, type Dims, type Feature } from "../src/core/features";
import { initShapes, partMeshData, solidVolume } from "../src/core/shape";
import { inches } from "../src/core/units";

// A 10" x 1" x 4" block (length, thickness, width).
const D: Dims = [inches(10), inches(1), inches(4)];
const vol = (f: Feature[]) => solidVolume(D, f)!;

beforeAll(async () => {
  await initShapes();
});

describe("part solids", () => {
  it("is a plain box with no features", () => {
    expect(vol([])).toBeCloseTo(40, 6);
  });

  it("cuts a 45° miter off an end", () => {
    const v = vol([{ id: "a", type: "end-cut", end: "end2", miter: 45, bevel: 0 }]);
    expect(v).toBeCloseTo(40 - (4 * 4) / 2, 4);
    // and the other end, the other way
    const w = vol([{ id: "a", type: "end-cut", end: "end1", miter: -45, bevel: 0 }]);
    expect(w).toBeCloseTo(32, 4);
  });

  it("bevels through the thickness", () => {
    const v = vol([{ id: "a", type: "end-cut", end: "end1", miter: 0, bevel: 45 }]);
    expect(v).toBeCloseTo(40 - (1 * 1 * 4) / 2, 4);
  });

  it("cuts a through notch", () => {
    const v = vol([
      { id: "n", type: "notch", side: "edge2", at: inches(3), length: inches(2), depth: inches(1), face: "face1", faceDepth: inches(1) },
    ]);
    expect(v).toBeCloseTo(38, 4);
  });

  it("cuts a half-depth corner notch", () => {
    const v = vol([
      { id: "n", type: "notch", side: "edge1", at: 0, length: inches(2), depth: inches(1), face: "face2", faceDepth: inches(0.5) },
    ]);
    expect(v).toBeCloseTo(39, 4);
  });

  it("cuts dados, grooves and rabbets", () => {
    expect(vol([{ id: "d", type: "dado", face: "face1", at: inches(4), width: inches(1), depth: inches(0.25) }])).toBeCloseTo(39, 4);
    expect(vol([{ id: "g", type: "groove", face: "face2", at: inches(1), width: inches(0.25), depth: inches(0.5) }])).toBeCloseTo(
      40 - 0.25 * 0.5 * 10,
      4,
    );
    expect(vol([{ id: "r", type: "rabbet", face: "face1", side: "edge1", width: inches(0.5), depth: inches(0.5) }])).toBeCloseTo(
      40 - 2.5,
      4,
    );
    expect(vol([{ id: "r", type: "rabbet", face: "face1", side: "end2", width: inches(1), depth: inches(0.5) }])).toBeCloseTo(38, 4);
  });

  it("drills holes", () => {
    const through = vol([{ id: "h", type: "hole", face: "face1", u: inches(5), v: inches(2), diameter: inches(1), depth: 0, through: true }]);
    expect(40 - through).toBeCloseTo(Math.PI * 0.25, 1);
    const blind = vol([{ id: "h", type: "hole", face: "edge2", u: inches(5), v: inches(0.5), diameter: inches(0.5), depth: inches(1), through: false }]);
    expect(40 - blind).toBeCloseTo(Math.PI * 0.0625, 1);
  });

  it("chamfers and rounds edges", () => {
    const ch = vol([{ id: "c", type: "edge-profile", profile: "chamfer", size: inches(0.25), edges: ["face1-edge1"] }]);
    expect(40 - ch).toBeCloseTo((0.25 * 0.25 * 10) / 2, 4);
    const rd = vol([{ id: "c", type: "edge-profile", profile: "round", size: inches(0.25), edges: ["face2-edge2"] }]);
    expect(40 - rd).toBeCloseTo((1 - Math.PI / 4) * 0.0625 * 10, 2);
    const corner = vol([{ id: "c", type: "edge-profile", profile: "round", size: inches(1), edges: ["edge2-end2"] }]);
    expect(40 - corner).toBeCloseTo(1 - Math.PI / 4, 2);
  });

  it("tapers along an edge", () => {
    const v = vol([{ id: "t", type: "taper", side: "edge2", from: inches(5), to: inches(10), depthFrom: 0, depthTo: inches(1) }]);
    expect(40 - v).toBeCloseTo(0.5 * 5 * 1 * 1, 4);
    const f = vol([{ id: "t", type: "taper", side: "face1", from: 0, to: inches(10), depthFrom: inches(0.5), depthTo: inches(0.5) }]);
    expect(f).toBeCloseTo(20, 4);
  });

  it("cuts an arc into an edge", () => {
    const v = vol([{ id: "a", type: "arc", side: "edge1", from: inches(2), to: inches(8), rise: inches(1) }]);
    // circular segment: chord 6, sagitta 1 -> r = 5
    const r = 5;
    const theta = 2 * Math.acos((r - 1) / r);
    const seg = ((r * r) / 2) * (theta - Math.sin(theta));
    expect(40 - v).toBeCloseTo(seg, 1);
  });

  it("removes overlapping cuts once", () => {
    const v = vol([
      { id: "d", type: "dado", face: "face1", at: inches(4), width: inches(1), depth: inches(0.25) },
      { id: "d2", type: "dado", face: "face1", at: inches(4), width: inches(1), depth: inches(0.25) },
    ]);
    expect(v).toBeCloseTo(39, 4);
  });

  it("every menu feature builds with its defaults", () => {
    for (const m of FEATURE_MENU) {
      const f = defaultFeature(m.type, D, "x");
      expect(featureIssues(f, D)).toEqual([]);
      expect(cuttersFor(f, D).length).toBeGreaterThan(0);
      const v = vol([f]);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThan(40);
      expect(describeFeature(f, D).length).toBeGreaterThan(5);
    }
  });

  it("makes mesh data with smooth curves and crisp faces", () => {
    const m = partMeshData("t1", D, [{ id: "h", type: "hole", face: "face1", u: inches(5), v: inches(2), diameter: inches(1), depth: 0, through: true }])!;
    expect(m.triangles).toBeGreaterThan(12);
    expect(m.positions.length).toBe(m.triangles * 9);
    // kinds are sorted so they can be drawn as groups
    for (let i = 1; i < m.kind.length; i++) expect(m.kind[i]).toBeGreaterThanOrEqual(m.kind[i - 1]);
  });
});

describe("feature checks", () => {
  it("flags a notch that runs off the part", () => {
    const f: Feature = { id: "n", type: "notch", side: "edge1", at: inches(9), length: inches(2), depth: inches(1), face: "face1", faceDepth: inches(1) };
    expect(featureIssues(f, D).join(" ")).toMatch(/past the end/);
  });
  it("describes cuts in fractions", () => {
    const f: Feature = { id: "d", type: "dado", face: "face1", at: inches(4.5), width: inches(0.75), depth: inches(0.25) };
    expect(describeFeature(f, D)).toBe('Dado in Face 1: 3/4" wide × 1/4" deep, 4-1/2" from End 1');
  });
});

describe("new cuts", () => {
  it("cuts a row of shelf-pin holes", () => {
    const v = vol([{ id: "r", type: "hole-row", face: "face1", u: inches(1), v: inches(1), along: "u", count: 5, spacing: inches(2), diameter: inches(1 / 4), depth: inches(1 / 2), through: false }]);
    const one = Math.PI * (1 / 8) ** 2 * 0.5;
    expect(v).toBeCloseTo(40 - 5 * one, 2);
  });

  it("cuts a cove along an edge", () => {
    const v = vol([{ id: "c", type: "edge-profile", profile: "cove", size: inches(1 / 2), edges: ["face1-edge1"] }]);
    expect(v).toBeCloseTo(40 - (Math.PI * 0.25) / 4 * 10, 1);
  });

  it("cuts a sketched triangle through the part", () => {
    const v = vol([
      { id: "p", type: "profile", face: "face1", depth: inches(1), through: true, points: [
        { u: inches(2), v: inches(1) },
        { u: inches(6), v: inches(1) },
        { u: inches(2), v: inches(3) },
      ] },
    ]);
    expect(v).toBeCloseTo(40 - (4 * 2) / 2, 3);
  });

  it("pockets a sketched shape partway and curves through round points", () => {
    const square = [
      { u: inches(2), v: inches(1) },
      { u: inches(4), v: inches(1) },
      { u: inches(4), v: inches(3) },
      { u: inches(2), v: inches(3) },
    ];
    const v = vol([{ id: "p", type: "profile", face: "face2", depth: inches(1 / 2), through: false, points: square }]);
    expect(v).toBeCloseTo(40 - 4 * 0.5, 3);
    const round = square.map((p) => ({ ...p, round: true }));
    const w = vol([{ id: "p", type: "profile", face: "face2", depth: inches(1 / 2), through: false, points: round }]);
    // A smooth closed curve through the corners bulges a little past the square's sides.
    expect(40 - w).toBeGreaterThan(4 * 0.5);
    expect(40 - w).toBeLessThan(4 * 0.5 * 1.5);
  });
});
