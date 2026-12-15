/**
 * Golden plans: every template's plan at its default sizes, with a full
 * shop and with a small one, recorded in tests/__snapshots__. A change that
 * moves a bend mark, a station, a cut size or a shopping line shows up as a
 * snapshot diff to look at. If the change is right, update the snapshots
 * with `npx vitest run -u` and review the diff before committing.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { emptyProject } from "../src/core/model";
import { buildPlan, type Plan } from "../src/core/plan";
import { TEMPLATES, templateDefaults } from "../src/core/templates";
import { initShapes } from "../src/core/shape";
import { defaultTools } from "../src/core/tools";

// Plans are worked out with the CSG engine loaded, as in the app (parts at an angle are joined from their shapes).
beforeAll(async () => {
  await initShapes();
});

const full = defaultTools();
/** The tools Nate started with: circular saw, reciprocating saw, pull saw, drill, driver and bits. */
const SMALL = new Set(["circular-saw", "recip-saw", "pull-saw", "drill", "driver", "tape", "sandpaper"]);
const small = full.map((t) => ({ ...t, owned: SMALL.has(t.id) || t.id.startsWith("bit-twist") }));

/** The numbers a person builds from, without ids or object identity. */
function summary(plan: Plan) {
  return {
    cutList: plan.cutList.map((g) => ({
      label: g.label,
      names: g.parts.map((p) => p.name),
      dims: g.dims,
      qty: g.qty,
      stock: g.stock.id,
      species: g.species.id,
      length: g.length,
      width: g.width,
      ops: g.ops.map((o) => [o.status, o.label, o.how ?? ""].join(" | ")),
    })),
    made: plan.made.map((g) => ({
      label: g.label,
      kind: g.kind,
      title: g.title,
      qty: g.qty,
      dims: g.dims,
      route: g.route,
      ops: g.ops.map((o) => [o.status, o.label, o.how ?? ""].join(" | ")),
      stations: g.stations,
      blank: g.blank && { stock: g.blank.stock.id, mode: g.blank.mode, square: g.blank.square, length: g.blank.length, pieces: g.blank.pieces },
      clay: g.clay && { ...g.clay, body: g.clay.body.id },
      spunDisc: g.spunDisc,
      shade: g.shade,
      tube: g.tube,
      bent: g.bent,
      cushion: g.cushion,
    })),
    materials: plan.materials,
    boards: plan.boards.map((b) => ({ stock: b.stock.id, species: b.species.id, length: b.length, count: b.count })),
    sheets: plan.sheets.map((s) => ({ stock: s.stock.id, species: s.species.id, count: s.count })),
    screws: plan.screws.map((s) => ({ screw: s.screw.id, count: s.count })),
    assembly: plan.assembly.map((s) => [`${s.a.name} + ${s.b.name}: ${s.joint.type}`, s.screw?.id ?? "", ...s.ops.map((o) => [o.status, o.label, o.how ?? ""].join(" | "))]),
    boardLayouts: plan.boards.map((b) => b.boards.map((x) => [x.cuts.map((c) => `${c.label} ${c.length}x${c.width}`).join(", "), x.waste])),
    warnings: plan.warnings,
    totals: plan.totals,
  };
}

describe("golden plans", () => {
  for (const t of TEMPLATES)
    for (const [shop, tools] of [
      ["full shop", full],
      ["small shop", small],
    ] as const)
      it(`${t.name}, ${shop}`, () => {
        const r = t.build(templateDefaults(t));
        const plan = buildPlan({ ...emptyProject(), parts: r.parts, joints: r.joints, params: r.params }, tools);
        expect(summary(plan)).toMatchSnapshot();
      });
});
