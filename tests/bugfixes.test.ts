/** One test per bug found in the made-parts code review (Dec 2026). */
import { beforeAll, describe, expect, it } from "vitest";
import { MADE_STOCK } from "../src/core/catalog";
import { fitForm, defaultTube, nativeSize, tubeRun, type Form, type TurnedForm } from "../src/core/forms";
import { buildMadeList } from "../src/core/made";
import { addTubeCorner, keepProfileOrder } from "../src/core/madeEdit";
import { emptyProject, makePart, partIssues, type Part } from "../src/core/model";
import { buildPlan } from "../src/core/plan";
import { buildSolid, initShapes } from "../src/core/shape";
import { defaultTools, type Tool } from "../src/core/tools";
import { inches } from "../src/core/units";

const tools = defaultTools();
const without = (...ids: string[]) => tools.map((t) => (ids.includes(t.id) ? { ...t, owned: false } : t));
const made = (form: Form, opts: Partial<Part> = {}): Part => {
  const [L, , W] = nativeSize(form);
  return makePart(MADE_STOCK, { name: "Piece", speciesId: "walnut", length: L, width: W || inches(20), form, ...opts });
};
const group = (p: Part, t: Tool[] = tools) => buildMadeList([p], t, (i) => String.fromCharCode(65 + i), 0)[0];
const planOf = (parts: Part[], t = tools) => buildPlan({ ...emptyProject(), parts }, t);
const cyl = (from: number, to: number, r = 1): TurnedForm => ({
  kind: "turned",
  profile: [
    { x: inches(from), r: inches(r), sharp: true },
    { x: inches(to), r: inches(r), sharp: true },
  ],
});

beforeAll(async () => {
  await initShapes();
});

describe("1. turned profiles always start at the bottom of the part", () => {
  it("a profile whose bottom dot was dragged up still fills the part", () => {
    const f = cyl(2, 10);
    expect(nativeSize(f)[0]).toBe(inches(8));
    const b = fitForm(f, inches(8), inches(2)) as TurnedForm;
    expect(b.profile[0].x).toBe(0);
    const s = buildSolid([inches(8), inches(2), inches(2)], [], [], f)!;
    const box = s.boundingBox();
    s.delete();
    expect(box.min[0]).toBeCloseTo(0, 3);
    expect(box.max[0]).toBeCloseTo(8, 3);
  });
  it("a dragged dot can't pass its neighbours", () => {
    const xs = [0, inches(4), inches(8)];
    expect(keepProfileOrder(xs, 1, inches(9))).toBe(inches(8));
    expect(keepProfileOrder(xs, 1, -inches(1))).toBe(0);
    expect(keepProfileOrder(xs, 0, inches(5))).toBe(inches(4));
    expect(keepProfileOrder(xs, 2, inches(12))).toBe(inches(12));
  });
});

describe("2. a cushion with no cover material still plans", () => {
  it("falls back to the default fabric", () => {
    const p = made({ kind: "cushion", thick: inches(4), crown: inches(1 / 2), style: "boxed", foam: "hd36" }, { length: inches(20), width: inches(20) });
    expect(p.materialId).toBeUndefined();
    const g = group(p);
    expect(g.kind).toBe("cushion");
    expect(g.cushion!.yards).toBeGreaterThan(0);
  });
});

describe("3. bend marks on a closed loop", () => {
  it("start after the first corner's bend and stay on the tube", () => {
    const f = defaultTube("loop"); // 22" x 16", 2" bends
    const g = group(made(f, { materialId: "chrome" }));
    const marks = g.tube!.bends.map((b) => b.mark / 64);
    const arc = Math.PI; // a 90° bend on a 2" radius
    expect(marks[0]).toBeCloseTo(18, 1);
    expect(marks[1]).toBeCloseTo(18 + arc + 12, 1);
    expect(marks[2]).toBeCloseTo(18 + 2 * arc + 12 + 18, 1);
    const run = tubeRun(g.form as typeof f);
    expect(marks[3] + arc).toBeLessThanOrEqual(run.length / 64 + 0.01);
  });
  it("open tubes are unchanged: an L bend's mark is the leg less the setback", () => {
    const g = group(made(defaultTube("l"), { materialId: "chrome" }));
    expect(g.tube!.bends[0].mark / 64).toBeCloseTo(16, 1);
  });
});

describe("4. a turning blank longer than any board", () => {
  it("is called out instead of silently left off the lumber list", () => {
    const plan = planOf([made(cyl(0, 150, 1.5))]);
    expect(plan.warnings.some((w) => /longer than any/.test(w))).toBe(true);
  });
});

describe("5. send out when the part doesn't fit your machine", () => {
  it("a leg longer than the lathe's bed goes out", () => {
    const g = group(made(cyl(0, 28)));
    expect(g.ops.some((o) => /Too big for your wood lathe/.test(o.how ?? ""))).toBe(true);
    expect(g.route).toBe("send");
  });
  it("a leg that fits is made", () => {
    expect(group(made(cyl(0, 12))).route).toBe("make");
  });
});

describe("8. pieces taller than the wheel are thrown in sections", () => {
  it("uses the wheel's own limit, even under 14 inches", () => {
    const small = tools.map((t) => (t.id === "wheel" ? { ...t, caps: t.caps.map((c) => ({ ...c, maxDepth: inches(8) })) } : t));
    const vase: TurnedForm = { ...cyl(0, 10, 3), wall: inches(5 / 16), base: inches(3 / 8) };
    const g = group(made(vase, { materialId: "stoneware" }), small);
    expect(g.clay!.sections).toBe(2);
  });
});

describe("9. the reason a machine can't do a step", () => {
  it("names the missing companion tool, not the size", () => {
    const g = group(made(cyl(0, 12)), without("turning-tools"));
    const turn = g.ops.find((o) => /lathe|turner/i.test(o.how ?? ""))!;
    expect(turn.how).toMatch(/needs turning tools/);
    expect(turn.how).not.toMatch(/Too big/);
  });
});

describe("10. curved shades", () => {
  it("warn that the flat pattern only fits a drum or cone", () => {
    const bell: TurnedForm = {
      kind: "turned",
      wall: inches(1 / 16),
      openBottom: true,
      profile: [
        { x: 0, r: inches(8), sharp: true },
        { x: inches(5), r: inches(5) },
        { x: inches(10), r: inches(4), sharp: true },
      ],
    };
    expect(partIssues(made(bell, { materialId: "shade-linen" })).some((i) => /bell/.test(i))).toBe(true);
    const cone: TurnedForm = { ...bell, profile: [bell.profile[0], { x: inches(10), r: inches(4), sharp: true }] };
    expect(partIssues(made(cone, { materialId: "shade-linen" }))).toEqual([]);
  });
});

describe("11. made parts", () => {
  it("say a zero size once", () => {
    const issues = partIssues(made(cyl(0, 10), { length: 0 }));
    expect(issues.filter((i) => /greater than zero/.test(i))).toHaveLength(1);
  });
});

describe("6. adding a tube corner after the picked one was removed", () => {
  it("adds after the last corner instead of failing", () => {
    const path = defaultTube("u").path.slice(0, 3);
    const next = addTubeCorner(path, 3);
    expect(next).toHaveLength(4);
    expect(next[3]).toEqual([path[2][0] + inches(6), path[2][1], path[2][2]]);
  });
  it("adds halfway to the next corner", () => {
    const path = defaultTube("l").path;
    expect(addTubeCorner(path, 0)[1]).toEqual([inches(9), 0, 0]);
  });
});

describe("found while making made parts their own type", () => {
  it("3D labels use the plan's letters for made parts, and don't shift the cut list", async () => {
    const { partLabels } = await import("../src/core/plan");
    const shelf = makePart("board-1x12", { name: "Shelf", length: inches(30) });
    const leg = made(cyl(0, 12));
    const plan = planOf([leg, shelf]);
    const labels = partLabels([leg, shelf], tools, []);
    expect(labels.get(shelf.id)).toBe(plan.labels.get(shelf.id));
    expect(labels.get(leg.id)).toBe(plan.made[0].label);
    expect(labels.get(shelf.id)).toBe("A");
  });
  it("made parts aren't capped at the placeholder stock's 10 feet", async () => {
    const { partLimits, MADE_MAX } = await import("../src/core/shapes");
    expect(partLimits(made(cyl(0, 12))).length).toBe(MADE_MAX);
    expect(MADE_MAX).toBeGreaterThan(inches(120));
  });
});
