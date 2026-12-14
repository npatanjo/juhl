import { describe, expect, it } from "vitest";
import { qFromAngles, qFromAxisAngle, qmul, qrot, qSame, qToAngles, quarterTurnOf, mat3ToQuat } from "../src/core/frame";
import { quarterTurn } from "../src/core/geometry";
import { localToWorld, makePart, normalizePart, partWorldBox, worldToLocal } from "../src/core/model";
import { inches } from "../src/core/units";

describe("quaternions", () => {
  it("round-trips angles", () => {
    for (const a of [
      { turn: 30, tilt: 0, lean: 0 },
      { turn: 0, tilt: 12.5, lean: 0 },
      { turn: -45, tilt: 10, lean: 5 },
    ]) {
      expect(qToAngles(qFromAngles(a))).toEqual(a);
    }
  });
  it("rotates vectors", () => {
    const q = qFromAxisAngle([0, 1, 0], 90);
    const v = qrot(q, [1, 0, 0]);
    expect(v[0]).toBeCloseTo(0);
    expect(v[2]).toBeCloseTo(-1);
  });
  it("spots quarter turns and matches the exact matrices", () => {
    for (const ax of [0, 1, 2] as const) {
      const axis: [number, number, number] = [0, 0, 0];
      axis[ax] = 1;
      expect(quarterTurnOf(qFromAxisAngle(axis, 90))).toEqual(quarterTurn(ax));
      expect(qSame(mat3ToQuat(quarterTurn(ax)), qFromAxisAngle(axis, 90))).toBe(true);
    }
    expect(quarterTurnOf(qFromAxisAngle([0, 1, 0], 30))).toBeNull();
    expect(quarterTurnOf(qmul(qFromAxisAngle([0, 1, 0], 30), qFromAxisAngle([0, 1, 0], 60)))).toEqual(quarterTurn(1));
  });
});

describe("parts at an angle", () => {
  it("maps local points to the world and back", () => {
    const p = { ...makePart("board-2x4", { length: inches(30), pos: [inches(5), 0, inches(2)] }), frame: qFromAxisAngle([0, 1, 0], 30) };
    for (const v of [
      [0, 0, 0],
      [inches(30), inches(1.5), inches(3.5)],
      [inches(10), 3, 7],
    ] as [number, number, number][]) {
      const back = worldToLocal(p, localToWorld(p, v));
      back.forEach((x, i) => expect(x).toBeCloseTo(v[i], 6));
    }
    const box = partWorldBox(p);
    expect(box.max[1] - box.min[1]).toBeCloseTo(inches(1.5));
    expect(box.max[0] - box.min[0]).toBeGreaterThan(inches(25));
  });
  it("folds whole quarter turns back into an exact orientation", () => {
    const p = { ...makePart("board-2x4", { length: inches(30), pos: [inches(5), 0, inches(2)] }), frame: qFromAxisAngle([0, 0, 1], 90) };
    const before = partWorldBox(p);
    const n = normalizePart(p);
    expect(n.frame).toBeUndefined();
    expect(n.rot).toEqual(quarterTurn(2));
    const after = partWorldBox(n);
    for (let i = 0; i < 3; i++) {
      expect(after.min[i]).toBeCloseTo(before.min[i], 6);
      expect(after.max[i]).toBeCloseTo(before.max[i], 6);
    }
  });
});
