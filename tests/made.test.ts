import { describe, expect, it } from "vitest";
import { buildPlan } from "../src/core/plan";
import { defaultTools } from "../src/core/tools";
import { emptyProject, makePart, type Part } from "../src/core/model";
import { MADE_STOCK } from "../src/core/catalog";
import { defaultCushion, defaultTube, defaultTurned, nativeSize, type Form, type TurnedForm } from "../src/core/forms";
import { revolvedVolume, shadePattern, stations, turningBlank } from "../src/core/made";
import { profileSamples } from "../src/core/forms";
import { getSpecies } from "../src/core/species";
import { inches } from "../src/core/units";

const tools = defaultTools();
const without = (...ids: string[]) => tools.map((t) => (ids.includes(t.id) ? { ...t, owned: false } : t));

function made(form: Form, opts: Partial<Part> = {}): Part {
  const [L, , W] = nativeSize(form);
  return makePart(MADE_STOCK, { name: "Piece", speciesId: "walnut", length: opts.length ?? L, width: opts.width ?? (W || inches(20)), form, ...opts });
}

const planOf = (parts: Part[], t = tools) => buildPlan({ ...emptyProject(), parts }, t);

describe("turned wood", () => {
  const leg = made(defaultTurned("wood"));
  it("gives a sizing chart and a blank from real lumber", () => {
    const plan = planOf([leg]);
    expect(plan.cutList).toHaveLength(0);
    const g = plan.made[0];
    expect(g.kind).toBe("turned-wood");
    expect(g.label).toBe("A");
    expect(g.stations![0]).toEqual({ at: 0, diameter: inches(1.5) });
    expect(g.stations!.length).toBeGreaterThan(20);
    expect(g.blank!.mode).toBe("spindle");
    // 1-3/4" walnut 8/4 is thick enough for a 1-3/4" square blank
    expect(g.blank!.pieces[0].count).toBe(1);
    expect(plan.boards.some((b) => b.boards.some((x) => x.cuts.some((c) => c.name.includes("blank"))))).toBe(true);
    expect(g.ops.every((o) => o.status === "ok")).toBe(true);
  });
  it("glues up a big faceplate blank", () => {
    const b = turningBlank(getSpecies("walnut"), inches(2.5), inches(8.5));
    expect(b.mode).toBe("faceplate");
    expect(b.layers).toBe(2);
    expect(b.pieces[0].count).toBe(2 * 2);
  });
  it("switches to carving or buying without a lathe", () => {
    const g = planOf([leg], without("lathe")).made[0];
    expect(g.route).toBe("send");
    const turn = g.ops.find((o) => o.label.startsWith("Turn"))!;
    expect(turn.status).toBe("workaround");
    expect(turn.how).toMatch(/carve it by hand/);
    expect(turn.better?.[0].add).toContain("lathe");
  });
  it("says when a piece is too long for the lathe", () => {
    const long = made(defaultTurned("wood"), { length: inches(28) });
    const turn = planOf([long]).made[0].ops.find((o) => o.label.startsWith("Turn"))!;
    expect(turn.status).toBe("workaround");
    expect(turn.how).toMatch(/Too big/);
  });
});

describe("thrown clay", () => {
  const vase = made(defaultTurned("clay"), { materialId: "stoneware" });
  it("scales up to wet size and weighs the clay", () => {
    const g = planOf([vase]).made[0];
    expect(g.kind).toBe("thrown");
    expect(g.clay!.scale).toBeCloseTo(1 / 0.88, 6);
    expect(g.clay!.wetHeight).toBe(Math.round(inches(10) / 0.88 / 4) * 4);
    expect(g.clay!.pounds).toBeGreaterThan(2);
    expect(g.clay!.pounds).toBeLessThan(12);
    expect(g.clay!.sections).toBe(1);
    expect(planOf([vase]).materials.some((m) => m.item.includes("clay") && m.amount === "25 lb")).toBe(true);
  });
  it("sends it to a studio without a wheel or kiln", () => {
    const g = planOf([vase], without("wheel", "kiln")).made[0];
    expect(g.route).toBe("send");
    expect(g.ops.find((o) => o.label.startsWith("Throw"))!.how).toMatch(/studio/);
    expect(g.ops.find((o) => /fire/i.test(o.label) && o.label.includes("Finished"))!.how).toMatch(/studio|kiln/);
  });
});

describe("shades, tube, cushions and hardware", () => {
  it("unrolls a drum and a cone", () => {
    const drum = shadePattern(defaultTurned("shade"));
    expect(drum.pattern.angle).toBe(0);
    expect(drum.pattern.width / 64).toBeCloseTo(2 * Math.PI * 8 + 0.5, 1);
    const cone: TurnedForm = { kind: "turned", wall: 4, openBottom: true, profile: [{ x: 0, r: inches(8), sharp: true }, { x: inches(10), r: inches(6), sharp: true }] };
    const c = shadePattern(cone);
    // Outer radius = slant * R / (R - r)
    const slant = Math.hypot(10, 2);
    expect(c.pattern.outer / 64).toBeCloseTo((slant * 8) / 2, 2);
    expect(c.pattern.angle).toBeGreaterThan(0);
  });
  it("gives a bend schedule, or sends tube out without a bender", () => {
    const frame = made(defaultTube("u"), { materialId: "chrome" });
    const g = planOf([frame]).made[0];
    expect(g.tube!.bends).toHaveLength(2);
    expect(g.tube!.bends[0].angle).toBeCloseTo(90, 1);
    expect(g.tube!.bends[1].mark).toBeGreaterThan(g.tube!.bends[0].mark);
    expect(g.ops.some((o) => o.label.includes("chrome"))).toBe(true);
    const out = planOf([frame], without("tube-bender")).made[0];
    expect(out.route).toBe("send");
    expect(out.ops.find((o) => o.label.includes("bend"))!.how).toMatch(/fab shop/);
  });
  it("sizes a cushion cover and foam", () => {
    const c = made({ ...defaultCushion(), tufts: [2, 2] }, { materialId: "tweed-green", length: inches(22), width: inches(20) });
    const plan = planOf([c]);
    const g = plan.made[0];
    expect(g.cushion!.foam.thick).toBe(inches(4));
    expect(g.cushion!.panels[0]).toMatchObject({ length: inches(23), width: inches(21), qty: 2 });
    expect(g.cushion!.buttons).toBe(4);
    expect(plan.materials.some((m) => m.item.startsWith("Tweed"))).toBe(true);
  });
  it("lists hardware to buy", () => {
    const base = made({ kind: "hardware", model: "swivel-base", arms: 4 }, { length: inches(7), width: inches(24) });
    const plan = planOf([base, { ...base, id: "b2" }]);
    expect(plan.made).toHaveLength(1);
    expect(plan.made[0].qty).toBe(2);
    expect(plan.materials[0].amount).toBe("2 pc");
  });
});

describe("helpers", () => {
  it("measures a solid of revolution", () => {
    const f: TurnedForm = { kind: "turned", profile: [{ x: 0, r: 64, sharp: true }, { x: 640, r: 64, sharp: true }] };
    expect(revolvedVolume(profileSamples(f))).toBeCloseTo(Math.PI * 10, 6);
    expect(stations(f).at(-1)).toEqual({ at: 640, diameter: 128 });
  });
});
