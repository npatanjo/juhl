/** Cut to touching part: butt (trim back to the other part's face) and notch (fit around it). */
import { beforeAll, describe, expect, it } from "vitest";
import { cutToPart, overlappingParts } from "../src/core/fitCut";
import { qFromAxisAngle } from "../src/core/frame";
import { localSize, makePart, partWorldBox, type Part } from "../src/core/model";
import { initShapes } from "../src/core/shape";
import { overlapVolume, worldSolid } from "../src/core/snapping";
import { mirrorFeatures } from "../src/core/mirror";
import { emptyProject } from "../src/core/model";
import { featureOps } from "../src/core/steps";
import { getStock } from "../src/core/catalog";
import { defaultTools } from "../src/core/tools";
import { inches } from "../src/core/units";
import { UPRIGHT } from "../src/core/madeEdit";
import { rotateParts } from "../src/core/transform";

beforeAll(async () => {
  await initShapes();
});

// A 1-3/4" square leg standing at the origin, 29" tall.
const leg = (): Part => makePart("board-8/4x4", { name: "Leg", length: inches(29), width: inches(1.75), rot: UPRIGHT, pos: [0, 0, 0] });
// A rail lying along x, pushed 1" into the leg.
const rail = (): Part => makePart("board-1x4", { name: "Rail", length: inches(20), pos: [inches(0.75), inches(20), 0] });
const overlap = (a: Part, b: Part) => {
  const sa = worldSolid(a, a.features ?? [])!;
  const sb = worldSolid(b, b.features ?? [])!;
  const v = overlapVolume(sa, sb);
  sa.delete();
  sb.delete();
  return v;
};

describe("cut to touching part", () => {
  it("finds the parts a part overlaps", () => {
    const p = { ...emptyProject(), parts: [leg(), rail(), makePart("board-1x4", { pos: [inches(40), 0, 0] })] };
    expect(overlappingParts(p, p.parts[1].id).map((x) => x.name)).toEqual(["Leg"]);
  });

  it("a rail just under a sloping slat that crosses it is trimmed to the slat's underside, not its side", () => {
    // A rail on edge along X (3-1/2" tall), and a slat running front to back across it, sloping 5° and sitting into its top.
    const r = makePart("board-1x4", { name: "Rail", length: inches(24), rot: [1, 0, 0, 0, 0, -1, 0, 1, 0], pos: [0, 0, 0] });
    let slat = makePart("board-1x3", { name: "Slat", length: inches(20), rot: [0, 0, -1, 0, 1, 0, 1, 0, 0], pos: [inches(6), inches(3.5 - 1 / 16), -inches(8)] });
    const b = partWorldBox(slat);
    slat = rotateParts([slat], qFromAxisAngle([1, 0, 0], -5), [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2) as [number, number, number])[0];
    expect(overlap(r, slat)).toBeGreaterThan(0.01);
    const cut = cutToPart(r, slat, "butt");
    const f = cut.features?.[0];
    expect(f?.type).toBe("part-cut");
    // The cut bevels the rail's top to the slat, rather than cutting across its length at the slat's side.
    if (f?.type === "part-cut") expect(Math.abs(f.normal![0])).toBeLessThan(0.01);
    expect(cut.length).toBe(r.length);
    expect(overlap(cut, slat)).toBeLessThan(0.001);
  });

  it("a square butt just shortens the rail so it ends at the leg's face", () => {
    const l = leg();
    const r = rail();
    expect(overlap(r, l)).toBeGreaterThan(0.5);
    const cut = cutToPart(r, l, "butt");
    expect(cut.features ?? []).toHaveLength(0);
    expect(cut.length).toBe(r.length - inches(1));
    // The far end hasn't moved; the near end is now at the leg's face.
    expect(partWorldBox(cut).max[0]).toBe(partWorldBox(r).max[0]);
    expect(partWorldBox(cut).min[0]).toBe(inches(1.75));
    expect(overlap(cut, l)).toBeLessThan(1e-4);
  });

  it("an angled rail is trimmed at an angle, and shortened to its longest point", () => {
    const l = leg();
    // Tilt the rail 15° up about its end inside the leg, so it meets the leg's face at an angle.
    const r0 = rail();
    const r2 = rotateParts([r0], qFromAxisAngle([0, 0, 1], 15), [r0.pos[0], r0.pos[1], r0.pos[2]])[0];
    expect(overlap(r2, l)).toBeGreaterThan(0.1);
    const cut = cutToPart(r2, l, "butt");
    const fit = (cut.features ?? []).find((f) => f.type === "part-cut");
    expect(fit).toBeTruthy();
    expect(cut.length).toBeLessThan(r2.length);
    expect(overlap(cut, l)).toBeLessThan(1e-3);
    // It still has most of its length.
    expect(cut.length).toBeGreaterThan(inches(18.5));
  });

  it("a notch cuts the leg's shape out where they overlap and keeps the rest", () => {
    const l = leg();
    // A shelf that runs past the leg on both sides: notch it around the leg.
    const shelf = makePart("board-1x6", { name: "Shelf", length: inches(20), pos: [-inches(5), inches(10), 0] });
    const v0 = overlap(shelf, l);
    expect(v0).toBeGreaterThan(1);
    const cut = cutToPart(shelf, l, "notch");
    expect(cut.length).toBe(shelf.length);
    expect(overlap(cut, l)).toBeLessThan(1e-3);
    expect(localSize(cut)).toEqual(localSize(shelf));
  });

  it("mirroring and moving keep the fit cut with the part", () => {
    const l = leg();
    const shelf = makePart("board-1x6", { name: "Shelf", length: inches(20), pos: [-inches(5), inches(10), 0] });
    const cut = cutToPart(shelf, l, "notch");
    const d = localSize(cut);
    const twice = mirrorFeatures(mirrorFeatures(cut.features, [0], d), [0], d)!;
    expect(twice[0]).toEqual(cut.features![0]);
  });

  it("the plan says how to make it", () => {
    const l = leg();
    const shelf = makePart("board-1x6", { name: "Shelf", length: inches(20), pos: [-inches(5), inches(10), 0] });
    const cut = cutToPart(shelf, l, "notch");
    const ops = featureOps(cut.features![0], localSize(cut), getStock(cut.stockId), defaultTools());
    expect(ops[0].status).toBe("ok");
    expect(ops[0].how).toMatch(/Leg/);
  });
});
