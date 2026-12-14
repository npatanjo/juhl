/** Made-part shapes are stored at the part's size, and kept there in one place (fitMadePart). */
import { describe, expect, it } from "vitest";
import { MADE_STOCK } from "../src/core/catalog";
import { BENT_PRESETS, defaultBent, defaultCushion, defaultTube, defaultTurned, fitForm, FORMS, nativeSize, TUBE_PRESETS, type Form, type TurnedForm } from "../src/core/forms";
import { fitMadePart } from "../src/core/madeEdit";
import { localToWorld, makePart, type Part } from "../src/core/model";
import { inches } from "../src/core/units";

const samples: Form[] = [
  ...(["wood", "clay", "metal", "shade"] as const).map(defaultTurned),
  ...TUBE_PRESETS.map((t) => defaultTube(t.id)),
  ...BENT_PRESETS.map((b) => defaultBent(b.id)),
  defaultCushion(),
  { kind: "hardware", model: "swivel-base", arms: 4 },
];

describe("fitForm", () => {
  it.each(samples.map((f, i) => [`${f.kind} ${i}`, f] as const))("%s: fits exactly, in whole ticks, and fitting again changes nothing", (_n, f) => {
    for (const [L, W] of [
      [inches(11), inches(3)],
      [inches(30), inches(20)],
    ]) {
      const fitted = fitForm(f, L, W);
      expect(fitForm(fitted, L, W)).toBe(fitted);
      expect(JSON.stringify(fitted)).not.toMatch(/\d\.\d/);
      const n = nativeSize(fitted);
      const sets = FORMS[f.kind].shapeSets;
      if (sets.length) expect(Math.abs(n[0] - L)).toBeLessThanOrEqual(1);
      if (sets.width && f.kind === "turned") expect(Math.abs(n[2] - W)).toBeLessThanOrEqual(1);
      const o = FORMS[f.kind].origin(fitted as never);
      expect(o.every((x) => Math.abs(x) <= 1)).toBe(true);
    }
  });
});

describe("fitMadePart", () => {
  const leg = (): Part => {
    const f = defaultTurned("wood");
    const [L, , W] = nativeSize(f);
    return makePart(MADE_STOCK, { form: f, length: L, width: W, pos: [inches(10), 0, inches(10)] });
  };
  const top = (p: Part) => localToWorld(p, [p.length, p.width / 2, p.width / 2]);

  it("reshaping sets the size, and the shape stays put on screen", () => {
    const prev = leg();
    const f = prev.form as TurnedForm;
    // Raise the lowest dot 1/2" (as far as the next dot).
    const raised: TurnedForm = { ...f, profile: f.profile.map((q, i) => (i === 0 ? { ...q, x: inches(1 / 2) } : q)) };
    const next = fitMadePart(prev, { ...prev, form: raised });
    expect(next.length).toBe(prev.length - inches(1 / 2));
    expect((next.form as TurnedForm).profile[0].x).toBe(0);
    // The top hasn't moved; the bottom came up.
    expect(top(next)).toEqual(top(prev));
  });

  it("typing a size stretches the shape to it", () => {
    const prev = leg();
    const next = fitMadePart(prev, { ...prev, length: inches(24) });
    expect(next.length).toBe(inches(24));
    expect(Math.max(...(next.form as TurnedForm).profile.map((q) => q.x))).toBe(inches(24));
  });

  it("leaves a part that already fits alone", () => {
    const p = leg();
    expect(fitMadePart(p, p)).toBe(p);
  });
});

describe("made parts are sized in whole ticks", () => {
  it("even when the size comes from a shape's measured size", () => {
    const f = defaultBent("seat");
    const p = makePart(MADE_STOCK, { form: f, length: nativeSize(f)[0], width: inches(20) });
    expect(Number.isInteger(p.length)).toBe(true);
  });
});
