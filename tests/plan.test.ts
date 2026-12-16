import { describe, expect, it } from "vitest";
import { buildPlan, packBoards, packSheets, planSawCut } from "../src/core/plan";
import { defaultTools } from "../src/core/tools";
import { emptyProject, makePart, parseProject, serializeProject, type Joint } from "../src/core/model";
import { recommendScrew, jointGeometry } from "../src/core/joints";
import { quarterTurn } from "../src/core/geometry";
import { inches } from "../src/core/units";

// The kit Nate started with: these tests check how plans work around missing tools.
const KIT = new Set(["circular-saw", "pull-saw", "recip-saw", "drill", "driver", "tape", "sandpaper"]);
const tools = defaultTools().map((t) => ({ ...t, owned: KIT.has(t.id) || t.id.startsWith("bit-twist") }));

describe("tool choice", () => {
  it("crosscuts a 2x4 with the circular saw", () => {
    const op = planSawCut("crosscut", inches(1.5), inches(3.5), tools, "x");
    expect(op).toMatchObject({ status: "ok", tools: ["circular-saw"] });
  });
  it("cuts a 4x4 by flipping", () => {
    const op = planSawCut("crosscut", inches(3.5), inches(3.5), tools, "x");
    expect(op.status).toBe("workaround");
    expect(op.tools).toEqual(["circular-saw"]);
  });
  it("cuts a 6x6 from four sides and finishes with the pull saw", () => {
    const op = planSawCut("crosscut", inches(5.5), inches(5.5), tools, "x");
    expect(op.status).toBe("workaround");
    expect(op.tools).toEqual(["circular-saw", "pull-saw"]);
  });
  it("flags a cut nothing can make", () => {
    const only = tools.map((t) => ({ ...t, owned: t.id === "drill" }));
    expect(planSawCut("crosscut", inches(1.5), inches(3.5), only, "x").status).toBe("missing");
  });
  it("falls back to a rough cut", () => {
    const only = tools.map((t) => ({ ...t, owned: t.id === "recip-saw" }));
    expect(planSawCut("crosscut", inches(1.5), inches(3.5), only, "x").status).toBe("rough");
  });
});

describe("packing", () => {
  it("fits cuts onto the shortest boards that hold them", () => {
    const cuts = [30, 30, 30, 30].map((l) => ({ length: inches(l), width: 0, name: "leg" }));
    const out = packBoards(cuts, [48, 72, 96].map(inches), inches(1 / 8));
    // three 30" cuts need 90-1/4", so one 8' board + one 4' board
    expect(out.map((b) => b.length / 64).sort()).toEqual([48, 96]);
  });
  it("counts sheets", () => {
    const pieces = Array.from({ length: 4 }, () => ({ length: inches(30), width: inches(11.25) }));
    expect(packSheets(pieces, inches(96), inches(48), inches(1 / 8))).toBe(1);
    const big = Array.from({ length: 3 }, () => ({ length: inches(90), width: inches(20) }));
    expect(packSheets(big, inches(96), inches(48), inches(1 / 8))).toBe(2);
  });
});

describe("a small bench", () => {
  const p = emptyProject("Bench");
  const top = makePart("board-2x12", { name: "Top", length: inches(36), pos: [0, inches(16.5), 0] });
  // legs stand on end: length along Y
  const legA = makePart("board-2x4", { name: "Leg", length: inches(16.5), rot: quarterTurn(2), pos: [0, 0, 0] });
  const legB = makePart("board-2x4", { name: "Leg", length: inches(16.5), rot: quarterTurn(2), pos: [inches(34.5), 0, 0] });
  p.parts.push(top, legA, legB);
  const g = jointGeometry(top, legA)!;
  const screw = recommendScrew(g, "screw");
  const j: Joint = { id: "j1", type: "screw", a: top.id, b: legA.id, screwId: screw.id, count: 2, modifiesParts: false };
  const pj: Joint = { id: "j2", type: "pocket-screw", a: legB.id, b: top.id, screwId: "pocket-8-2.5", count: 2, modifiesParts: false };
  p.joints.push(j, pj);

  it("legs touch the top", () => {
    expect(g.contact.axis).toBe(1);
    expect(g.throughDepth).toBe(inches(1.5));
    expect(screw.length).toBe(inches(2.5));
  });
  const plan = buildPlan(p, tools);
  it("groups identical legs", () => {
    const legs = plan.cutList.find((c) => c.stock.id === "board-2x4")!;
    expect(legs.qty).toBe(2);
    expect(legs.ops[0]).toMatchObject({ status: "ok", tools: ["circular-saw"] });
  });
  it("buys short boards", () => {
    const twoByFour = plan.boards.find((b) => b.stock.id === "board-2x4")!;
    expect(twoByFour.length).toBe(inches(96));
    expect(twoByFour.count).toBe(1);
    const top = plan.boards.find((b) => b.stock.id === "board-2x12")!;
    expect(top.length).toBe(inches(96));
  });
  it("flags the pocket screw joint (no jig)", () => {
    const step = plan.assembly.find((s) => s.joint.id === "j2")!;
    expect(step.ops[0].status).toBe("missing");
    expect(plan.warnings.some((w) => w.includes("tool you don't own"))).toBe(true);
  });
  it("uses a pilot bit for the face screws", () => {
    const step = plan.assembly.find((s) => s.joint.id === "j1")!;
    expect(step.ops[0]).toMatchObject({ status: "ok" });
    expect(step.ops[0].tools).toContain("bit-twist-6");
  });
  it("round-trips through a .furn file", () => {
    expect(parseProject(serializeProject(p))).toEqual(p);
  });
});

it("rejects other files", () => {
  expect(() => parseProject("{}")).toThrow(/isn't a Furniture project/);
  expect(() => parseProject("nope")).toThrow();
  // Files saved before the rename to "Furniture" still open.
  const legacy = serializeProject(emptyProject()).replace('"format": "furniture"', '"format": "furnature"');
  expect(legacy).toContain('"furnature"');
  expect(parseProject(legacy)).toEqual(emptyProject());
});

import { EXAMPLES } from "../src/examples";
describe("examples", () => {
  for (const ex of EXAMPLES)
    it(`${ex.name} builds a clean plan`, () => {
      const p = ex.make();
      const plan = buildPlan(p, tools);
      expect(plan.warnings).toEqual([]);
      expect(plan.cutList.length).toBeGreaterThan(0);
      expect(plan.assembly.length).toBe(p.joints.length);
    });
});
