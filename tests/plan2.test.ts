import { describe, expect, it } from "vitest";
import { layoutSheets } from "../src/core/layout";
import { buildPlan, cutListCsv, labelFor } from "../src/core/plan";
import { defaultTools } from "../src/core/tools";
import { emptyProject, makePart, type Joint } from "../src/core/model";
import { inches } from "../src/core/units";

const tools = defaultTools();

describe("labels", () => {
  it("runs A..Z then AA", () => {
    expect(labelFor(0)).toBe("A");
    expect(labelFor(25)).toBe("Z");
    expect(labelFor(26)).toBe("AA");
    expect(labelFor(27)).toBe("AB");
  });
});

describe("sheet layouts", () => {
  const L = inches(96), W = inches(48), k = inches(1 / 8);
  it("rips strips and crosscuts parts from them", () => {
    const pieces = [
      { length: inches(30), width: inches(12), label: "A" },
      { length: inches(30), width: inches(12), label: "A" },
      { length: inches(30), width: inches(12), label: "A" },
      { length: inches(40), width: inches(20), label: "B" },
    ];
    const ls = layoutSheets(pieces, L, W, k);
    expect(ls).toHaveLength(1);
    const placed = ls[0].placed;
    expect(placed).toHaveLength(4);
    // No overlaps, all on the sheet.
    for (const p of placed) {
      expect(p.x + p.length).toBeLessThanOrEqual(L);
      expect(p.y + p.width).toBeLessThanOrEqual(W);
    }
    for (let i = 0; i < placed.length; i++)
      for (let j = 0; j < i; j++) {
        const a = placed[i], b = placed[j];
        const apart = a.x + a.length <= b.x || b.x + b.length <= a.x || a.y + a.width <= b.y || b.y + b.width <= a.y;
        expect(apart).toBe(true);
      }
    expect(ls[0].strips).toEqual([inches(20), inches(12)]);
  });

  it("only turns grainless sheets", () => {
    const tall = [{ length: inches(40), width: inches(60) }];
    expect(layoutSheets(tall, L, W, k)).toHaveLength(0);
    const turned = layoutSheets(tall, L, W, k, true);
    expect(turned[0].placed[0].turned).toBe(true);
  });
});

describe("plan for a small cabinet", () => {
  const p = emptyProject("Cabinet");
  const side1 = makePart("sheet-ply-3/4", { name: "Side", length: inches(30), width: inches(12), pos: [0, 0, 0] });
  const side2 = makePart("sheet-ply-3/4", { name: "Side", length: inches(30), width: inches(12), pos: [0, 0, inches(20)] });
  const shelf = makePart("board-1x4", {
    name: "Rail",
    length: inches(24),
    width: inches(3.5),
    speciesId: "red-oak",
    finishId: "danish-oil",
    features: [{ id: "f1", type: "dado", face: "face1", at: inches(6), width: inches(0.75), depth: inches(0.25) }],
    pos: [0, inches(40), 0],
  });
  const leg = makePart("board-1x4", { name: "Post", length: inches(24), width: inches(3.5), pos: [0, inches(39.25), 0] });
  p.parts.push(side1, side2, shelf, leg);
  const j: Joint = { id: "j", type: "pocket-screw", a: leg.id, b: shelf.id, screwId: "pocket-8-1.25", count: 2, modifiesParts: false, glue: true };
  p.joints.push(j);
  const plan = buildPlan(p, tools);

  it("labels each group and maps parts to labels", () => {
    expect(plan.cutList.map((g) => g.label)).toEqual(["A", "B", "C"]);
    const sideGroup = plan.cutList.find((g) => g.stock.id === "sheet-ply-3/4")!;
    expect(sideGroup.qty).toBe(2);
    expect(plan.labels.get(side1.id)).toBe(sideGroup.label);
    expect(plan.labels.get(side2.id)).toBe(sideGroup.label);
  });

  it("keeps a part with cuts apart from the same size without", () => {
    const rails = plan.cutList.filter((g) => g.stock.id === "board-1x4");
    expect(rails).toHaveLength(2);
    const cut = rails.find((g) => g.features.length)!;
    expect(cut.ops.some((o) => /dado/i.test(o.label))).toBe(true);
  });

  it("lays out the plywood", () => {
    expect(plan.sheets).toHaveLength(1);
    expect(plan.sheets[0].layouts[0].placed.map((x) => x.label)).toEqual([plan.labels.get(side1.id), plan.labels.get(side2.id)]);
  });

  it("buys glue and finish", () => {
    expect(plan.glue).toBe(true);
    expect(plan.finishing).toHaveLength(1);
    expect(plan.finishing[0].quarts).toBe(1);
    expect(plan.finishing[0].parts.map((x) => x.id)).toEqual([shelf.id]);
  });

  it("suggests a pocket hole jig", () => {
    const noJig = tools.map((t) => (t.id === "pocket-jig" ? { ...t, owned: false } : t));
    expect(buildPlan(p, noJig).suggestions.map((s) => s.tool.id)).toContain("pocket-jig");
  });

  it("exports CSV", () => {
    const csv = cutListCsv(plan.cutList).trim().split("\n");
    expect(csv[0]).toMatch(/^Label,Qty,Parts/);
    expect(csv).toHaveLength(4);
    expect(csv[1]).toMatch(/^A,/);
  });
});
