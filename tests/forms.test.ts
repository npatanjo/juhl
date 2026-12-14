import { beforeAll, describe, expect, it } from "vitest";
import {
  bakeForm,
  cleanForm,
  defaultBent,
  defaultCushion,
  defaultTube,
  defaultTurned,
  formDims,
  nativeSize,
  tubeRun,
  type Form,
  type TubeForm,
  type TurnedForm,
} from "../src/core/forms";
import { formSolid } from "../src/core/formSolid";
import { initShapes, manifoldLib } from "../src/core/shape";
import { inches } from "../src/core/units";
import type { Vec3 } from "../src/core/geometry";

beforeAll(async () => {
  await initShapes();
});

function solidOf(form: Form, length: number, width: number) {
  const d = formDims(form, length, width);
  const s = formSolid(manifoldLib()!, form, d)!;
  const bb = s.boundingBox();
  const out = { volume: s.volume(), min: [...bb.min], max: [...bb.max], d: d.map((x) => x / 64) };
  s.delete();
  return out;
}

const cyl = (h: number, r: number): TurnedForm => ({
  kind: "turned",
  profile: [
    { x: 0, r: inches(r), sharp: true },
    { x: inches(h), r: inches(r), sharp: true },
  ],
});

describe("turned pieces", () => {
  it("spins a profile round the length, centered in the part", () => {
    const s = solidOf(cyl(10, 1), inches(10), inches(2));
    expect(s.volume / (Math.PI * 10)).toBeCloseTo(1, 1);
    expect(s.min[0]).toBeCloseTo(0, 3);
    expect(s.max[0]).toBeCloseTo(10, 3);
    expect(s.min[1]).toBeCloseTo(0, 2);
    expect(s.max[2]).toBeCloseTo(2, 2);
  });

  it("stretches with the part's length and width", () => {
    const s = solidOf(cyl(10, 1), inches(5), inches(4));
    expect(s.volume).toBeCloseTo(Math.PI * 4 * 5, 0);
  });

  it("hollows a thrown pot with a closed bottom", () => {
    const pot: TurnedForm = { ...cyl(6, 3), wall: inches(1 / 4), base: inches(1 / 2) };
    const s = solidOf(pot, inches(6), inches(6));
    const solid = Math.PI * 9 * 6;
    const cavity = Math.PI * 2.75 ** 2 * 5.5;
    expect(s.volume / (solid - cavity)).toBeCloseTo(1, 1);
  });

  it("opens both ends of a shade", () => {
    const shade: TurnedForm = { ...cyl(10, 8), wall: inches(1 / 16), openBottom: true };
    const s = solidOf(shade, inches(10), inches(16));
    expect(s.volume).toBeCloseTo(Math.PI * (64 - (8 - 1 / 16) ** 2) * 10, 0);
  });

  it("bores a cord hole", () => {
    const s = solidOf({ ...cyl(10, 1), bore: inches(3 / 8) }, inches(10), inches(2));
    expect(s.volume / (Math.PI * (1 - (3 / 16) ** 2) * 10)).toBeCloseTo(1, 1);
  });

  it("knows its native size from the profile", () => {
    const f = defaultTurned("clay");
    const [h, d] = nativeSize(f);
    expect(h).toBe(inches(10));
    // the smooth curve bulges a little past the widest point
    expect(d / 64).toBeGreaterThan(7.2);
    expect(d / 64).toBeLessThan(7.4);
    // baking at native size changes nothing
    expect(bakeForm(f, h, d)).toEqual(f);
  });
});

describe("tubes", () => {
  it("lays out straights and bends", () => {
    const f: TubeForm = { kind: "tube", od: inches(1), wall: inches(1 / 16), bend: inches(2), path: [[0, 0, 0], [inches(10), 0, 0], [inches(10), inches(10), 0]] };
    const r = tubeRun(f);
    expect(r.bends).toHaveLength(1);
    expect(r.bends[0].angle).toBeCloseTo(90, 5);
    // 8 + 8 straight plus a quarter circle of radius 2
    expect(r.length / 64).toBeCloseTo(16 + Math.PI, 3);
  });

  it("makes a solid that fits the part's box", () => {
    const f = defaultTube("u");
    const [L, , W] = nativeSize(f);
    const s = solidOf(f, L, W);
    for (let i = 0; i < 3; i++) {
      expect(s.min[i]).toBeGreaterThan(-0.02);
      expect(s.max[i]).toBeLessThan(s.d[i] + 0.02);
    }
    // about the tube's centerline length times its area
    const area = Math.PI * 0.4375 ** 2;
    expect(s.volume / area).toBeCloseTo(tubeRun(bakeForm(f, L, W) as TubeForm).length / 64, -1);
  });

  it("loops", () => {
    const f = defaultTube("loop");
    expect(tubeRun(f).bends).toHaveLength(4);
  });
});

describe("bent shells, cushions and hardware", () => {
  it("sweeps a bent shell across the width", () => {
    const f = defaultBent("arc");
    const [L, T] = nativeSize(f);
    const s = solidOf(f, L, inches(12));
    expect(s.max[2]).toBeCloseTo(12, 2);
    expect(s.max[1]).toBeLessThan(T / 64 + 0.05);
    expect(s.volume).toBeGreaterThan(20 * 0.75 * 12 * 0.95);
  });

  it("builds a crowned, tufted cushion inside its box", () => {
    const f = { ...defaultCushion(), tufts: [2, 3] as [number, number] };
    const s = solidOf(f, inches(22), inches(22));
    expect(s.max[1]).toBeLessThan(4.5 + 0.05);
    expect(s.max[1]).toBeGreaterThan(4.1);
    expect(s.volume).toBeGreaterThan(22 * 22 * 4 * 0.8);
  });

  it("builds hardware inside its box", () => {
    for (const f of [
      { kind: "hardware", model: "swivel-base", arms: 4 },
      { kind: "hardware", model: "lamp-kit" },
      { kind: "hardware", model: "wall-standard" },
      { kind: "hardware", model: "shelf-bracket" },
    ] as Form[]) {
      const s = solidOf(f, inches(10), inches(20));
      expect(s.volume).toBeGreaterThan(0);
      expect(s.min[0]).toBeGreaterThan(-0.05);
      expect(s.max[0]).toBeLessThan(10.05);
      for (let i = 1; i < 3; i++) {
        expect(s.min[i]).toBeGreaterThan(-0.05);
        expect(s.max[i]).toBeLessThan(s.d[i] + 0.05);
      }
    }
  });
});

describe("reading forms from files", () => {
  it("keeps good forms and drops broken ones", () => {
    expect(cleanForm(defaultTube())).toEqual(defaultTube());
    expect(cleanForm({ kind: "turned", profile: [{ x: 1.5, r: 2 }] })).toBeNull();
    expect(cleanForm({ kind: "nope" })).toBeNull();
    const path: Vec3[] = [[0, 0, 0], [64, 0, 0]];
    expect(cleanForm({ kind: "tube", od: 56, wall: 4, bend: 128, path })).toMatchObject({ kind: "tube" });
  });
});
