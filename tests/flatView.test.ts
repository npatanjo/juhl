import { describe, expect, it } from "vitest";
import {
  extentsIn,
  faceFlat,
  fromPlane,
  gridLabel,
  gridStep,
  nearestFlat,
  rightOf,
  rollFlat,
  standardFlat,
  toPlane,
  turnFlat,
} from "../src/core/flatView";
import type { Vec3 } from "../src/core/geometry";

const close = (a: Vec3, b: Vec3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 9));

describe("2D views", () => {
  it("standard views look the way their names say, with sensible up", () => {
    close(rightOf(standardFlat("front")), [1, 0, 0]);
    close(rightOf(standardFlat("right")), [0, 0, -1]);
    close(rightOf(standardFlat("left")), [0, 0, 1]);
    close(rightOf(standardFlat("back")), [-1, 0, 0]);
    // Top: front edge at the bottom of the screen, left to right as from the front.
    close(rightOf(standardFlat("top")), [1, 0, 0]);
    close(standardFlat("top").up, [0, 0, -1]);
    // Bottom: front edge at the top.
    close(rightOf(standardFlat("bottom")), [1, 0, 0]);
  });

  it("nearest view picks the closest side", () => {
    expect(nearestFlat([0.75, 0.6, 1]).id).toBe("front");
    expect(nearestFlat([0.2, 0.9, 0.3]).id).toBe("top");
    expect(nearestFlat([-1, 0.1, 0.2]).id).toBe("left");
  });

  it("turns a quarter at a time and comes back where it started", () => {
    let v = standardFlat("front");
    v = turnFlat(v, 1, 0);
    expect(v.id).toBe("right");
    v = turnFlat(v, 1, 0);
    expect(v.id).toBe("back");
    v = turnFlat(v, 1, 0);
    expect(v.id).toBe("left");
    v = turnFlat(v, 1, 0);
    expect(v.id).toBe("front");
    expect(turnFlat(standardFlat("front"), 0, 1).id).toBe("top");
    expect(turnFlat(standardFlat("front"), 0, -1).id).toBe("bottom");
    // Not over the top.
    expect(turnFlat(standardFlat("top"), 0, 1).id).toBe("top");
    expect(turnFlat(standardFlat("top"), 0, -1).id).toBe("front");
  });

  it("rolls in its own plane", () => {
    const v = rollFlat(standardFlat("front"), 1);
    close(v.up, [1, 0, 0]);
    close(rollFlat(v, 3).up, [0, 1, 0]);
  });

  it("looks at a raked leg's face square to the leg, grid from its corner", () => {
    // A leg leaning back 10° about x: its length runs up and back.
    const a = (10 * Math.PI) / 180;
    const len: Vec3 = [0, Math.cos(a), -Math.sin(a)];
    const thick: Vec3 = [1, 0, 0];
    const width: Vec3 = [0, Math.sin(a), Math.cos(a)];
    const corners: Vec3[] = [];
    for (const l of [0, 1600]) for (const t of [0, 80]) for (const w of [0, 112])
      corners.push([0, 1, 2].map((i) => 64 + len[i] * l + thick[i] * t + width[i] * w) as Vec3);
    // Looking at its outside face (toward -x).
    const v = faceFlat([-1, 0, 0], [len, thick, width], corners, "Leg, face", "leg");
    close(v.dir, [-1, 0, 0]);
    // The leg runs straight up the screen, even though it leans.
    close(v.up, len);
    const ext = extentsIn(v, corners)!;
    expect(ext.v[1] - ext.v[0]).toBeCloseTo(1600, 6);
    expect(ext.u[1] - ext.u[0]).toBeCloseTo(112, 6);
    // The grid starts at the face's lower left corner, on the face.
    const o = toPlane(v, v.origin!);
    expect(o[0]).toBeCloseTo(ext.u[0], 6);
    expect(o[1]).toBeCloseTo(ext.v[0], 6);
    expect(o[2]).toBeCloseTo(ext.w[1], 6);
    expect(v.partId).toBe("leg");
  });

  it("a face turned up gets the back of the board at the top of the screen", () => {
    const v = faceFlat([0, 1, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [], "Shelf, face");
    close(v.up, [0, 0, -1]);
  });

  it("an angled face with none of the part's directions in it still gets an up", () => {
    const n: Vec3 = [0, Math.SQRT1_2, Math.SQRT1_2];
    const v = faceFlat(n, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [], "Miter");
    expect(Math.abs(v.up[0] * n[0] + v.up[1] * n[1] + v.up[2] * n[2])).toBeLessThan(1e-9);
    expect(Math.hypot(...v.up)).toBeCloseTo(1, 9);
    // x lies in the face, so it's the board's length going across: up is the other in-face direction.
    close(v.up, [0, Math.SQRT1_2, -Math.SQRT1_2]);
  });

  it("plane coordinates go both ways", () => {
    const v = standardFlat("right");
    const p: Vec3 = [3, 5, 7];
    close(fromPlane(v, toPlane(v, p)), p);
  });

  it("grid steps open up as you zoom out, and never pop", () => {
    expect(gridStep(400)).toMatchObject({ minor: 1 / 16, major: 1 });
    expect(gridStep(200)).toMatchObject({ fine: 1 / 16, minor: 1 / 8, major: 1 });
    expect(gridStep(80).minor).toBe(1 / 4);
    expect(gridStep(10).minor).toBe(3);
    expect(gridStep(10).major).toBe(12);
    expect(gridStep(1).minor).toBe(48);
    // Lines fade in as they open up, and are fully there when they take over as minor lines.
    for (let px = 2; px < 600; px *= 1.01) {
      const a = gridStep(px);
      const b = gridStep(px * 1.01);
      const strength = (g: ReturnType<typeof gridStep>, step: number) =>
        Number.isInteger(+(step / g.minor).toFixed(6)) ? 1 : Number.isInteger(+(step / g.fine).toFixed(6)) ? g.fade : 0;
      for (const step of [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 3, 6, 12])
        expect(Math.abs(strength(a, step) - strength(b, step))).toBeLessThan(0.05);
    }
    expect(gridLabel(1 / 16)).toBe('1/16"');
    expect(gridLabel(1)).toBe('1"');
    expect(gridLabel(12)).toBe("1'");
    expect(gridLabel(48)).toBe("4'");
  });
});
