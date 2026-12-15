/**
 * How each cut, hole and joint gets made with the tools you own.
 *
 * Saw cuts are checked against each saw's depth and bevel limits. Everything
 * else (notches, dados, mortises, holes, edge profiles, curves) is a list of
 * methods in order of preference; the first one your tools allow wins. Methods
 * that would be better but need a tool you don't own are kept, so the plan can
 * say which tool would help most.
 */
import type { Stock } from "./catalog";
import type { Axis } from "./geometry";
import { describeFeature, facetBody, rowHoles, EDGE_BY_ID, faceFrame, type Dims, type Facets, type Feature, type PartCut } from "./features";
import { hullOf, onBoxSide, pointAt, tiltFrom } from "./facets";
import type { Screw } from "./hardware";
import type { TenonCut } from "./joints";
import { madeOf, type Joint, type Part } from "./model";
import { getSpecies } from "./species";
import { bitFor, boringBitFor, findTool, hasRouterBit, routerBitSizes, type Accuracy, type Operation, type RouterProfile, type Tool } from "./tools";
import { formatLength, inches, toInches, type Ticks } from "./units";

export type OpStatus = "ok" | "workaround" | "rough" | "missing";

export interface OpPlan {
  /** What to do, e.g. "Crosscut to 29-1/2\"". */
  label: string;
  status: OpStatus;
  /** Tool ids, in the order they're used. */
  tools: string[];
  /** How, in a sentence, for workarounds and warnings. */
  how?: string;
  /** Better ways to do this step that need tools you don't own (tool ids to add). */
  better?: { add: string[]; status: OpStatus }[];
}

const RANK: Record<OpStatus, number> = { ok: 0, workaround: 1, rough: 2, missing: 3 };
const fl = (t: Ticks) => formatLength(Math.round(t));

// ---------------------------------------------------------------------------
// Saw cuts

interface Candidate {
  tool: Tool;
  extra?: Tool;
  passes: number;
  effort: number;
  accuracy: Accuracy;
  how?: string;
}

/**
 * Choose the tool for a saw cut. Among tools accurate enough, pick the one
 * with the least effort (a long rip goes to the circular saw, a short careful
 * cut can go to the pull saw). If nothing reaches the depth, try flipping the
 * work; if nothing is accurate enough, fall back to a rough cut and say so.
 * `bevel` (degrees) needs a saw that tilts that far; the cut gets deeper.
 */
export function planSawCut(
  op: Operation,
  depth: Ticks,
  cutLength: Ticks,
  tools: Tool[],
  label: string,
  required: Accuracy = 2,
  bevel = 0,
): OpPlan {
  const candidates: Candidate[] = [];
  const b = Math.abs(bevel);
  const deep = b ? Math.round(depth / Math.cos((b * Math.PI) / 180)) : depth;
  for (const tool of tools) {
    if (!tool.owned) continue;
    for (const cap of tool.caps) {
      if (cap.op !== op) continue;
      if (b && (cap.maxBevel ?? 0) < b) continue;
      const max = cap.maxDepth ?? Infinity;
      let passes = 0;
      let how: string | undefined;
      if (deep <= max) passes = 1;
      else if (cap.flipToDeepen && deep <= 2 * max && !b) {
        passes = 2;
        how = `Cut ${formatLength(Math.ceil(deep / 2))} deep, flip the piece, and cut from the other side.`;
      } else continue;
      const effort = (toInches(cutLength) * toInches(deep)) / cap.speed + passes;
      candidates.push({ tool, passes, effort, accuracy: cap.accuracy, how });
    }
  }
  // Thick square stock: score all four sides with a power saw, finish the core by hand.
  if (op === "crosscut" && !b && Math.abs(cutLength - depth) <= inches(1 / 2)) {
    const caps = tools
      .filter((t) => t.owned)
      .flatMap((t) => t.caps.filter((c) => c.op === "crosscut").map((c) => ({ t, c })));
    for (const power of caps) {
      const pd = power.c.maxDepth ?? Infinity;
      if (power.c.speed < 3 || power.c.accuracy < required || 2 * pd >= depth) continue;
      const core = depth - 2 * pd;
      const hand = caps.find((x) => x.t !== power.t && x.c.accuracy >= required && (x.c.maxDepth ?? Infinity) >= core);
      if (!hand) continue;
      candidates.push({
        tool: power.t,
        extra: hand.t,
        passes: 5,
        effort: (toInches(cutLength) * toInches(depth)) / power.c.speed + 4 + toInches(core) ** 2 / hand.c.speed,
        accuracy: required,
        how: `Cut ${formatLength(pd)} deep from all four sides with the ${power.t.name.toLowerCase()}, then finish the center with the ${hand.t.name.toLowerCase()}.`,
      });
    }
  }
  const good = candidates.filter((c) => c.accuracy >= required).sort((x, y) => x.effort - y.effort);
  if (good.length) {
    const c = good[0];
    return {
      label,
      status: c.passes > 1 ? "workaround" : "ok",
      tools: c.extra ? [c.tool.id, c.extra.id] : [c.tool.id],
      how: c.how,
    };
  }
  const rough = candidates.sort((x, y) => y.accuracy - x.accuracy || x.effort - y.effort)[0];
  if (rough)
    return {
      label,
      status: "rough",
      tools: [rough.tool.id],
      how: "Only a rough cut is possible with your tools. Cut a little long and sand or plane to the line.",
    };
  return {
    label,
    status: "missing",
    tools: [],
    how: b
      ? `None of your saws tilt to ${b}° and cut ${formatLength(deep)} deep.`
      : `None of your tools can cut ${formatLength(depth)} deep.`,
  };
}

export function needsStraightedge(tools: Tool[], cutLength: Ticks): string | undefined {
  if (cutLength < inches(24)) return undefined;
  const se = findTool(tools, "straightedge");
  if (se?.owned) return "Clamp the straightedge guide on the line.";
  return "Clamp the factory edge of a scrap sheet or a straight board as a guide.";
}

const join = (...s: (string | undefined)[]) => s.filter(Boolean).join(" ") || undefined;

// ---------------------------------------------------------------------------
// Methods: ordered ways to do a step

/** A requirement is a tool id, or an operation any owned tool can do. */
type Need = string;

interface Method {
  need: Need[];
  status: OpStatus;
  how: string;
}

const OPERATIONS = new Set<string>([
  "crosscut", "rip", "sheet-cut", "rough-cut", "metal-cut", "drill", "drive", "pocket-hole",
  "curve-cut", "rout", "chisel", "plane", "shape", "sand",
]);

/** The tool someone would add to get an operation they can't do yet. */
const SUGGEST_FOR: Record<string, string> = {
  "curve-cut": "jigsaw",
  rout: "router",
  chisel: "chisels",
  plane: "block-plane",
  shape: "rasp",
  sand: "sandpaper",
  "pocket-hole": "pocket-jig",
  drill: "drill",
  drive: "driver",
  crosscut: "pull-saw",
  rip: "pull-saw",
};

/** The best owned tool for an operation, optionally reaching `depth`. */
function toolFor(tools: Tool[], op: string, depth?: Ticks): Tool | undefined {
  let best: { t: Tool; acc: number } | undefined;
  for (const t of tools) {
    if (!t.owned) continue;
    for (const c of t.caps) {
      if (c.op !== op) continue;
      if (depth !== undefined && c.maxDepth !== undefined && c.maxDepth < depth) continue;
      if (!best || c.accuracy > best.acc) best = { t, acc: c.accuracy };
    }
  }
  return best?.t;
}

function resolve(tools: Tool[], need: Need, depth?: Ticks): string | null {
  if (OPERATIONS.has(need)) return toolFor(tools, need, depth)?.id ?? null;
  return findTool(tools, need)?.owned ? need : null;
}

/** Pick the first method your tools allow, keeping better ones you could unlock. */
function pickMethod(label: string, methods: Method[], tools: Tool[], depth?: Ticks, missingHow?: string): OpPlan {
  let chosen: { m: Method; ids: string[] } | null = null;
  for (const m of methods) {
    const ids = m.need.map((n) => resolve(tools, n, depth));
    if (ids.every(Boolean) && (!chosen || RANK[m.status] < RANK[chosen.m.status])) chosen = { m, ids: ids as string[] };
  }
  const status: OpStatus = chosen?.m.status ?? "missing";
  const better = methods
    .filter((m) => RANK[m.status] < RANK[status])
    .map((m) => ({
      add: m.need.filter((n) => !resolve(tools, n, depth)).map((n) => (OPERATIONS.has(n) ? (SUGGEST_FOR[n] ?? n) : n)),
      status: m.status,
    }))
    .filter((b) => b.add.length);
  if (chosen) return { label, status, tools: [...new Set(chosen.ids)], how: chosen.m.how, better };
  const names = better
    .slice(0, 2)
    .map((b) => b.add.map((id) => findTool(tools, id)?.name.toLowerCase() ?? id).join(" and "));
  return {
    label,
    status: "missing",
    tools: [],
    how: missingHow ?? (names.length ? `Needs a ${names.join(", or a ")}.` : "None of your tools can do this."),
    better,
  };
}

// ---------------------------------------------------------------------------
// Feature steps

/**
 * One step per tenon (or one for a matching pair on both ends), in place of
 * the four cheek and shoulder cuts it's made of.
 */
export function tenonOps(tenons: TenonCut[], d: Dims, tools: Tool[]): OpPlan[] {
  const [, T, W] = d;
  const out: OpPlan[] = [];
  const same = (x: TenonCut, y: TenonCut) => x.spec.length === y.spec.length && x.spec.thickness === y.spec.thickness && x.spec.shoulder === y.spec.shoulder && x.angled === y.angled;
  const done = new Set<TenonCut>();
  for (const t of tenons) {
    if (done.has(t)) continue;
    done.add(t);
    const pair = tenons.find((u) => !done.has(u) && u.end !== t.end && same(t, u));
    if (pair) done.add(pair);
    const { length, thickness, shoulder } = t.spec;
    const cheek = Math.round((T - thickness) / 2);
    const where = pair ? "on both ends" : `on ${t.end === "end1" ? "End 1" : "End 2"}`;
    const label = `Cut ${pair ? "tenons" : "a tenon"} ${where}: ${fl(thickness)} thick, ${fl(W - 2 * shoulder)} wide, ${fl(length)} long`;
    const layout = `Cheeks ${fl(cheek)} off each face${shoulder ? `, shoulders ${fl(shoulder)} off each edge` : ""}.`;
    const op = pickMethod(label, [
      { need: ["table-saw"], status: "ok", how: "Cut the cheeks with the part on end in a tenon jig, then the shoulders with the miter gauge and a stop block." },
      { need: ["rout"], status: "ok", how: `Lay it flat, end against a fence clamped square, and rout each cheek down to the shoulder line in 1/4" passes. Turn it on edge for the shoulders.` },
      { need: ["pull-saw"], status: "ok", how: "Knife the shoulder line all round. Saw the cheeks down to it with the rip teeth, saw the shoulders with the crosscut teeth, and pare to the lines." },
      { need: ["crosscut"], status: "workaround", how: `Set the saw ${fl(cheek)} deep and kerf every 1/8" from the shoulder to the end, knock the waste out and pare flat.` },
    ], tools);
    out.push({ ...op, how: join(layout, op.how, t.angled ? `The shoulder follows the angled cut that meets ${t.into}.` : undefined) });
  }
  return out;
}

/** Steps to make one feature in a part. */
export function featureOps(f: Feature, d: Dims, stock: Stock, tools: Tool[]): OpPlan[] {
  const [L, T, W] = d;
  const sheet = stock.kind === "sheet";
  const what = describeFeature(f, d);
  switch (f.type) {
    case "end-cut": {
      const m = (Math.abs(f.miter) * Math.PI) / 180;
      const op = planSawCut(sheet ? "sheet-cut" : "crosscut", T, Math.round(W / Math.cos(m)), tools, what, 2, f.bevel);
      const square = findTool(tools, "speed-square")?.owned;
      const tips: string[] = [];
      if (f.miter) tips.push(square ? `Mark the ${Math.abs(f.miter)}° line with the speed square.` : `Mark the ${Math.abs(f.miter)}° line with a protractor, measuring ${fl(Math.round(W * Math.tan(m)))} back along Edge ${f.miter > 0 ? 2 : 1}.`);
      if (f.bevel && op.tools[0] === "circular-saw") tips.push(`Tilt the saw's base to ${Math.abs(f.bevel)}°.`);
      else if (f.bevel) tips.push(`Mark the bevel on both edges and saw to both lines.`);
      return [{ ...op, how: join(op.how, ...tips) }];
    }
    case "taper": {
      const throughEdge = f.side.startsWith("edge");
      const length = Math.abs(f.to - f.from);
      const op = planSawCut(sheet ? "sheet-cut" : "rip", throughEdge ? T : W, length, tools, what);
      const stopped = f.to < L && f.from > 0;
      const mark = `Mark a line from ${fl(f.depthFrom)} in at ${fl(f.from)} to ${fl(f.depthTo)} in at ${fl(f.to)}.`;
      return [
        {
          ...op,
          status: stopped && op.status === "ok" ? "workaround" : op.status,
          how: join(mark, op.how, needsStraightedge(tools, length), stopped ? "Stop at the end of the line and finish with the pull saw." : undefined),
        },
      ];
    }
    case "notch": {
      const side = faceFrame(f.side, d);
      const through = f.faceDepth >= T;
      const corner = f.at <= 0 || f.at + f.length >= side.su;
      const cutDepth = through ? T : f.faceDepth;
      const ops: OpPlan[] = [];
      const shoulders = corner ? 1 : 2;
      const sh = planSawCut(sheet ? "sheet-cut" : "crosscut", cutDepth, f.depth, tools, `Saw ${shoulders === 1 ? "the shoulder" : "both shoulders"} ${fl(f.depth)} in`);
      ops.push({
        ...sh,
        how: join(sh.how, !through ? `Set the saw to ${fl(cutDepth)} deep.` : undefined, sh.tools[0] === "circular-saw" ? "Stop at the line; finish the inside corner with the pull saw." : undefined),
      });
      if (corner && through) {
        const bottom = planSawCut(sheet ? "sheet-cut" : "rip", T, f.length, tools, `Saw along the bottom of the notch (${fl(f.length)})`);
        ops.push({ ...bottom, how: join(bottom.how, "Stop where it meets the shoulder cut.") });
      } else if (through) {
        ops.push(
          pickMethod(`Remove the waste between the shoulders`, [
            { need: ["curve-cut", "drill"], status: "ok", how: "Drill a 3/8\" hole at each inside corner, then cut along the bottom line from hole to hole." },
            { need: ["chisel"], status: "ok", how: "Chop down on the bottom line from both faces, working toward the middle." },
            { need: ["drill", "shape"], status: "workaround", how: "Drill a row of holes just inside the bottom line, break the waste out, and file the bottom flat." },
            { need: ["drill", "sand"], status: "rough", how: "Drill a row of holes just inside the bottom line, break the waste out, and sand the bottom as flat as you can." },
          ], tools, T),
        );
      } else {
        ops.push(clearChannel(`Clear the waste ${fl(cutDepth)} deep`, cutDepth, tools));
      }
      return [...ops];
    }
    case "dado":
    case "groove":
    case "rabbet": {
      const depth = f.depth;
      const len = f.type === "dado" ? faceFrame(f.face, d).sv : f.type === "groove" ? L : f.side.startsWith("edge") ? L : W;
      const methods: Method[] = [
        { need: ["rout"], status: "ok", how: `Rout in passes no deeper than 1/4" each, guided by a clamped straightedge.` },
      ];
      if (f.type === "rabbet" && f.width <= inches(2) && depth <= inches(2))
        methods.push({
          need: ["circular-saw"],
          status: "workaround",
          how: `Two cuts: with the saw ${fl(depth)} deep, cut into the face along the line; then clamp the part on edge and, with the saw ${fl(f.width)} deep, cut in from the edge to free the strip.`,
        });
      const op = clearChannel(what, depth, tools, methods, len);
      return [op];
    }
    case "mortise": {
      const width = Math.min(f.du, f.dv);
      // Largest owned twist bit that fits the width.
      let bit: Tool | undefined;
      for (const t of tools)
        if (t.owned && t.bit?.type === "twist" && t.bit.diameter <= width && (!bit || t.bit.diameter > bit.bit!.diameter)) bit = t;
      const forstner = boringBitFor(tools, width);
      const bitId = forstner?.id ?? bit?.id ?? "bit-forstner-set";
      const bitName = forstner ? "a Forstner bit" : bit ? `the ${bit.name.toLowerCase()}` : "a bit";
      return [
        pickMethod(what, [
          { need: ["drill", bitId, "chisel"], status: "ok", how: `Drill out most of the waste with ${bitName} (tape on the bit marks ${fl(f.depth)}), then square the walls with a chisel.` },
          { need: ["rout", "chisel"], status: "ok", how: "Rout the mortise in shallow passes and square the ends with a chisel." },
          { need: ["drill", bitId], status: "workaround", how: `Drill a row of overlapping holes with ${bitName}, ${fl(f.depth)} deep. The ends stay round, so round the tenon's edges to fit.` },
        ], tools, undefined, "Needs a drill and bits."),
      ];
    }
    case "hole": {
      const fr = faceFrame(f.face, d);
      const depth = f.through ? fr.maxDepth : f.depth;
      const twist = f.diameter <= inches(1 / 2) ? bitFor(tools, f.diameter) : undefined;
      const boring = boringBitFor(tools, f.diameter);
      const tear = f.through
        ? findTool(tools, "clamps")?.owned
          ? "Clamp scrap behind the hole so the back doesn't splinter."
          : "Drill until the tip pokes through, then finish from the other side so the back doesn't splinter."
        : `Wrap tape on the bit ${fl(depth)} from the tip as a depth stop.`;
      const len = (twist ?? boring)?.bit?.length ?? Infinity;
      const deep = depth > len ? (f.through && depth <= 2 * len ? "workaround" : "missing") : null;
      const methods: Method[] = [];
      if (twist) methods.push({ need: ["drill", twist.id], status: deep === "workaround" ? "workaround" : "ok", how: join(tear, deep ? "The bit is too short: drill halfway from each face." : undefined)! });
      methods.push({ need: ["drill", "bit-forstner-set"], status: "ok", how: tear });
      methods.push({ need: ["drill", "bit-spade-set"], status: "ok", how: join(tear, "Spade bits tear out; drill from both faces for a clean hole.")! });
      if (boring && !["bit-forstner-set", "bit-spade-set"].includes(boring.id)) methods.unshift({ need: ["drill", boring.id], status: "ok", how: tear });
      const missingHow = `Needs a ${fl(f.diameter)} ${f.diameter <= inches(1 / 2) ? "twist" : "spade or Forstner"} bit.`;
      return [pickMethod(what, methods, tools, undefined, missingHow)];
    }
    case "hole-row": {
      const one = featureOps(rowHoles(f)[0] ?? { ...f, type: "hole", id: f.id }, d, stock, tools)[0];
      const jig = findTool(tools, "shelf-pin-jig")?.owned;
      const op: OpPlan = {
        ...one,
        label: what,
        how: join(
          jig ? "Use the shelf-pin jig so every row matches." : `Make a drilling guide: drill the row once in a scrap strip, then clamp or tape the strip in place for every row so they all match.`,
          one.how,
        ),
        tools: jig ? ["shelf-pin-jig", ...one.tools] : one.tools,
        better: jig ? one.better : [...(one.better ?? []), { add: ["shelf-pin-jig"], status: one.status }],
      };
      return [op];
    }
    case "profile": {
      const fr = faceFrame(f.face, d);
      const depth = f.through ? fr.maxDepth : f.depth;
      const inside = f.points.every((p) => p.u > 0 && p.v > 0 && p.u < fr.su && p.v < fr.sv);
      const print = "Print the shape full size from the shop drawing, or draw it on the part, and tape the pattern on.";
      if (f.through)
        return [
          pickMethod(what, [
            { need: ["curve-cut", "sand"], status: "ok", how: join(print, inside ? "Drill a starter hole inside the waste, then cut just outside the line and sand to it." : "Cut just outside the line and sand to it.")! },
            { need: ["curve-cut"], status: "ok", how: join(print, "Cut to the line.")! },
            { need: ["crosscut", "shape"], status: "workaround", how: join(print, "Saw straight kerfs to the line, knock out the waste, and rasp to the line.")! },
            { need: ["drill", "sand"], status: "rough", how: join(print, "Drill a row of holes inside the line, break out the waste, and sand to the line. Slow.")! },
          ], tools, depth),
        ];
      return [
        pickMethod(what, [
          { need: ["rout"], status: "ok", how: join(print, `Rout ${fl(depth)} deep freehand, staying inside the line, then clean up to it with a chisel.`)! },
          { need: ["drill", "chisel"], status: "ok", how: join(print, `Drill out most of the waste with a Forstner or spade bit to ${fl(depth)} deep, then chop and pare to the line.`)! },
          { need: ["drill", "shape"], status: "workaround", how: join(print, `Drill out the waste to ${fl(depth)} deep and file to the line.`)! },
          { need: ["drill", "sand"], status: "rough", how: join(print, "Drill out the waste and sand the bottom. Slow and uneven.")! },
        ], tools, depth),
      ];
    }
    case "edge-profile": {
      const corners = f.edges.filter((e) => EDGE_BY_ID.get(e)?.group === "corner");
      const longs = f.edges.filter((e) => EDGE_BY_ID.get(e)?.group !== "corner");
      const s = f.size;
      const ops: OpPlan[] = [];
      const name = f.profile === "chamfer" ? "chamfer" : f.profile === "cove" ? "cove" : "round-over";
      if (longs.length && f.profile === "cove")
        ops.push(
          pickMethod(`${fl(s)} cove on ${longs.length} edge${longs.length > 1 ? "s" : ""}`, [
            routMethod("cove", s, tools),
            { need: ["shape", "sand"], status: s <= inches(1 / 2) ? "workaround" : "rough", how: `Draw lines ${fl(s)} from the edge on both faces, rasp a hollow between them, and sand with paper wrapped around a dowel.` },
            { need: ["sand"], status: s <= inches(1 / 4) ? "rough" : "missing", how: "Sand a hollow with coarse paper wrapped around a dowel. Slow." },
          ], tools),
        );
      else if (longs.length)
        ops.push(pickMethod(`${fl(s)} ${name} on ${longs.length} edge${longs.length > 1 ? "s" : ""}`, edgeMethods(f.profile === "chamfer" ? "chamfer" : "round", s, tools), tools));
      if (corners.length) {
        const label = `${f.profile === "round" ? `Round ${corners.length} corner${corners.length > 1 ? "s" : ""} to a ${fl(s)} radius` : `Clip ${corners.length} corner${corners.length > 1 ? "s" : ""} ${fl(s)} at 45°`}`;
        if (f.profile === "chamfer") ops.push(planSawCut(sheet ? "sheet-cut" : "crosscut", T, Math.round(s * Math.SQRT2), tools, label));
        else
          ops.push(
            s <= inches(3 / 8)
              ? pickMethod(label, edgeMethods("round", s, tools), tools)
              : pickMethod(label, [
                  { need: ["curve-cut", "sand"], status: "ok", how: `Trace a ${fl(s * 2)} circle (a can or lid works) on each corner, cut just outside the line, and sand to it.` },
                  { need: ["rout"], status: "ok", how: "Rout with a template, or use a round-over bit for small radii." },
                  { need: ["crosscut", "shape"], status: "workaround", how: "Saw the corner off in three short straight cuts, then rasp and sand it round." },
                  { need: ["crosscut", "sand"], status: "rough", how: "Saw the corner off in three short straight cuts, then sand it round. Slow." },
                ], tools, T),
          );
      }
      return ops;
    }
    case "part-cut":
      return fitCutOps(f, d, sheet, tools, what);
    case "facets":
      return facetOps(f, d, sheet, tools);
    case "arc": {
      return [
        pickMethod(what, [
          { need: ["curve-cut", "sand"], status: "ok", how: `Bend a thin strip through three marks to draw the curve, cut just outside the line, and sand to it.` },
          { need: ["curve-cut"], status: "ok", how: "Bend a thin strip through three marks to draw the curve and cut to the line." },
          { need: ["crosscut", "shape"], status: "workaround", how: `Draw the curve, saw straight kerfs every 1/2" down to the line, knock out the waste, and rasp smooth.` },
          { need: ["crosscut", "chisel"], status: "workaround", how: `Draw the curve, saw straight kerfs every 1/2" down to the line, knock out the waste, and pare to the line.` },
          { need: ["crosscut", "sand"], status: "rough", how: `Draw the curve, saw kerfs every 1/2" down to the line, knock out the waste, and sand to the line. Slow.` },
        ], tools, T),
      ];
    }
  }
}

/**
 * Moved corners: each angled face is one flat cut. A face that runs straight
 * through the thickness, the width or the length is a saw cut along a line
 * marked on the faces it crosses; a face tilted every way (a corner taken
 * down) is marked at its corners and planed or rasped down to the lines.
 */
function facetOps(f: Facets, whole: Dims, sheet: boolean, tools: Tool[]): OpPlan[] {
  // With tenons added, the corners shape the body between them.
  const d = facetBody(f, whole);
  const [L, T, W] = d;
  const pts = f.points.map((p) => pointAt(p, d));
  const h = hullOf(pts);
  if (!h) return [];
  const faces = h.faces.filter((x) => !onBoxSide(x, d));
  const names = ["length", "thickness", "width"];
  return faces.map((face, i) => {
    const label = faces.length > 1 ? `Angled face ${i + 1} of ${faces.length}` : "Angled face";
    const corners = face.loop.map((k) => pts[k]);
    const span = (ax: number) => Math.max(...corners.map((p) => p[ax])) - Math.min(...corners.map((p) => p[ax]));
    const straight = [0, 1, 2].find((ax) => face.n[ax] === 0 && span(ax) >= d[ax] - 1);
    const mark = `Mark its ${face.loop.length} corners from the drawing`;
    if (straight !== undefined) {
      // A straight cut through one whole side: a line marked on the two sides it crosses.
      const across = [0, 1, 2].filter((ax) => ax !== straight);
      const line = Math.round(Math.hypot(span(across[0]), span(across[1])));
      const main = (Math.abs(face.n[across[0]]) >= Math.abs(face.n[across[1]]) ? across[0] : across[1]) as Axis;
      const tilt = Math.round(tiltFrom(face.n, main) * 2) / 2;
      // Saw it the way the rest of the plan saws: across the grain (a miter or a bevel), or along it (a taper).
      let op: Operation = main === 0 ? "crosscut" : "rip";
      let depth = T;
      let cutLength = line;
      let bevel = 0;
      if (straight === 2 && main === 0) [cutLength, bevel] = [W, tilt]; // bevel across the width
      else if (straight === 2) depth = W; // a taper through the width, marked on the edges
      else if (straight === 0) [op, depth, cutLength, bevel] = ["rip", main === 1 ? W : T, L, tilt]; // a bevel the whole length
      const sawn = planSawCut(sheet ? "sheet-cut" : op, depth, cutLength, tools, `${label}: saw straight through the ${names[straight]}`, 2, bevel);
      return { ...sawn, how: join(`${mark} and join them with straight lines on both sides (about ${tilt}° off square).`, sawn.how, op === "rip" ? needsStraightedge(tools, cutLength) : undefined) };
    }
    return pickMethod(`${label}: take the corner down to a flat`, [
      { need: ["crosscut", "plane"], status: "ok", how: `${mark}, saw off most of the waste, then plane down to the lines, checking with a straightedge both ways.` },
      { need: ["plane"], status: "ok", how: `${mark} and plane down to the lines, checking with a straightedge both ways.` },
      { need: ["crosscut", "shape"], status: "workaround", how: `${mark}, saw off most of the waste, then rasp down to the lines and check it's flat with a straightedge.` },
      { need: ["crosscut", "sand"], status: "rough", how: `${mark}, saw off most of the waste, then sand down to the lines on a flat block. Slow.` },
    ], tools, d[1]);
  });
}

/** Ways to clear a flat-bottomed channel or step. */
function clearChannel(label: string, depth: Ticks, tools: Tool[], first: Method[] = [], length?: Ticks): OpPlan {
  const guide = length !== undefined && length >= inches(24) ? " Guide long cuts with a clamped straightedge." : "";
  return pickMethod(
    label,
    [
      ...first,
      { need: ["circular-saw", "chisel"], status: "ok", how: `Set the saw ${fl(depth)} deep, cut both sides of the waste, then cut every 1/8" between them. Knock out the slivers and pare the bottom flat with a chisel.${guide}` },
      { need: ["crosscut", "chisel"], status: "ok", how: `Saw both sides to ${fl(depth)} deep, then chop out the waste with a chisel.` },
      { need: ["circular-saw", "shape"], status: "workaround", how: `Set the saw ${fl(depth)} deep, cut both sides, then cut every 1/8" between them. Knock out the slivers and file the bottom flat.${guide}` },
      { need: ["circular-saw", "sand"], status: "rough", how: `Set the saw ${fl(depth)} deep, cut both sides, then cut every 1/16" between them. Knock out the slivers and sand the bottom with paper on a block.${guide}` },
    ],
    tools,
    depth,
  );
}

function edgeMethods(profile: "chamfer" | "round", s: Ticks, tools: Tool[]): Method[] {
  const small = s <= inches(1 / 16);
  const med = s <= inches(1 / 8);
  const sandStatus: OpStatus = small ? "ok" : med ? "workaround" : s <= inches(1 / 4) ? "rough" : "missing";
  const m: Method[] = [routMethod(profile, s, tools)];
  if (profile === "chamfer") {
    m.push({ need: ["plane"], status: "ok", how: `Draw lines ${fl(s)} from the edge on both faces and plane down to them.` });
    if (s <= inches(3 / 8)) m.push({ need: ["shape"], status: "workaround", how: `Draw lines ${fl(s)} from the edge on both faces and file down to them.` });
    if (s >= inches(1 / 4))
      m.push({ need: ["circular-saw"], status: "workaround", how: "Tilt the saw to 45° and run it along a clamped straightedge. Long, straight edges only." });
  } else {
    if (s <= inches(3 / 8)) m.push({ need: ["shape", "sand"], status: "ok", how: `Draw lines ${fl(s)} from the edge, file a chamfer to them, then round it with sandpaper.` });
  }
  if (sandStatus !== "missing") m.push({ need: ["sand"], status: sandStatus, how: small ? "Ease the edge with 120 grit on a block." : "Sand the edge round with 80 grit on a block, then finer grits. Slow." });
  return m;
}

/** Steps for a cut made to fit another part: an angled saw cut for a butt, a notch for a fit-around. */
function fitCutOps(f: PartCut, d: Dims, sheet: boolean, tools: Tool[], what: string): OpPlan[] {
  const [L, T, W] = d;
  if (f.tenon) {
    // A mortise for a tenon coming in at an angle: drilled and chopped like any mortise, leaning to match.
    const { thickness, depth, angle } = f.tenon;
    const forstner = boringBitFor(tools, thickness);
    const twist = bitFor(tools, thickness);
    const bitId = forstner?.id ?? twist?.id ?? "bit-forstner-set";
    const bitName = forstner ? "a Forstner bit" : twist ? `the ${twist.name.toLowerCase()}` : "a bit";
    const lean = angle
      ? ` It leans ${angle}° to follow ${f.toName}: set a bevel gauge to ${angle}° beside the bit and keep the bit along it, and pare the walls to the same angle.`
      : "";
    return [
      pickMethod(what, [
        { need: ["drill", bitId, "chisel"], status: "ok", how: `Mark it from the tenon. Drill out most of the waste with ${bitName} (tape on the bit marks ${fl(depth)}), then square the walls with a chisel.${lean}` },
        { need: ["rout", "chisel"], status: angle ? "workaround" : "ok", how: `Rout it in shallow passes${angle ? " with the router tilted on a wedge-shaped base" : ""} and square the ends with a chisel.${lean}` },
        { need: ["drill", bitId], status: "workaround", how: `Drill a row of overlapping holes with ${bitName}, ${fl(depth)} deep. The ends stay round, so round the tenon's edges to fit.${lean}` },
      ], tools, undefined, "Needs a drill and bits."),
    ];
  }
  if (f.mode === "butt" && f.normal) {
    const [nx, ny, nz] = f.normal;
    const len = Math.hypot(nx, ny, nz) || 1;
    // Mostly across the length: a crosscut at a miter (across the width) and bevel (through the thickness).
    const across = Math.abs(nx) >= Math.max(Math.abs(ny), Math.abs(nz));
    const deg = (a: number) => Math.round((Math.atan2(Math.abs(a), Math.abs(across ? nx : nz)) * 180) / Math.PI * 2) / 2;
    const miter = across ? deg(nz) : 0;
    const bevel = across ? deg(ny) : 0;
    const angles = [miter ? `${miter}° across the width` : "", bevel ? `${bevel}° through the thickness` : ""].filter(Boolean).join(" and ");
    const op = planSawCut(sheet ? "sheet-cut" : across ? "crosscut" : "rip", T, across ? Math.round(W / Math.cos((miter * Math.PI) / 180)) : L, tools, what, 2, bevel);
    return [
      {
        ...op,
        how: join(
          `Hold the part in place against ${f.toName} and mark where it meets${angles ? ` (about ${angles})` : ""}, or set a bevel gauge from the drawing.`,
          op.how,
          !across || len === 0 ? needsStraightedge(tools, L) : undefined,
        ),
      },
    ];
  }
  if (f.form)
    // Coped to a turned or oval part: scribe its curve and shape to the line.
    return [
      pickMethod(what, [
        { need: ["curve-cut", "shape"], status: "ok", how: `Hold the part against ${f.toName} and scribe its curve onto the end (a pencil on a block, or a compass). Cut just outside the line, then rasp to it, checking the fit as you go.` },
        { need: ["crosscut", "chisel"], status: "ok", how: `Scribe the curve of ${f.toName} onto the end. Saw the waste off in short straight cuts, then pare to the line with a chisel (bevel down on the hollow).` },
        { need: ["crosscut", "shape"], status: "workaround", how: `Scribe the curve, saw the waste off in short straight cuts, then rasp and file to the line.` },
        { need: ["sand"], status: "rough", how: `Scribe the curve and sand to it over a can or dowel the size of ${f.toName} wrapped in sandpaper. Slow.` },
      ], tools, T),
    ];
  return [
    pickMethod(what, [
      { need: ["crosscut", "chisel"], status: "ok", how: `Hold the part against ${f.toName} and mark around it. Saw the sides of the notch to the lines, then chop out the waste with a chisel.` },
      { need: ["curve-cut", "drill"], status: "ok", how: `Mark around ${f.toName}, drill at the inside corners, and cut out the notch.` },
      { need: ["crosscut", "shape"], status: "workaround", how: "Mark it, saw kerfs every 1/4\" down to the line, knock out the waste and file it flat." },
      { need: ["crosscut", "sand"], status: "rough", how: "Mark it, saw kerfs down to the line, knock out the waste and sand it flat. Slow." },
    ], tools, T),
  ];
}

/** Rout a profile: fine with the right bit; with a router but no bit that size, buy the bit (or use the nearest). */
function routMethod(profile: RouterProfile, s: Ticks, tools: Tool[]): Method {
  const name = profile === "chamfer" ? "chamfer" : profile === "cove" ? "cove" : "round-over";
  const set = tools.find((t) => t.routerBits?.profile === profile);
  if (!set) return { need: ["rout"], status: "ok", how: `Rout with a ${fl(s)} ${name} bit.` };
  if (hasRouterBit(tools, profile, s)) return { need: ["rout", set.id], status: "ok", how: `Rout with the ${fl(s)} ${name} bit${profile === "cove" ? ", in two passes" : ""}.` };
  const sizes = routerBitSizes(tools, profile);
  const near = sizes.length ? sizes.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a)) : null;
  return {
    need: ["rout", set.id],
    status: "workaround",
    how: `There's no ${fl(s)} ${name} bit in your set${near !== null ? `: buy one, or change the size to ${fl(near)} to use the bit you have` : ""}.`,
  };
}

// ---------------------------------------------------------------------------
// Joint steps

/** Metal, clay and glass don't take wood glue: they're bonded with epoxy. */
const bonded = (p: Part) => !!p.form && p.form.kind !== "bent" && madeOf(p) !== "wood";

export function jointOps(j: Joint, a: Part, b: Part, screw: Screw | null, tools: Tool[]): OpPlan[] {
  // The step's heading names both parts, so these lines don't: identical joints
  // (left and right sides, say) then read the same and the plan lists them once.
  const ops: OpPlan[] = [];
  const has = (id: string) => !!findTool(tools, id)?.owned;
  const ownedDrill = has("drill");
  const ownedDriver = has("driver") || ownedDrill;
  const driveTool = has("driver") ? "driver" : "drill";
  const clamps = has("clamps");
  const glue = j.type === "glue" || !!j.glue;
  const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? "" : "s"}`;
  /** Glue and clamp, for joints with nothing else holding them while it sets. */
  const glueUp = (label: string, how: string) =>
    ops.push(
      clamps
        ? { label, status: "ok", tools: ["clamps"], how }
        : {
            label,
            status: "workaround",
            tools: [],
            how: `${how} No clamps: use weights, a ratchet strap or tape stretched across the joint, and leave it an hour.`,
            better: [{ add: ["clamps"], status: "ok" }],
          },
    );
  switch (j.type) {
    case "mortise-tenon":
      ops.push({ label: "Test-fit the tenon in its mortise", status: "ok", tools: [], how: "Snug, pushed in by hand. Pare the cheeks if it's tight; glue a veneer shim on if it's loose." });
      glueUp("Glue the mortise walls and tenon cheeks, and clamp", "Clamp across the joint until glue beads out, check it's square, and leave it 30 minutes.");
      return ops;
    case "miter":
      glueUp("Dry-fit the miter, then glue and clamp", "Check the corner with a square. Size the end grain with a thin coat of glue first, then glue both faces.");
      return ops;
    case "housing":
    case "half-lap":
      ops.push({ label: j.type === "housing" ? "Test-fit it in the cut" : "Test-fit the half-lap", status: "ok", tools: [], how: "It should slide in with hand pressure. If it's tight, sand or pare the cut, not the part going in." });
      if (glue) glueUp("Glue and clamp", "Glue the cut's walls, slide it home and clamp until glue beads out.");
      if (j.type === "housing" && screw && j.count > 0)
        ops.push(ownedDriver ? { label: `Drive ${j.count} × ${screw.name}`, status: "ok", tools: [driveTool] } : { label: `Drive ${j.count} × ${screw.name}`, status: "missing", tools: [], how: "Needs a driver or drill." });
      return ops;
    case "glue":
      if (bonded(a) || bonded(b)) glueUp("Bond with epoxy", "Scuff both faces with 120 grit, spread 5-minute epoxy thinly and hold them together until it sets.");
      else glueUp("Glue and clamp", "Spread glue on both faces, clamp until it beads out, wipe it off and leave it 30 minutes.");
      return ops;
    case "weld":
      ops.push(
        has("welder")
          ? { label: "Weld", status: "ok", tools: ["welder"], how: "Clean to bright metal and fit it tight (cope a tube end to the tube it meets). Tack opposite sides, check it's square, weld out and grind smooth." }
          : { label: "Weld", status: "missing", tools: [], how: "Have a metal shop weld it. The shop that bends the tubes can weld the frame too.", better: [{ add: ["welder"], status: "ok" }] },
      );
      return ops;
    case "hinge": {
      if (!screw) return ops;
      const n = j.count;
      if (screw.diameter) {
        // Cup hinges: a 35 mm hole in the door, the mounting plate screwed to the case.
        const label = `Bore ${plural(n, "hinge cup")} in the door, 35 mm (1-3/8") wide and 1/2" deep, 7/8" in from its hinged edge`;
        if (ownedDrill && has("bit-forstner-set"))
          ops.push({ label, status: "ok", tools: ["drill", "bit-forstner-set"], how: "Tape the bit at 1/2\" so it can't go through. A hinge-boring jig keeps each cup square and the right distance in." });
        else
          ops.push({
            label,
            status: "missing",
            tools: ownedDrill ? ["drill"] : [],
            how: "Needs a 35 mm (1-3/8\") Forstner bit.",
            better: [{ add: ownedDrill ? ["bit-forstner-set"] : ["drill", "bit-forstner-set"], status: "ok" }],
          });
        ops.push({
          label: "Screw the hinges in, hang it and adjust",
          status: ownedDriver ? "ok" : "missing",
          tools: ownedDriver ? [driveTool] : [],
          how:
            screw.id === "hinge-cup-flap"
              ? "Screw the plates to the case and check it closes flush. Fit a lid stay on each side so it stops level when open."
              : "Screw the plates to the case, then turn the hinges' adjusting screws until the gaps are even all round.",
        });
      } else {
        const tool = has("chisels") ? "chisels" : has("router") ? "router" : null;
        ops.push({
          label: `Cut ${plural(n, "hinge mortise")} in each part, as deep as a leaf is thick`,
          status: tool ? "ok" : "missing",
          tools: tool ? [tool] : [],
          how: "Trace each leaf with a knife, chop the outline and pare out the waste. The pins sit just past the front edge.",
          better: tool ? undefined : [{ add: ["chisels"], status: "ok" }],
        });
        ops.push({ label: "Drill pilot holes and screw the hinges on", status: ownedDriver ? "ok" : "missing", tools: ownedDriver ? [driveTool] : [], how: "One screw per leaf first; check the swing, then add the rest." });
      }
      return ops;
    }
    case "dowel": {
      if (!screw) return ops;
      const bit = bitFor(tools, screw.diameter ?? screw.pilotSoft);
      const depthA = Math.round(screw.length / 2 + inches(1 / 16));
      const label = `Drill ${plural(j.count, "dowel hole")} (${fl(screw.diameter ?? 0)}), ${fl(depthA)} deep in each part`;
      if (!ownedDrill || !bit) ops.push({ label, status: "missing", tools: ownedDrill ? ["drill"] : [], how: ownedDrill ? `Needs a ${fl(screw.diameter ?? 0)} drill bit.` : "Needs a drill." });
      else if (has("dowel-jig")) ops.push({ label, status: "ok", tools: ["dowel-jig", "drill", bit.id], how: "Clamp the jig on the same reference face for both parts." });
      else
        ops.push({
          label,
          status: "workaround",
          tools: ["drill", bit.id],
          how: "Mark both parts from the same edge with a square, drill one, then mark the other with dowel centers. Tape on the bit makes a depth stop.",
          better: [{ add: ["dowel-jig"], status: "ok" }],
        });
      glueUp("Glue the dowels and faces, press together and clamp", "Clamp until glue beads out and leave it 30 minutes.");
      return ops;
    }
    case "pocket-screw":
    case "screw": {
      if (!screw || j.count <= 0) {
        if (glue) glueUp("Glue and clamp", "Spread glue on both faces and clamp until it beads out.");
        return ops;
      }
      if (j.type === "pocket-screw") {
        if (has("pocket-jig") && ownedDrill) ops.push({ label: `Drill ${plural(j.count, "pocket hole")} in ${a.name}`, status: "ok", tools: ["pocket-jig", "drill"] });
        else
          ops.push({
            label: `Drill ${plural(j.count, "pocket hole")} in ${a.name}`,
            status: "missing",
            tools: [],
            how: "Needs a pocket hole jig. Or switch this joint to face screws, which your tools can do.",
            better: [{ add: ["pocket-jig"], status: "ok" }],
          });
      } else {
        const hard = getSpecies(b.speciesId).type === "hardwood" || getSpecies(a.speciesId).type === "hardwood";
        const pilot = hard ? screw.pilotHard : screw.pilotSoft;
        const bit = bitFor(tools, pilot);
        const sink = has("bit-countersink");
        const label = `Drill ${sink ? "and countersink " : ""}${plural(j.count, "pilot hole")} (${formatLength(pilot)})`;
        if (ownedDrill && bit) ops.push({ label, status: "ok", tools: ["drill", bit.id, ...(sink ? ["bit-countersink"] : [])] });
        else ops.push({ label, status: "missing", tools: ownedDrill ? ["drill"] : [], how: ownedDrill ? `Needs a ${formatLength(pilot)} drill bit.` : "Needs a drill." });
      }
      const drive = `${glue ? "Glue and drive" : "Drive"} ${j.count} × ${screw.name}`;
      ops.push(
        ownedDriver
          ? { label: drive, status: "ok", tools: [driveTool], how: glue ? "The screws clamp it while the glue sets. Wipe off the squeeze-out." : undefined }
          : { label: drive, status: "missing", tools: [], how: "Needs a driver or drill." },
      );
      return ops;
    }
  }
  return ops;
}

/** Which unowned tools would improve the most steps. */
export function toolSuggestions(ops: OpPlan[], tools: Tool[]): { tool: Tool; steps: number; fixes: number }[] {
  const count = new Map<string, { steps: number; fixes: number }>();
  for (const op of ops) {
    if (op.status === "ok" || !op.better?.length) continue;
    // Only single-tool upgrades: "buy this one thing".
    const singles = new Map<string, OpStatus>();
    for (const b of op.better) if (b.add.length === 1) {
      const prev = singles.get(b.add[0]);
      if (!prev || RANK[b.status] < RANK[prev]) singles.set(b.add[0], b.status);
    }
    for (const [id, st] of singles) {
      const c = count.get(id) ?? { steps: 0, fixes: 0 };
      c.steps++;
      if (st === "ok") c.fixes++;
      count.set(id, c);
    }
  }
  return [...count.entries()]
    .map(([id, c]) => ({ tool: findTool(tools, id)!, ...c }))
    .filter((x) => x.tool && !x.tool.owned)
    .sort((a, b) => b.steps - a.steps || b.fixes - a.fixes)
    .slice(0, 5);
}
