/** Moving a board's corners and points (core/facets.ts): flat-faced shapes, cuts, plans, resizing and mirroring. */
import { beforeAll, describe, expect, it } from "vitest";
import { getStock } from "../src/core/catalog";
import { boxCorners, facetPlanes, facetPoint, hullOf, isPlainBox, moveAngle, moveFace, movePoints, onBoxSide, placePoints, pointAt, putBack, rayEnters, shapePoints, snapOnEdge, snapOnShapeFace, tiltFrom, withShapePoints, type ShapePoint } from "../src/core/facets";
import { cuttersFor, describeFeature, featureIssues, type Facets } from "../src/core/features";
import type { Vec3 } from "../src/core/geometry";
import { mirrorFeatures } from "../src/core/mirror";
import { localSize, localToWorld, makePart, partWorldBox, type BoardPart } from "../src/core/model";
import { shapeWithPoints } from "../src/core/partEdit";
import { resizePart } from "../src/core/reshape";
import { initShapes, solidVolume } from "../src/core/shape";
import { featureOps } from "../src/core/steps";
import { defaultTools } from "../src/core/tools";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";

beforeAll(async () => {
  await initShapes();
});

const board = (): BoardPart => makePart("board-1x6", { length: inches(24) }) as BoardPart;
const corners = (d: Vec3): ShapePoint[] => boxCorners(d).map((v, corner) => ({ v, corner }));
const moved = (pts: ShapePoint[], i: number, v: Vec3): ShapePoint[] => pts.map((p, k) => (k === i ? { ...p, v } : p));

describe("hull of a part's points", () => {
  it("a plain box has six faces, twelve edges and eight corners", () => {
    const h = hullOf(boxCorners([100, 20, 50]))!;
    expect(h.faces).toHaveLength(6);
    expect(h.edges).toHaveLength(12);
    expect(h.corners).toHaveLength(8);
    expect(facetPlanes(boxCorners([100, 20, 50]), [100, 20, 50])).toEqual([]);
  });

  it("dropping one top corner folds the top along a diagonal: one angled face", () => {
    const d: Vec3 = [100, 20, 50];
    const pts = boxCorners(d);
    // Corner 7: End 2, Face 1, Edge 2 (top far corner). Drop it 10.
    pts[7] = [100, 10, 50];
    const planes = facetPlanes(pts, d);
    expect(planes).toHaveLength(1);
    const h = hullOf(pts)!;
    // The top is now two triangles: the old top's three corners, and the slope down to the dropped one.
    expect(h.faces.filter((f) => f.loop.length === 3)).toHaveLength(2);
  });

  it("points on an edge are kept with the edge, in order", () => {
    const d: Vec3 = [100, 20, 50];
    const pts = [...boxCorners(d), [40, 20, 0] as Vec3];
    const h = hullOf(pts)!;
    const e = h.edges.find((x) => x.on.includes(8))!;
    expect(e.on).toEqual([e.a, 8, e.b].sort((a, b) => pts[a][0] - pts[b][0]));
  });

  it("points that enclose nothing have no hull", () => {
    expect(hullOf([[0, 0, 0], [10, 0, 0], [0, 10, 0], [10, 10, 0]])).toBeNull();
  });
});

describe("stored points", () => {
  it("are measured from the nearer side, so they follow an end that moves", () => {
    const d: Vec3 = [100, 20, 50];
    const p = facetPoint([90, 15, 5], d);
    expect(p).toEqual({ at: [10, 5, 5], far: [true, true, false] });
    expect(pointAt(p, [200, 30, 50])).toEqual([190, 25, 5]);
  });

  it("go away when every corner is back", () => {
    const d: Vec3 = [100, 20, 50];
    const fs = withShapePoints([], d, moved(corners(d), 7, [100, 10, 50]), "f");
    expect(fs).toHaveLength(1);
    const back = putBack(shapePoints(fs, d), [7], d);
    expect(isPlainBox(back, d)).toBe(true);
    expect(withShapePoints(fs, d, back, "f")).toEqual([]);
  });

  it("put back drops added points and returns corners", () => {
    const d: Vec3 = [100, 20, 50];
    const pts = [...moved(corners(d), 0, [5, 0, 0]), { v: [50, 20, 0] as Vec3 }];
    const back = putBack(pts, [0, 8], d);
    expect(back).toHaveLength(8);
    expect(back[0].v).toEqual([0, 0, 0]);
  });
});

describe("the cut it makes", () => {
  const b = board();
  const d = localSize(b);
  const [L, T, W] = d;

  it("dropping the two top corners at one end by the thickness, with points where the slope starts, makes a 45° end", () => {
    // Points on the two top long edges, T back from End 2.
    const pts: ShapePoint[] = [...corners(d), { v: [L - T, T, 0] }, { v: [L - T, T, W] }];
    // Top corners at End 2: corner 3 (x, y) and corner 7 (x, y, z).
    const sel = [3, 7];
    const m = movePoints(
      pts.map((p) => p.v),
      sel,
      1,
      -T + 2,
      d,
      { grid: 4, reach: 6 },
    );
    expect(m.snap).toBe("angle");
    expect(m.delta).toBe(-T);
    expect(m.angle).toBeCloseTo(45, 5);
    const fs = withShapePoints([], d, pts.map((p, i) => ({ ...p, v: m.pts[i] })), "f");
    const f = fs[0] as Facets;
    expect(cuttersFor(f, d)).toHaveLength(1);
    // The wood taken off is a triangular prism: T × T / 2 × W.
    const full = solidVolume(d)!;
    const cut = solidVolume(d, fs)!;
    expect(full - cut).toBeCloseTo((T * T * W) / 2 / 64 ** 3, 3);
    expect(describeFeature(f, d)).toBe("1 angled face from moved corners (2 added points)");
    expect(featureIssues(f, d)).toEqual([]);
  });

  it("a straight slope is a saw cut in the plan; a corner taken down is planed to the lines", () => {
    const pts: ShapePoint[] = [...corners(d), { v: [L - T, T, 0] }, { v: [L - T, T, W] }];
    pts[3] = { ...pts[3], v: [L, 0, 0] };
    pts[7] = { ...pts[7], v: [L, 0, W] };
    const fs = withShapePoints([], d, pts, "f");
    const ops = featureOps(fs[0], d, getStock(b.stockId), defaultTools());
    expect(ops).toHaveLength(1);
    expect(ops[0].label).toMatch(/saw straight through the width/);
    expect(ops[0].status).toBe("ok");

    const one = moved(corners(d), 7, [L, T - 16, W]);
    const ops2 = featureOps(withShapePoints([], d, one, "g")[0], d, getStock(b.stockId), defaultTools());
    expect(ops2[0].label).toMatch(/take the corner down/);
    expect(ops2[0].status).toBe("ok");
  });

  it("snaps to lining up with other points, and to the grid", () => {
    const pts = boxCorners(d);
    pts.push([L / 2, T, 0]);
    const m = movePoints(pts, [8], 0, L / 2 + 30 - L / 2, d, { grid: 4, reach: 3, angles: false });
    expect(m.snap).toBe("grid");
    expect(m.delta % 4).toBe(0);
    const m2 = movePoints(pts, [8], 0, L / 2 - 2, d, { grid: 4, reach: 3, angles: false });
    expect(m2.snap).toBe("inline");
    expect(m2.pts[8][0]).toBe(L);
  });

  it("the angle is the face's tilt from square to the move", () => {
    const pts = boxCorners([100, 100, 100]);
    pts[7] = [100, 50, 100];
    expect(moveAngle(pts, [7], 1, [100, 100, 100])).toBeGreaterThan(0);
    // Moving a point inside the shape makes no angled face.
    const inside = [...boxCorners([100, 100, 100]), [50, 50, 50] as Vec3];
    expect(moveAngle(inside, [8], 1, [100, 100, 100])).toBeNull();
  });
});

describe("shaping a part", () => {
  it("moved corners stay moved when the part gets longer at that end", () => {
    const b = board();
    const d = localSize(b);
    const s = shapeWithPoints(b, moved(corners(d), 7, [d[0], d[1] - 8, d[2]]), "f");
    const longer = resizePart(s, 0, true, s.length + 64);
    const pts = shapePoints(longer.features, localSize(longer));
    expect(pts[7].v).toEqual([longer.length, d[1] - 8, d[2]]);
    // And when End 1 moves, they stay where they were in the room.
    const w = localToWorld(longer, pts[7].v);
    const shorter = resizePart(longer, 0, false, longer.length - 64);
    const p2 = shapePoints(shorter.features, localSize(shorter));
    expect(localToWorld(shorter, p2[7].v)).toEqual(w);
  });

  it("pulling a corner past the end makes the part longer, with everything else where it was", () => {
    const b = board();
    const d = localSize(b);
    const before = partWorldBox(b);
    const s = shapeWithPoints(b, moved(corners(d), 0, [-64, 0, 0]), "f");
    expect(s.length).toBe(b.length + 64);
    const pts = shapePoints(s.features, localSize(s));
    // Corner 1 (End 2 bottom) hasn't moved in the room.
    expect(localToWorld(s, pts[1].v)).toEqual(localToWorld(b, [d[0], 0, 0]));
    expect(partWorldBox(s).max).toEqual(before.max);
  });

  it("a point can't go above the board's thickness", () => {
    const d: Vec3 = [100, 20, 50];
    const r = placePoints([...boxCorners(d), [50, 40, 0]], d);
    expect(r.pts[8]).toEqual([50, 20, 0]);
  });

  it("mirroring flips which side points are measured from", () => {
    const d: Vec3 = [100, 20, 50];
    const fs = withShapePoints([], d, moved(corners(d), 7, [100, 10, 50]), "f");
    const m = mirrorFeatures(fs, [0], d)!;
    const pts = shapePoints(m, d);
    // Corner 7 (End 2) is now measured from End 1: it's corner 6.
    const p = pts.find((x) => x.corner === 6)!;
    expect(p.v).toEqual([0, 10, 50]);
  });

  it("the store shapes the part in one undo step", () => {
    const st = useStore.getState();
    st.newProject();
    useStore.getState().addPart("board-1x6", { length: inches(24) });
    const part = useStore.getState().project.parts[0] as BoardPart;
    const id = part.id;
    const d = localSize(part);
    useStore.getState().setShapePoints(id, moved(corners(d), 7, [d[0], 0, d[2]]));
    const after = useStore.getState().project.parts.find((p) => p.id === id)!;
    expect(after.features?.[0].type).toBe("facets");
    useStore.getState().undo();
    expect(useStore.getState().project.parts.find((p) => p.id === id)!.features).toBeUndefined();
  });
});

describe("dragging in the part editor", () => {
  const d: Vec3 = [1536, 48, 352];
  const [L, T, W] = d;

  it("a corner pulled down stops at the bottom of the board, and says how far it really went", () => {
    const m = movePoints(boxCorners(d), [7], 1, -200, d, { grid: 4, reach: 6 });
    expect(m.delta).toBe(-T);
    expect(m.pts[7]).toEqual([L, 0, W]);
    // Up is out of the board: it doesn't move at all.
    expect(movePoints(boxCorners(d), [7], 1, 30, d, { grid: 4, reach: 6 }).delta).toBe(0);
    // Free (Alt) is held to the board too.
    expect(movePoints(boxCorners(d), [7], 1, -200, d, { grid: 4, reach: 6, free: true }).delta).toBe(-T);
  });

  it("half way through the thickness snaps and says Middle", () => {
    const m = movePoints(boxCorners(d), [7], 1, -T / 2 + 2, d, { grid: 4, reach: 4, angles: false });
    expect(m.snap).toBe("middle");
    expect(m.pts[7][1]).toBe(T / 2);
  });

  it("an angled face pushed in slides square to itself and keeps its slope", () => {
    // The 45° end from moving the top end edge in by the thickness.
    const pts = boxCorners(d);
    pts[3] = [L - T, T, 0];
    pts[7] = [L - T, T, W];
    const h = hullOf(pts)!;
    const face = h.faces.findIndex((f) => !onBoxSide(f, d));
    expect(face).toBeGreaterThanOrEqual(0);
    // 16 in along the edges, snapped to the 1/16" grid (4 ticks).
    const r = moveFace(pts, h, face, -16 / Math.SQRT2 + 0.7, d, { step: 4 });
    expect(r.slide).toBeCloseTo(-16);
    // Typed: 16 along the edges exactly.
    expect(moveFace(pts, h, face, -16, d, { slide: true }).pts).toEqual(r.pts);
    // Every point of the face moved along the length the same amount: still 45°.
    const slid = [1, 3, 5, 7].map((i) => L - r.pts[i][0]);
    expect(slid[0]).toBe(16);
    expect(slid[1]).toBe(T + 16);
    expect(slid[2]).toBe(16);
    expect(slid[3]).toBe(T + 16);
    expect([1, 3, 5, 7].map((i) => r.pts[i][1])).toEqual([0, T, 0, T]);
    const planes = facetPlanes(r.pts, d);
    expect(planes).toHaveLength(1);
    expect(tiltFrom(planes[0].n, 0)).toBeCloseTo(45, 1);
    // Pulled out it stops where the bevel would leave the board (the end can't get longer than the box holds here: it grows).
    const out = moveFace(pts, h, face, 1000, d);
    expect(out.pts[3][1]).toBe(T);
    expect(out.pts.every((p) => p[1] >= 0 && p[1] <= T)).toBe(true);
  });

  it("an angled face can't be pushed in past the corners behind it", () => {
    const pts = boxCorners(d);
    pts[3] = [L - T, T, 0];
    pts[7] = [L - T, T, W];
    const h = hullOf(pts)!;
    const face = h.faces.findIndex((f) => !onBoxSide(f, d));
    const r = moveFace(pts, h, face, -100000, d);
    expect(r.delta).toBeGreaterThan(-100000);
    expect(hullOf(r.pts)).not.toBeNull();
    expect(r.pts.every((p) => p[0] >= 0)).toBe(true);
  });

  it("a point added on an edge snaps to its middle, or to the grid from the nearer corner", () => {
    const pts = boxCorners([100, 48, 352]);
    // Edge from corner 2 (0,T,0) to corner 3 (100,T,0).
    expect(snapOnEdge(pts, 2, 3, 52, 8, 4)).toEqual({ v: [50, 48, 0], label: "Middle" });
    expect(snapOnEdge(pts, 2, 3, 17, 8, 2).v).toEqual([16, 48, 0]);
    // Near the far corner the grid counts from it: 100 - 16.
    expect(snapOnEdge(pts, 2, 3, 85, 8, 2).v).toEqual([84, 48, 0]);
  });

  it("a point on a face lands on the face, lined up with the board's middle", () => {
    const pts = boxCorners(d);
    const h = hullOf(pts)!;
    const top = h.faces.findIndex((f) => f.n[1] > 0);
    const r = snapOnShapeFace([L / 2 + 3, T, 101], h.faces[top], pts, d, 16, 6);
    expect(r.v).toEqual([L / 2, T, 96]);
    expect(r.label).toBe("Middle");
  });

  it("a ray from the eye finds the face it enters through", () => {
    const pts = boxCorners(d);
    const h = hullOf(pts)!;
    const hit = rayEnters(h, [L / 2, 1000, W / 2], [0, -1, 0])!;
    expect(h.faces[hit.face].n[1]).toBeGreaterThan(0);
    expect(hit.t).toBeCloseTo(1000 - T);
    // Pointing away misses.
    expect(rayEnters(h, [L / 2, 1000, W / 2], [0, 1, 0])).toBeNull();
    // Passing beside misses.
    expect(rayEnters(h, [L + 50, 1000, W / 2], [0, -1, 0])).toBeNull();
  });
});
