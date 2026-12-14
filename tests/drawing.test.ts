import { beforeAll, describe, expect, it } from "vitest";
import { busyRanges, lengthMap, partDrawing, type Seg } from "../src/core/drawing";
import type { Dims, Feature } from "../src/core/features";
import { initShapes } from "../src/core/shape";
import { inches } from "../src/core/units";

// A 10" x 1" x 4" block (length, thickness, width).
const D: Dims = [inches(10), inches(1), inches(4)];

beforeAll(async () => {
  await initShapes();
});

const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
/** A vertical line (constant u) at x running from w0 to w1, in either direction. */
const hasVertical = (segs: Seg[], u: number, w0: number, w1: number) =>
  segs.some((s) => near(s[0], u) && near(s[2], u) && near(Math.min(s[1], s[3]), w0) && near(Math.max(s[1], s[3]), w1));
const total = (segs: Seg[]) => segs.reduce((n, s) => n + Math.hypot(s[2] - s[0], s[3] - s[1]), 0);

describe("shop drawings", () => {
  it("draws a plain block as three rectangles with nothing hidden", () => {
    const d = partDrawing(D, [])!;
    expect(d.views.top.width).toBe(10);
    expect(d.views.top.height).toBe(4);
    expect(total(d.views.top.visible)).toBeCloseTo(28, 3);
    expect(total(d.views.front.visible)).toBeCloseTo(22, 3);
    expect(total(d.views.end.visible)).toBeCloseTo(10, 3);
    expect(d.views.top.hidden.length).toBe(0);
    expect(d.callouts).toEqual([]);
  });

  it("shows a dado on Face 1 in the top view and as a notch in the front view", () => {
    const f: Feature = { id: "a", type: "dado", face: "face1", at: inches(3), width: inches(0.75), depth: inches(0.25) };
    const d = partDrawing(D, [f])!;
    expect(hasVertical(d.views.top.visible, 3, 0, 4)).toBe(true);
    expect(hasVertical(d.views.top.visible, 3.75, 0, 4)).toBe(true);
    // Front view: walls of the dado go 1/4" down from the top.
    expect(hasVertical(d.views.front.visible, 3, 0, 0.25)).toBe(true);
    expect(d.callouts).toHaveLength(1);
    expect(d.callouts[0].view).toBe("top");
    expect(d.callouts[0].u).toBeCloseTo(3.375, 3);
    expect(d.stations).toEqual([3, 3.75]);
  });

  it("dashes a dado on Face 2 in the top view", () => {
    const f: Feature = { id: "a", type: "dado", face: "face2", at: inches(3), width: inches(0.75), depth: inches(0.25) };
    const d = partDrawing(D, [f])!;
    expect(hasVertical(d.views.top.hidden, 3, 0, 4)).toBe(true);
    expect(hasVertical(d.views.top.visible, 3, 0, 4)).toBe(false);
  });

  it("puts a hole's center on the stations and hides its walls in the front view", () => {
    const f: Feature = { id: "a", type: "hole", face: "face1", u: inches(5), v: inches(2), diameter: inches(0.5), depth: inches(1), through: true };
    const d = partDrawing(D, [f])!;
    expect(d.stations).toEqual([5]);
    expect(hasVertical(d.views.front.hidden, 4.75, 0, 1) || hasVertical(d.views.front.hidden, 5.25, 0, 1)).toBe(true);
  });
});

describe("breaks for long parts", () => {
  it("shortens empty stretches and keeps cuts true to scale", () => {
    const m = lengthMap(96, [[40, 41]], 6, 2);
    // kept: 0..1, 39..42, 95..96 -> two breaks
    expect(m.breaks).toHaveLength(2);
    expect(m.map(40) - m.map(39)).toBeCloseTo(1, 6);
    expect(m.map(41) - m.map(40)).toBeCloseTo(1, 6);
    expect(m.length).toBeCloseTo(1 + 2 + 3 + 2 + 1, 6);
    expect(m.map(96)).toBeCloseTo(m.length, 6);
  });

  it("leaves short parts alone", () => {
    const m = lengthMap(10, [[3, 4]], 6, 2);
    expect(m.breaks).toEqual([]);
    expect(m.map(7)).toBe(7);
  });

  it("finds the busy ranges from the cuts", () => {
    const f: Feature = { id: "a", type: "dado", face: "face1", at: inches(3), width: inches(0.75), depth: inches(0.25) };
    const r = busyRanges(D, [f]);
    expect(r).toHaveLength(1);
    expect(r[0][0]).toBeCloseTo(3, 3);
    expect(r[0][1]).toBeCloseTo(3.75, 3);
  });
});
