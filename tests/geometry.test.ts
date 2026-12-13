import { describe, expect, it } from "vitest";
import { IDENTITY, findContact, isOrientation, mul, quarterTurn, rotatedSize, snapToFaces, worldAxisOf } from "../src/core/geometry";

describe("orientation", () => {
  it("four quarter turns is identity", () => {
    for (const ax of [0, 1, 2] as const) expect(quarterTurn(ax, 4)).toEqual(IDENTITY);
  });
  it("generates all 24 orientations", () => {
    const seen = new Set<string>();
    const queue = [IDENTITY];
    while (queue.length) {
      const m = queue.pop()!;
      const k = m.join(",");
      if (seen.has(k)) continue;
      seen.add(k);
      expect(isOrientation(m)).toBe(true);
      for (const ax of [0, 1, 2] as const) queue.push(mul(quarterTurn(ax), m));
    }
    expect(seen.size).toBe(24);
  });
  it("standing a board up swaps its sizes", () => {
    // Rotate about Z: length (x) becomes vertical (y)
    const m = quarterTurn(2);
    expect(rotatedSize(m, [96, 3, 7])).toEqual([3, 96, 7]);
    expect(worldAxisOf(m, 0)).toEqual({ axis: 1, sign: 1 });
  });
});

describe("contacts", () => {
  it("finds a shelf sitting on a side", () => {
    const a = { min: [0, 0, 0], max: [10, 1, 10] } as any;
    const b = { min: [2, 1, 2], max: [8, 5, 8] } as any;
    const c = findContact(a, b)!;
    expect(c.axis).toBe(1);
    expect(c.side).toBe(1);
    expect(c.area).toBe(36);
  });
  it("ignores edge-only touches and gaps", () => {
    const a = { min: [0, 0, 0], max: [1, 1, 1] } as any;
    expect(findContact(a, { min: [1, 1, 0], max: [2, 2, 1] } as any)).toBeNull();
    expect(findContact(a, { min: [3, 0, 0], max: [4, 1, 1] } as any)).toBeNull();
  });
});

it("snaps to a nearby face", () => {
  const other = { min: [0, 0, 0], max: [100, 10, 100] } as any;
  const r = snapToFaces([3, 12, 500], [10, 10, 10], [other], 4);
  expect(r.min).toEqual([0, 10, 500]);
  expect(r.snapped).toEqual([true, true, false]);
});
