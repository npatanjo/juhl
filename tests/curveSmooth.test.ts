/** Smooth drag and Smooth curve for turned profiles and bent curves (the shape editor). */
import { describe, expect, it } from "vitest";
import { fairSamples, smoothCurve } from "../src/core/forms";
import { fairCurve, softMove, type CurvePoint } from "../src/core/madeEdit";

const line = (n: number): CurvePoint[] => Array.from({ length: n }, (_, i) => ({ a: i * 64, b: 128 }));
/** Largest change in direction between neighboring segments (radians): smaller is smoother. */
function worstKink(p: CurvePoint[]): number {
  let worst = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const a1 = Math.atan2(p[i].b - p[i - 1].b, p[i].a - p[i - 1].a);
    const a2 = Math.atan2(p[i + 1].b - p[i].b, p[i + 1].a - p[i].a);
    worst = Math.max(worst, Math.abs(a2 - a1));
  }
  return worst;
}

describe("smooth drag", () => {
  it("brings the neighbors part of the way, less the farther they are", () => {
    const out = softMove(line(7), 3, 192, 128 + 64, true);
    expect(out.map((p) => p.b)).toEqual([128, 128 + Math.round(64 * 0.15), 128 + 32, 192, 128 + 32, 128 + Math.round(64 * 0.15), 128]);
    // The dragged dot lands exactly where it was put.
    expect(out[3]).toMatchObject({ a: 192, b: 192 });
  });

  it("leaves the ends and sharp corners where they are, and doesn't reach past a corner", () => {
    const pts = line(7);
    pts[2] = { ...pts[2], sharp: true };
    const out = softMove(pts, 4, 256, 256, true);
    expect(out[0]).toEqual(pts[0]);
    expect(out[6]).toEqual(pts[6]);
    expect(out[2]).toEqual(pts[2]);
    expect(out[3].b).toBeGreaterThan(128);
  });

  it("is a gentler kink than moving one dot alone", () => {
    const pts = line(7);
    const alone = pts.map((p, i) => (i === 3 ? { ...p, b: 256 } : p));
    expect(worstKink(softMove(pts, 3, 192, 256, true))).toBeLessThan(worstKink(alone));
  });

  it("keeps a turned profile in order and off the center line", () => {
    const out = softMove(line(5), 2, 128, -200, true);
    for (let i = 1; i < out.length; i++) expect(out[i].a).toBeGreaterThanOrEqual(out[i - 1].a);
    for (const p of out) expect(p.b).toBeGreaterThanOrEqual(0);
  });
});

describe("smooth curve", () => {
  it("evens out a bump without moving the ends", () => {
    const pts = line(7).map((p, i) => (i === 3 ? { ...p, b: 256 } : p));
    const out = fairCurve(pts, true);
    expect(worstKink(out)).toBeLessThan(worstKink(pts));
    expect(out[0]).toEqual(pts[0]);
    expect(out[6]).toEqual(pts[6]);
  });

  it("doesn't shrink a round shape much (a turned bulb keeps its girth)", () => {
    const bulb: CurvePoint[] = Array.from({ length: 9 }, (_, i) => ({ a: i * 64, b: Math.round(64 + 192 * Math.sin((Math.PI * i) / 8)) }));
    const out = fairCurve(bulb, true);
    expect(Math.max(...out.map((p) => p.b))).toBeGreaterThan(0.95 * Math.max(...bulb.map((p) => p.b)));
  });

  it("only touches the picked dot and the two either side", () => {
    const pts = line(9).map((p, i) => ({ ...p, b: i % 2 ? 200 : 128 }));
    const out = fairCurve(pts, false, 4);
    for (const i of [0, 1, 7, 8]) expect(out[i]).toEqual(pts[i]);
  });

  it("keeps whole ticks", () => {
    const pts = line(6).map((p, i) => ({ ...p, b: 100 + i * i * 7 }));
    for (const p of fairCurve(pts, false)) expect(Number.isInteger(p.a) && Number.isInteger(p.b)).toBe(true);
  });
});

describe("curves for solids are sampled by how much they bend", () => {
  const pts: CurvePoint[] = [
    { a: 0, b: 300, sharp: true },
    { a: 120, b: 420 },
    { a: 400, b: 180 },
    { a: 640, b: 60 },
    { a: 660, b: 60, sharp: true },
  ];
  const worstTurn = (s: [number, number][]) => {
    let m = 0;
    for (let i = 1; i < s.length - 1; i++) {
      const a = Math.atan2(s[i][1] - s[i - 1][1], s[i][0] - s[i - 1][0]);
      const b = Math.atan2(s[i + 1][1] - s[i][1], s[i + 1][0] - s[i][0]);
      let d = Math.abs(a - b);
      if (d > Math.PI) d = 2 * Math.PI - d;
      m = Math.max(m, d);
    }
    return (m * 180) / Math.PI;
  };

  it("keeps the turn between samples small, and every dot", () => {
    const s = fairSamples(pts, 1.5);
    // Chords turn a little more than the curve does, and up to half again where a sliver before a dot was dropped.
    expect(worstTurn(s)).toBeLessThan(1.5 * 2.2);
    for (const p of pts) expect(s.some(([a, b]) => a === p.a && b === p.b)).toBe(true);
  });

  it("is smoother than the old fixed count per span, without many more points", () => {
    const s = fairSamples(pts, 1.5);
    const old = smoothCurve(pts, 12);
    expect(worstTurn(s)).toBeLessThan(worstTurn(old));
    expect(s.length).toBeLessThan(old.length * 3);
  });
});

describe("fine display meshes", () => {
  it("are finer than the regular mesh, and kept apart from it", async () => {
    const { initShapes, partMeshData, hasMeshData } = await import("../src/core/shape");
    const { defaultTurned } = await import("../src/core/forms");
    await initShapes();
    const form = defaultTurned("wood");
    const dims: [number, number, number] = [640, 192, 192];
    const key = "fine-test";
    const full = partMeshData(key, dims, [], [], form)!;
    expect(hasMeshData(key, "view")).toBe(false);
    const view = partMeshData(key, dims, [], [], form, "view")!;
    expect(hasMeshData(key, "view")).toBe(true);
    expect(view.triangles).toBeGreaterThan(full.triangles * 2);
  });
});

import { fairPath, fairSketch } from "../src/core/madeEdit";
import { printProfile, PRINT_TURN_DEG, profileTemplates } from "../src/core/profileTemplates";
import type { TurnedForm } from "../src/core/forms";
import type { Vec3 } from "../src/core/geometry";

describe("smooth for tubes and sketches", () => {
  it("evens out a tube path, keeping an open path's ends", () => {
    const path: Vec3[] = [
      [0, 0, 0],
      [640, 0, 0],
      [700, 400, 0],
      [1280, 0, 0],
      [1920, 0, 0],
    ];
    const out = fairPath(path, false);
    expect(out[0]).toEqual(path[0]);
    expect(out[4]).toEqual(path[4]);
    expect(out[2][1]).toBeLessThan(400);
    for (const p of out) for (const x of p) expect(Number.isInteger(x)).toBe(true);
  });

  it("moves only a sketch's round points", () => {
    const pts = [
      { u: 0, v: 0 },
      { u: 640, v: 0 },
      { u: 700, v: 500, round: true },
      { u: 0, v: 640 },
    ];
    const out = fairSketch(pts);
    expect(out[0]).toEqual(pts[0]);
    expect(out[1]).toEqual(pts[1]);
    expect(out[3]).toEqual(pts[3]);
    expect(out[2]).not.toEqual(pts[2]);
  });
});

describe("3D print resolution", () => {
  const vase: TurnedForm = {
    kind: "turned",
    profile: [
      { x: 0, r: 192 },
      { x: 256, r: 320 },
      { x: 512, r: 160 },
      { x: 640, r: 128, sharp: true },
      { x: 768, r: 224 },
    ],
  };
  it("samples the curve finely: small turns between points", () => {
    const s = printProfile(vase);
    let worst = 0;
    for (let i = 1; i < s.length - 1; i++) {
      if (s[i][0] === 640) continue; // the sharp corner
      const a1 = Math.atan2(s[i][1] - s[i - 1][1], s[i][0] - s[i - 1][0]);
      const a2 = Math.atan2(s[i + 1][1] - s[i][1], s[i + 1][0] - s[i][0]);
      worst = Math.max(worst, Math.abs(a2 - a1));
    }
    expect((worst * 180) / Math.PI).toBeLessThan(PRINT_TURN_DEG * 3);
    // Far more points than the 3D view uses.
    expect(s.length).toBeGreaterThan(300);
    // The sharp point is kept exactly.
    expect(s.some(([x, r]) => x === 640 && r === 128)).toBe(true);
  });
  it("the outside rib uses that fine edge", () => {
    const rib = profileTemplates(vase).pieces[0];
    expect(rib.outline.length).toBeGreaterThan(300);
  });
});
