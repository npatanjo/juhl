/**
 * "Can I build this?": a check you run on demand. It gathers what would stop
 * you or slow you down, ranks it, and says how to fix each one. It never
 * blocks anything.
 *
 * Levels, worst first:
 * - impossible: Not buildable as drawn (parts run through each other, a size of zero).
 * - tool: Needs a tool you don't own (or the part gets sent out).
 * - hard: Doable, but only roughly or with care (a floating part, a tight bend).
 */
import type { Feature } from "./features";
import { intersects, type Vec3 } from "./geometry";
import { overlappingParts } from "./fitCut";
import { jointIssues, partFeatures } from "./joints";
import { isMade, madeOf, partIssues, partWorldBox, type Part, type Project } from "./model";
import { buildPlan, type OpPlan } from "./plan";
import { findTool, type Tool } from "./tools";

export type BuildLevel = "impossible" | "tool" | "hard";

export interface BuildIssue {
  level: BuildLevel;
  /** The parts it's about (for markers and selecting). */
  parts: string[];
  /** What's wrong, in a sentence. */
  text: string;
  /** What to do about it. */
  fix: string;
}

export const LEVEL_NAME: Record<BuildLevel, string> = {
  impossible: "Not buildable",
  tool: "Needs a tool",
  hard: "Hard",
};

const RANK: Record<BuildLevel, number> = { impossible: 0, tool: 1, hard: 2 };

/** How close (ticks) counts as touching. */
const TOUCH = 1;

function toolList(tools: Tool[], ids: string[]): string {
  const names = ids.map((id) => findTool(tools, id)?.name ?? id);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0] ?? "";
}

function opIssue(op: OpPlan, parts: Part[], tools: Tool[]): BuildIssue | null {
  if (op.status !== "missing" && op.status !== "rough") return null;
  const who = parts.map((p) => p.name);
  const name = who.length > 1 ? `${who[0]} (and ${who.length - 1} more)` : who[0] ?? "";
  const add = op.better?.[0]?.add ?? [];
  const fix = add.length
    ? `Add a ${toolList(tools, add)} in My tools${op.how ? `, or: ${op.how}` : "."}`
    : (op.how ?? "Change the cut, or add a tool that can make it in My tools.");
  return {
    level: op.status === "missing" ? "tool" : "hard",
    parts: parts.map((p) => p.id),
    text: `${name}: ${op.label}${op.status === "missing" ? " needs a tool you don't own." : " can only be done roughly with your tools."}`,
    fix,
  };
}

/** Parts that neither sit on the floor nor touch anything that does. */
export function floatingParts(project: Project): Part[] {
  const parts = project.parts.filter((p) => !p.hidden);
  const boxes = new Map(parts.map((p) => [p.id, partWorldBox(p)]));
  const grow = (b: { min: Vec3; max: Vec3 }) => ({ min: b.min.map((x) => x - TOUCH) as Vec3, max: b.max.map((x) => x + TOUCH) as Vec3 });
  const grounded = new Set(parts.filter((p) => boxes.get(p.id)!.min[1] <= TOUCH).map((p) => p.id));
  const queue = [...grounded];
  while (queue.length) {
    const id = queue.pop()!;
    const b = grow(boxes.get(id)!);
    for (const p of parts) {
      if (grounded.has(p.id) || !intersects(b, boxes.get(p.id)!)) continue;
      grounded.add(p.id);
      queue.push(p.id);
    }
  }
  return parts.filter((p) => !grounded.has(p.id));
}

/** Bought hardware, cushions, and leather or fabric slings: they sit into or wrap round other parts. */
export const softGoods = (p: Part) =>
  isMade(p) && (p.form.kind === "hardware" || p.form.kind === "cushion" || (p.form.kind === "bent" && (madeOf(p) === "leather" || madeOf(p) === "fabric")));

/** Run the whole check. Takes a moment on big designs (it builds the plan and tests overlaps). */
export function checkBuildability(project: Project, tools: Tool[]): BuildIssue[] {
  const out: BuildIssue[] = [];
  const parts = project.parts.filter((p) => !p.hidden);
  const byId = new Map(project.parts.map((p) => [p.id, p]));

  for (const p of parts)
    for (const text of partIssues(p))
      out.push({
        level: p.length <= 0 || p.width <= 0 ? "impossible" : "hard",
        parts: [p.id],
        text: `${p.name}: ${text}`,
        fix: "Change its size or shape in the inspector.",
      });

  const plan = buildPlan(project, tools);
  const seen = new Set<string>();
  const add = (i: BuildIssue | null) => {
    if (!i) return;
    const key = i.text;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(i);
  };
  for (const g of plan.cutList) for (const op of g.ops) add(opIssue(op, g.parts, tools));
  for (const g of plan.made) {
    if (g.route === "send")
      add({
        level: "tool",
        parts: g.parts.map((p) => p.id),
        text: `${g.parts[0]?.name ?? g.title}: you don't have the tools to make this ${g.title.toLowerCase()}, so the plan sends it out.`,
        fix: "Fine as is if you'll have it made. To make it yourself, turn on the tools it needs in My tools.",
      });
    else for (const op of g.ops) add(opIssue(op, g.parts, tools));
  }
  for (const s of plan.assembly) for (const op of s.ops) add(opIssue(op, [s.a, s.b], tools));
  for (const j of project.joints) {
    const a = byId.get(j.a);
    const b = byId.get(j.b);
    for (const text of jointIssues(j, byId))
      add({
        level: "hard",
        parts: [a, b].filter((x): x is Part => !!x).map((x) => x.id),
        text: a && b ? `Joint between ${a.name} and ${b.name}: ${text}` : text,
        fix: "Move the parts so they meet, or click the joint to adjust or remove it.",
      });
  }

  // Parts that run through each other with nothing joining them.
  const feats = (p: Part): Feature[] => partFeatures(p, project.joints, byId);
  const joined = new Set(project.joints.flatMap((j) => [`${j.a}|${j.b}`, `${j.b}|${j.a}`]));
  const pairs = new Set<string>();
  for (const a of parts) {
    for (const b of overlappingParts(project, a.id, feats)) {
      const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (pairs.has(key) || joined.has(key)) continue;
      // Bought parts, cushions and slings sit into (or wrap round) things on purpose.
      if (softGoods(a) || softGoods(b)) continue;
      pairs.add(key);
      out.push({
        level: "impossible",
        parts: [a.id, b.id],
        text: `${a.name} and ${b.name} run into each other.`,
        fix: `Right-click ${a.name} and pick Trim to meet or Notch around ${b.name}, or add a joint between them.`,
      });
    }
  }

  for (const p of floatingParts(project))
    out.push({
      level: "hard",
      parts: [p.id],
      text: `${p.name} isn't touching anything that holds it up.`,
      fix: "Move it onto another part (drag it or press A to attach), or ignore this if it hangs on a wall.",
    });

  return out.sort((x, y) => RANK[x.level] - RANK[y.level]);
}
