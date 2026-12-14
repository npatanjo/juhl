import { describe, expect, it } from "vitest";
import { edgeRoundOf, maxEdgeRound, setEdgeRound, type Feature } from "../src/core/features";
import { inches } from "../src/core/units";

let n = 0;
const id = () => `f${++n}`;

describe("round edges from the 3D view", () => {
  it("adds a round-over to one edge, then changes and removes it", () => {
    let fs: Feature[] = setEdgeRound([], "face1-edge1", inches(1 / 4), id);
    expect(fs).toHaveLength(1);
    expect(edgeRoundOf(fs, "face1-edge1")).toBe(inches(1 / 4));
    fs = setEdgeRound(fs, "face1-edge1", inches(3 / 8), id);
    expect(fs).toHaveLength(1);
    expect(edgeRoundOf(fs, "face1-edge1")).toBe(inches(3 / 8));
    fs = setEdgeRound(fs, "face1-edge1", 0, id);
    expect(fs).toHaveLength(0);
  });

  it("edges of the same size share one round-over; others are left alone", () => {
    const chamfer: Feature = { id: "c", type: "edge-profile", profile: "chamfer", size: 8, edges: ["face2-edge1"] };
    let fs = setEdgeRound([chamfer], "face1-edge1", inches(1 / 4), id);
    fs = setEdgeRound(fs, "face1-edge2", inches(1 / 4), id);
    expect(fs.filter((f) => f.type === "edge-profile" && f.profile === "round")).toHaveLength(1);
    expect(fs).toContainEqual(chamfer);
    fs = setEdgeRound(fs, "face1-edge2", inches(1 / 2), id);
    expect(edgeRoundOf(fs, "face1-edge1")).toBe(inches(1 / 4));
    expect(edgeRoundOf(fs, "face1-edge2")).toBe(inches(1 / 2));
  });

  it("can't be more than half the smaller side", () => {
    const d: [number, number, number] = [inches(24), inches(0.75), inches(5.5)];
    expect(maxEdgeRound("face1-edge1", d)).toBe(Math.floor(inches(0.75) / 2));
    expect(maxEdgeRound("edge1-end1", d)).toBe(inches(5.5) / 2);
  });
});
