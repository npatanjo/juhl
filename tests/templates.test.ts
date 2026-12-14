import { describe, expect, it } from "vitest";
import { jointCuts, jointIssues } from "../src/core/joints";
import { emptyProject, partIssues, partWorldBox, type Project } from "../src/core/model";
import { applyParams } from "../src/core/params";
import { MADE_TEMPLATES } from "../src/core/madeTemplates";
import { mergeTemplate, TEMPLATES, templateDefaults } from "../src/core/templates";
import { buildPlan } from "../src/core/plan";
import { defaultTools } from "../src/core/tools";
import { inches } from "../src/core/units";

const build = (id: string, over: Record<string, number | string> = {}) => {
  const t = TEMPLATES.find((x) => x.id === id)!;
  return t.build({ ...templateDefaults(t), ...over });
};

function problems(p: Pick<Project, "parts" | "joints">): string[] {
  const byId = new Map(p.parts.map((x) => [x.id, x]));
  return [...p.parts.flatMap((x) => partIssues(x).map((i) => `${x.name}: ${i}`)), ...p.joints.flatMap((j) => jointIssues(j, byId))];
}

const boxOf = (p: Pick<Project, "parts">, name: string) => partWorldBox(p.parts.find((x) => x.name === name)!);

describe("templates", () => {
  it.each(["cabinet", "bookcase", "table", "drawer"])("%s builds clean, with every part following a formula", (id) => {
    const r = build(id);
    expect(r.parts.length).toBeGreaterThan(3);
    expect(problems(r)).toEqual([]);
    for (const p of r.parts) expect(p.exprs?.x).toBeTruthy();
  });

  it("cabinet: overall size matches, and changing Width moves the right side", () => {
    const r = build("cabinet", { Width: inches(24), Height: inches(30), Depth: inches(16) });
    const all = r.parts.map(partWorldBox);
    const max = [0, 1, 2].map((i) => Math.max(...all.map((b) => b.max[i])));
    expect(max[0]).toBe(inches(24));
    expect(max[1]).toBe(inches(30));
    // Depth plus the overlay doors on the front.
    expect(max[2]).toBe(inches(16) + inches(23 / 32));
    expect(r.joints.length).toBe(4 + 2 + 4);

    const wider = applyParams({ ...emptyProject(), ...r, params: r.params.map((x) => (x.name === "Width" ? { ...x, value: inches(30) } : x)) });
    expect(boxOf(wider, "Right side").max[0]).toBe(inches(30));
    expect(boxOf(wider, "Top").max[0] - boxOf(wider, "Top").min[0]).toBe(inches(30) - 2 * inches(23 / 32));
    expect(problems(wider)).toEqual([]);
  });

  it("bookcase: shelves sit in dados in both sides", () => {
    const r = build("bookcase", { shelves: 2 });
    const byId = new Map(r.parts.map((p) => [p.id, p]));
    const side = r.parts.find((p) => p.name === "Left side")!;
    const cuts = jointCuts(side, r.joints, byId);
    // top (rabbet), bottom shelf and two shelves (dados)
    expect(cuts.length).toBe(4);
    expect(cuts.filter((c) => c.type === "dado").length).toBeGreaterThanOrEqual(3);
    // shelves are evenly spaced between the bottom shelf and the top
    const ys = r.parts.filter((p) => p.name.startsWith("Shelf")).map((p) => partWorldBox(p).min[1]);
    const bottomTop = boxOf(r, "Bottom shelf").max[1];
    const topBottom = boxOf(r, "Top").min[1];
    const t = inches(3 / 4);
    const gap = ys[0] - bottomTop;
    expect(Math.abs(ys[1] - t - ys[0] - gap)).toBeLessThanOrEqual(1);
    expect(Math.abs(topBottom - (ys[1] + t) - gap)).toBeLessThanOrEqual(1);
  });

  it("table: aprons are tenoned into the legs", () => {
    const r = build("table");
    const mt = r.joints.filter((j) => j.type === "mortise-tenon");
    expect(mt.length).toBe(8);
    expect(mt.every((j) => j.tenon && j.tenon.length > 0)).toBe(true);
    expect(r.joints.some((j) => j.type === "pocket-screw")).toBe(true);
    const top = r.parts.filter((p) => p.name.startsWith("Top board"));
    expect(top.length).toBe(Math.ceil(28 / 5.5));
  });

  it("drawer: the bottom is grooved into all four sides", () => {
    const r = build("drawer");
    const byId = new Map(r.parts.map((p) => [p.id, p]));
    for (const name of ["Side", "Front", "Back"]) {
      const p = r.parts.find((x) => x.name === name)!;
      expect(jointCuts(p, r.joints, byId).length).toBeGreaterThan(0);
    }
  });

  it("merging renames clashing sizes and offsets positions", () => {
    const first = mergeTemplate(emptyProject(), build("cabinet"), [0, 0, 0]);
    const second = mergeTemplate(first.project, build("drawer"), [inches(30), 0, 0]);
    const names = second.project.params!.map((x) => x.name);
    expect(names).toContain("Width2");
    expect(names).toContain("t2");
    const drawerSide = second.project.parts.find((p) => second.ids.includes(p.id) && p.name === "Side")!;
    expect(drawerSide.exprs!.length).toBe("Depth2");
    expect(partWorldBox(drawerSide).min[0]).toBe(inches(30));
    expect(second.project.assemblies!.length).toBe(2);
    // Changing the cabinet's Width doesn't touch the drawer.
    const changed = applyParams({
      ...second.project,
      params: second.project.params!.map((x) => (x.name === "Width" ? { ...x, value: inches(20) } : x)),
    });
    expect(partWorldBox(changed.parts.find((p) => p.id === drawerSide.id)!).min[0]).toBe(inches(30));
  });
});

describe("lamp, chair and shelving templates", () => {
  it.each(MADE_TEMPLATES.map((t) => t.id))("%s builds clean, sits on the floor at the origin, and plans", (id) => {
    const r = build(id);
    expect(problems(r)).toEqual([]);
    const lo = [0, 1, 2].map((i) => Math.min(...r.parts.map((p) => partWorldBox(p).min[i])));
    for (const v of lo) expect(Math.abs(v)).toBeLessThanOrEqual(1);
    for (const p of r.parts) for (const v of p.pos) expect(Number.isInteger(v)).toBe(true);
    const plan = buildPlan({ ...emptyProject(), parts: r.parts, joints: r.joints }, defaultTools());
    expect(plan.made.length + plan.cutList.length).toBeGreaterThan(0);
  });

  it("wall shelving: brackets land on whole-inch slots and there is a cabinet and a drawer case", () => {
    const r = build("wall-unit");
    const names = new Set(r.parts.map((p) => p.name));
    for (const n of ["Wall standard", "Shelf", "Bookend", "Drop front", "Drawer front", "Drawer side", "Cabinet bracket", "Drawer case bracket"]) expect(names).toContain(n);
    const ys = r.parts.filter((p) => p.name === "Shelf bracket").map((p) => partWorldBox(p).max[1]);
    const ref = ys[0];
    for (const y of ys) expect(Math.abs((y - ref) % inches(1))).toBe(0);
  });

  it("templates with angled parts keep their shape when inserted away from the origin", () => {
    const r = build("lounge-wood");
    const at = [inches(40), 0, inches(-10)] as [number, number, number];
    const m = mergeTemplate(emptyProject(), r, at);
    r.parts.forEach((p, i) => {
      const a = partWorldBox(p);
      const b = partWorldBox(m.project.parts[i]);
      for (let k = 0; k < 3; k++) {
        expect(Math.abs(b.min[k] - a.min[k] - at[k])).toBeLessThanOrEqual(2);
        expect(Math.abs(b.max[k] - a.max[k] - at[k])).toBeLessThanOrEqual(2);
      }
    });
  });
});
