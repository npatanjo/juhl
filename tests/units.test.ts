import { describe, expect, it } from "vitest";
import { formatLength, inches, parseLength, snap, boardFeet } from "../src/core/units";

describe("parseLength", () => {
  const cases: [string, number | null][] = [
    ["23-5/8", 23.625],
    ["23 5/8", 23.625],
    ['23-5/8"', 23.625],
    ["5/8", 0.625],
    ["23.625", 23.625],
    ["2'", 24],
    ["2' 3-1/2\"", 27.5],
    ["2'-3 1/2", 27.5],
    ["2ft 3in", 27],
    ["30 1/2in", 30.5],
    ["96", 96],
    ["-1/4", -0.25],
    ["abc", null],
    ["", null],
    ["3/0", null],
  ];
  for (const [text, want] of cases)
    it(JSON.stringify(text), () => {
      const got = parseLength(text);
      expect(got).toBe(want === null ? null : inches(want));
    });
  it("rounds decimals to 1/64", () => expect(parseLength("1.01")).toBe(65));
});

describe("formatLength", () => {
  it("formats whole and fractional inches", () => {
    expect(formatLength(inches(23.625))).toBe('23-5/8"');
    expect(formatLength(inches(0.25))).toBe('1/4"');
    expect(formatLength(inches(96))).toBe('96"');
    expect(formatLength(1)).toBe('1/64"');
    expect(formatLength(0)).toBe('0"');
  });
  it("feet and inches", () => {
    expect(formatLength(inches(97.5), { feetAndInches: true })).toBe(`8' 1-1/2"`);
    expect(formatLength(inches(96), { feetAndInches: true })).toBe("8'");
    expect(formatLength(inches(6), { feetAndInches: true })).toBe('6"');
  });
  it("round-trips through parseLength", () => {
    for (let t = 0; t < 64 * 40; t += 7) expect(parseLength(formatLength(t))).toBe(t);
  });
});

describe("snap", () => {
  it("snaps to sixteenths", () => {
    expect(snap(inches(1.01), 4)).toBe(inches(1));
    expect(snap(inches(1.05), 4)).toBe(inches(1.0625));
  });
});

it("board feet of an 8' 2x4", () => {
  expect(boardFeet(inches(1.5), inches(3.5), inches(96))).toBeCloseTo(3.5);
});
