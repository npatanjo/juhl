/**
 * Every template builds something you could make as drawn: nothing runs into
 * anything, nothing floats, every joint works, and every part is held by a
 * joint (or is something that rests or hangs on purpose: cushions, slings,
 * bought hardware, a lamp's parts on its threaded pipe).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { checkBuildability, softGoods } from "../src/core/buildability";
import { jointIssues } from "../src/core/joints";
import { emptyProject, isMade, type Part, type Project } from "../src/core/model";
import { buildPlan } from "../src/core/plan";
import { initShapes } from "../src/core/shape";
import { TEMPLATES, templateDefaults, type TemplateDef } from "../src/core/templates";
import { defaultTools } from "../src/core/tools";

beforeAll(async () => {
  await initShapes();
});

function build(t: TemplateDef, over: Record<string, number | string> = {}): Project {
  return { ...emptyProject(), ...t.build({ ...templateDefaults(t), ...over }) } as Project;
}

/** Problems with a built template, as sentences (empty when it's sound). */
function problems(project: Project, toolLimits = true): string[] {
  const out: string[] = [];
  const tools = defaultTools();
  for (const i of checkBuildability(project, tools)) if (toolLimits || i.level !== "tool") out.push(`${i.level}: ${i.text}`);
  const byId = new Map(project.parts.map((p) => [p.id, p]));
  for (const j of project.joints) for (const i of jointIssues(j, byId)) out.push(`joint ${byId.get(j.a)?.name} → ${byId.get(j.b)?.name}: ${i}`);
  for (const w of buildPlan(project, tools).warnings) out.push(`plan: ${w}`);
  const joined = new Set(project.joints.flatMap((j) => [j.a, j.b]));
  const lamp = project.parts.some((p) => isMade(p) && p.form.kind === "hardware" && p.form.model === "lamp-kit");
  const held = (p: Part) => joined.has(p.id) || softGoods(p) || (lamp && isMade(p) && p.form.kind === "turned");
  for (const p of project.parts) if (!held(p)) out.push(`${p.name} isn't joined to anything`);
  return out;
}

describe("templates build sound", () => {
  for (const t of TEMPLATES)
    it(t.name, () => {
      expect(problems(build(t))).toEqual([]);
    }, 30000);
});

// At the ends of their ranges a part can outgrow a tool (a stem too long for the lathe): the plan
// sends it out, which is fine. Everything else must still hold.
describe("templates stay sound at the ends of their ranges", () => {
  for (const t of TEMPLATES)
    for (const end of ["min", "max"] as const) {
      const over: Record<string, number> = {};
      for (const o of t.options) if (o.kind !== "wood" && o[end] !== undefined) over[o.key] = o[end]!;
      if (!Object.keys(over).length) continue;
      it(`${t.name}, ${end}`, () => {
        expect(problems(build(t, over), false)).toEqual([]);
      }, 30000);
    }
});
