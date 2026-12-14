/**
 * Build plan generation: cut list, shopping list, hardware, and a check that
 * every cut and hole can be made with a tool you own.
 *
 * The plan is always derived from the design and never edited by hand.
 */
import { getStock, type Stock } from "./catalog";
import { getScrew, type Screw } from "./hardware";
import { jointGeometry, jointIssues } from "./joints";
import { partIssues, type Joint, type Part, type Project } from "./model";
import { getSpecies, type Species } from "./species";
import { bitFor, findTool, type Accuracy, type Operation, type Tool } from "./tools";
import { boardFeet, formatLength, inches, toInches, type Ticks } from "./units";

export type OpStatus = "ok" | "workaround" | "rough" | "missing";

export interface OpPlan {
  /** What to do, e.g. "Crosscut to 29-1/2\"". */
  label: string;
  status: OpStatus;
  /** Tool ids, in the order they're used. */
  tools: string[];
  /** How, in a sentence, for workarounds and warnings. */
  how?: string;
}

export interface CutGroup {
  key: string;
  stock: Stock;
  species: Species;
  length: Ticks;
  width: Ticks;
  qty: number;
  parts: Part[];
  boardFeet: number;
  ops: OpPlan[];
}

export interface BoardBuy {
  stock: Stock;
  species: Species;
  length: Ticks;
  count: number;
  /** Cut lengths from each board, for the "how to cut your boards" layout. */
  boards: { cuts: { length: Ticks; width: Ticks; name: string }[]; waste: Ticks }[];
}

export interface SheetBuy {
  stock: Stock;
  species: Species;
  count: number;
  areaUsed: number; // fraction of the bought sheets used
}

export interface ScrewBuy {
  screw: Screw;
  count: number;
  boxes: number;
}

export interface AssemblyStep {
  joint: Joint;
  a: Part;
  b: Part;
  screw: Screw;
  ops: OpPlan[];
}

export interface Plan {
  cutList: CutGroup[];
  boards: BoardBuy[];
  sheets: SheetBuy[];
  screws: ScrewBuy[];
  assembly: AssemblyStep[];
  toolsUsed: Tool[];
  warnings: string[];
  totals: { parts: number; boardFeet: number };
}

// ---------------------------------------------------------------------------
// Picking tools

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
 */
export function planSawCut(
  op: Operation,
  depth: Ticks,
  cutLength: Ticks,
  tools: Tool[],
  label: string,
  required: Accuracy = 2,
): OpPlan {
  const candidates: Candidate[] = [];
  for (const tool of tools) {
    if (!tool.owned) continue;
    for (const cap of tool.caps) {
      if (cap.op !== op) continue;
      const max = cap.maxDepth ?? Infinity;
      let passes = 0;
      let how: string | undefined;
      if (depth <= max) passes = 1;
      else if (cap.flipToDeepen && depth <= 2 * max) {
        passes = 2;
        how = `Cut ${formatLength(Math.ceil(depth / 2))} deep, flip the piece, and cut from the other side.`;
      } else continue;
      const effort = (toInches(cutLength) * toInches(depth)) / cap.speed + passes;
      candidates.push({ tool, passes, effort, accuracy: cap.accuracy, how });
    }
  }
  // Thick square stock: score all four sides with a power saw, finish the core by hand.
  if (op === "crosscut" && Math.abs(cutLength - depth) <= inches(1 / 2)) {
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
    how: `None of your tools can cut ${formatLength(depth)} deep.`,
  };
}

function needsStraightedge(tools: Tool[], cutLength: Ticks): string | undefined {
  if (cutLength < inches(24)) return undefined;
  const se = findTool(tools, "straightedge");
  if (se?.owned) return "Clamp the straightedge guide on the line.";
  return "Clamp the factory edge of a scrap sheet or a straight board as a guide.";
}

// ---------------------------------------------------------------------------
// Cut list

function partOps(p: Part, stock: Stock, tools: Tool[]): OpPlan[] {
  const ops: OpPlan[] = [];
  const t = stock.thickness;
  if (stock.kind === "sheet") {
    if (p.width < stock.width) {
      const op = planSawCut("sheet-cut", t, p.length, tools, `Rip to ${formatLength(p.width)} wide`);
      op.how = [op.how, needsStraightedge(tools, p.length)].filter(Boolean).join(" ") || undefined;
      ops.push(op);
    }
    if (p.length < stock.lengths[0]) {
      const op = planSawCut("sheet-cut", t, p.width, tools, `Crosscut to ${formatLength(p.length)} long`);
      op.how = [op.how, needsStraightedge(tools, p.width)].filter(Boolean).join(" ") || undefined;
      ops.push(op);
    }
    return ops;
  }
  if (p.width < stock.width) {
    const op = planSawCut("rip", t, p.length, tools, `Rip to ${formatLength(p.width)} wide`);
    op.how = [op.how, needsStraightedge(tools, p.length)].filter(Boolean).join(" ") || undefined;
    ops.push(op);
  }
  if (!stock.lengths.includes(p.length))
    ops.push(planSawCut("crosscut", t, p.width, tools, `Crosscut to ${formatLength(p.length)} long`));
  return ops;
}

export function buildCutList(parts: Part[], tools: Tool[]): CutGroup[] {
  const groups = new Map<string, CutGroup>();
  for (const p of parts) {
    const stock = getStock(p.stockId);
    const species = getSpecies(p.speciesId);
    const key = `${stock.id}|${species.id}|${p.length}|${p.width}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        stock,
        species,
        length: p.length,
        width: p.width,
        qty: 0,
        parts: [],
        boardFeet: 0,
        ops: partOps(p, stock, tools),
      };
      groups.set(key, g);
    }
    g.qty++;
    g.parts.push(p);
    g.boardFeet += stock.kind === "board" ? boardFeet(stock.thickness, p.width, p.length) : 0;
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.stock.kind.localeCompare(b.stock.kind) ||
      b.stock.thickness - a.stock.thickness ||
      a.stock.name.localeCompare(b.stock.name) ||
      a.species.name.localeCompare(b.species.name) ||
      b.length - a.length ||
      b.width - a.width,
  );
}

// ---------------------------------------------------------------------------
// Shopping list

/**
 * Fit part lengths onto boards sold in standard lengths. First-fit decreasing
 * onto the longest board, then each board is swapped for the shortest sold
 * length that still holds its cuts. Kerf is allowed between cuts.
 */
export function packBoards(
  cuts: { length: Ticks; width: Ticks; name: string }[],
  lengths: Ticks[],
  kerf: Ticks,
): { length: Ticks; cuts: { length: Ticks; width: Ticks; name: string }[]; used: Ticks }[] {
  const sorted = [...cuts].sort((a, b) => b.length - a.length);
  const longest = Math.max(...lengths);
  const bins: { cuts: typeof cuts; used: Ticks }[] = [];
  for (const c of sorted) {
    const bin = bins.find((b) => b.used + kerf + c.length <= longest);
    if (bin) {
      bin.used += kerf + c.length;
      bin.cuts.push(c);
    } else bins.push({ cuts: [c], used: c.length });
  }
  const asc = [...lengths].sort((a, b) => a - b);
  return bins.map((b) => ({ ...b, length: asc.find((l) => l >= b.used) ?? longest }));
}

/**
 * Estimate full sheets with simple strip packing: parts sorted by width, laid
 * in strips across the sheet with grain running the long way. Phase three
 * replaces this with a real sheet layout.
 */
export function packSheets(
  pieces: { length: Ticks; width: Ticks }[],
  sheetLen: Ticks,
  sheetWidth: Ticks,
  kerf: Ticks,
): number {
  if (!pieces.length) return 0;
  const sorted = [...pieces].sort((a, b) => b.width - a.width || b.length - a.length);
  // Each sheet holds strips (rips across the width); each strip holds pieces along the length.
  const sheets: { usedWidth: number; strips: { width: number; usedLen: number }[] }[] = [];
  for (const p of sorted) {
    let placed = false;
    for (const s of sheets) {
      for (const strip of s.strips)
        if (p.width <= strip.width && strip.usedLen + kerf + p.length <= sheetLen) {
          strip.usedLen += kerf + p.length;
          placed = true;
          break;
        }
      if (placed) break;
      const need = (s.strips.length ? kerf : 0) + p.width;
      if (s.usedWidth + need <= sheetWidth) {
        s.usedWidth += need;
        s.strips.push({ width: p.width, usedLen: p.length });
        placed = true;
        break;
      }
    }
    if (!placed) sheets.push({ usedWidth: p.width, strips: [{ width: p.width, usedLen: p.length }] });
  }
  return sheets.length;
}

// ---------------------------------------------------------------------------
// Assembly (screw joints)

function jointOps(j: Joint, a: Part, b: Part, screw: Screw, tools: Tool[]): OpPlan[] {
  const ops: OpPlan[] = [];
  const has = (id: string) => !!findTool(tools, id)?.owned;
  const ownedDrill = has("drill");
  const ownedDriver = has("driver") || ownedDrill;
  const driveTool = has("driver") ? "driver" : "drill";
  if (j.type === "pocket-screw") {
    if (has("pocket-jig") && ownedDrill)
      ops.push({ label: `Drill ${j.count} pocket holes in "${a.name}"`, status: "ok", tools: ["pocket-jig", "drill"] });
    else
      ops.push({
        label: `Drill ${j.count} pocket holes in "${a.name}"`,
        status: "missing",
        tools: [],
        how: "Needs a pocket hole jig. Or switch this joint to face screws, which your tools can do.",
      });
  } else {
    const hard = getSpecies(b.speciesId).type === "hardwood" || getSpecies(a.speciesId).type === "hardwood";
    const pilot = hard ? screw.pilotHard : screw.pilotSoft;
    const bit = bitFor(tools, pilot);
    const label = `Drill ${j.count} pilot holes (${formatLength(pilot)}) through "${a.name}" into "${b.name}"`;
    if (ownedDrill && bit) ops.push({ label, status: "ok", tools: ["drill", bit.id] });
    else
      ops.push({
        label,
        status: "missing",
        tools: ownedDrill ? ["drill"] : [],
        how: ownedDrill ? `Needs a ${formatLength(pilot)} drill bit.` : "Needs a drill.",
      });
    if (has("bit-countersink"))
      ops.push({ label: "Countersink each hole so the heads sit flush", status: "ok", tools: ["drill", "bit-countersink"] });
  }
  if (has("clamps"))
    ops.push({ label: `Clamp "${a.name}" to "${b.name}"`, status: "ok", tools: ["clamps"] });
  ops.push(
    ownedDriver
      ? { label: `Drive ${j.count} x ${screw.name}`, status: "ok", tools: [driveTool] }
      : { label: `Drive ${j.count} x ${screw.name}`, status: "missing", tools: [], how: "Needs a driver or drill." },
  );
  return ops;
}

// ---------------------------------------------------------------------------

export function buildPlan(project: Project, tools: Tool[]): Plan {
  const { parts, joints, settings } = project;
  const warnings: string[] = [];
  const byId = new Map(parts.map((p) => [p.id, p]));

  for (const p of parts) for (const i of partIssues(p)) warnings.push(`${p.name}: ${i}`);
  for (const j of joints) {
    const a = byId.get(j.a)?.name ?? "?";
    const b = byId.get(j.b)?.name ?? "?";
    for (const i of jointIssues(j, byId)) warnings.push(`Joint ${a} → ${b}: ${i}`);
  }

  const cutList = buildCutList(parts, tools);

  // Boards
  const boardGroups = new Map<string, { stock: Stock; species: Species; cuts: { length: Ticks; width: Ticks; name: string }[] }>();
  const sheetGroups = new Map<string, { stock: Stock; species: Species; pieces: { length: Ticks; width: Ticks }[] }>();
  for (const p of parts) {
    const stock = getStock(p.stockId);
    const species = getSpecies(p.speciesId);
    const key = `${stock.id}|${species.id}`;
    if (stock.kind === "board") {
      if (p.length > Math.max(...stock.lengths)) continue; // reported as a part issue
      const g = boardGroups.get(key) ?? { stock, species, cuts: [] };
      g.cuts.push({ length: p.length, width: p.width, name: p.name });
      boardGroups.set(key, g);
    } else {
      const g = sheetGroups.get(key) ?? { stock, species, pieces: [] };
      g.pieces.push({ length: p.length, width: p.width });
      sheetGroups.set(key, g);
    }
  }
  const boards: BoardBuy[] = [];
  for (const g of boardGroups.values()) {
    const packed = packBoards(g.cuts, g.stock.lengths, settings.kerf);
    const byLen = new Map<Ticks, typeof packed>();
    for (const b of packed) byLen.set(b.length, [...(byLen.get(b.length) ?? []), b]);
    for (const [length, list] of [...byLen.entries()].sort((a, b) => b[0] - a[0]))
      boards.push({
        stock: g.stock,
        species: g.species,
        length,
        count: list.length,
        boards: list.map((b) => ({ cuts: b.cuts, waste: b.length - b.used })),
      });
  }
  boards.sort((a, b) => a.stock.name.localeCompare(b.stock.name) || b.length - a.length);

  const sheets: SheetBuy[] = [];
  for (const g of sheetGroups.values()) {
    const fits = g.pieces.filter((p) => p.length <= g.stock.lengths[0] && p.width <= g.stock.width);
    const count = packSheets(fits, g.stock.lengths[0], g.stock.width, settings.kerf);
    const area = fits.reduce((s, p) => s + p.length * p.width, 0);
    sheets.push({
      stock: g.stock,
      species: g.species,
      count,
      areaUsed: count ? area / (count * g.stock.lengths[0] * g.stock.width) : 0,
    });
  }

  // Joints and hardware
  const assembly: AssemblyStep[] = [];
  const screwCounts = new Map<string, number>();
  for (const j of joints) {
    const a = byId.get(j.a);
    const b = byId.get(j.b);
    if (!a || !b || !jointGeometry(a, b)) continue;
    const screw = getScrew(j.screwId);
    screwCounts.set(screw.id, (screwCounts.get(screw.id) ?? 0) + j.count);
    assembly.push({ joint: j, a, b, screw, ops: jointOps(j, a, b, screw, tools) });
  }
  const screws: ScrewBuy[] = [...screwCounts.entries()].map(([id, count]) => {
    const screw = getScrew(id);
    // buy ~10% extra for strip-outs and drops
    return { screw, count, boxes: Math.ceil(Math.ceil(count * 1.1) / screw.boxOf) };
  });

  // Tools used + missing
  const allOps = [...cutList.flatMap((g) => g.ops), ...assembly.flatMap((s) => s.ops)];
  const usedIds = new Set(allOps.flatMap((o) => o.tools));
  if (parts.length) usedIds.add("tape");
  const toolsUsed = tools.filter((t) => usedIds.has(t.id) && t.owned);
  const missing = allOps.filter((o) => o.status === "missing");
  if (missing.length)
    warnings.push(
      `${missing.length} step${missing.length > 1 ? "s" : ""} need${missing.length > 1 ? "" : "s"} a tool you don't own. See the cut list and assembly sections.`,
    );
  const rough = allOps.filter((o) => o.status === "rough").length;
  if (rough) warnings.push(`${rough} cut${rough > 1 ? "s" : ""} can only be made rough with your tools.`);

  return {
    cutList,
    boards,
    sheets,
    screws,
    assembly,
    toolsUsed,
    warnings,
    totals: { parts: parts.length, boardFeet: cutList.reduce((s, g) => s + g.boardFeet, 0) },
  };
}
