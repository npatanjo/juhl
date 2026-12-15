/**
 * Build plan generation: cut list, shopping list, layouts, assembly, finishing,
 * and a check that every cut and hole can be made with a tool you own.
 *
 * The plan is always derived from the design and never edited by hand.
 */
import { getStock, type Stock } from "./catalog";
import { featuresKey, type Dims, type Feature } from "./features";
import type { Axis } from "./geometry";
import { mirrorFeatures } from "./mirror";
import { findFinish, type Finish } from "./finishes";
import { findScrew, type Screw } from "./hardware";
import { cutSpec, jointIssues, jointPresent, partFeatures, TENON_CUT } from "./joints";
import { packBoards, layoutSheets, type BoardCut, type SheetLayout } from "./layout";
import { isMade, localSize, partIssues, type BoardPart, type Joint, type Part, type Project } from "./model";
import { buildMadeList, kindOf, madeShopping, type MadeGroup, type MaterialBuy } from "./made";
import { getSpecies, type Species } from "./species";
import { featureOps, jointOps, needsStraightedge, planSawCut, tenonOps, toolSuggestions, type OpPlan } from "./steps";
import type { Tool } from "./tools";
import { boardFeet, formatLength, type Ticks } from "./units";

export { planSawCut } from "./steps";
export type { OpPlan, OpStatus } from "./steps";
export { packBoards, packSheets } from "./layout";

export interface CutGroup {
  key: string;
  /** Letter used on drawings, layouts and labels: A, B, C... */
  label: string;
  stock: Stock;
  species: Species;
  /** Length as cut: the part's length plus any tenons. */
  length: Ticks;
  width: Ticks;
  /** Size as cut, [length, thickness, width], for drawings. */
  dims: [Ticks, Ticks, Ticks];
  qty: number;
  parts: Part[];
  /** Cuts and shaping, including cuts made by joints (tenons too). */
  features: Feature[];
  boardFeet: number;
  ops: OpPlan[];
}

export interface BoardBuy {
  stock: Stock;
  species: Species;
  length: Ticks;
  count: number;
  /** Cut lengths from each board, for the "how to cut your boards" layout. */
  boards: { cuts: BoardCut[]; waste: Ticks }[];
}

export interface SheetBuy {
  stock: Stock;
  species: Species;
  count: number;
  areaUsed: number; // fraction of the bought sheets used
  layouts: SheetLayout[];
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
  screw: Screw | null;
  ops: OpPlan[];
}

export interface FinishStep {
  finish: Finish;
  parts: Part[];
  /** Surface area in square feet (all faces). */
  area: number;
  quarts: number;
}

export interface Plan {
  cutList: CutGroup[];
  /** Turned, thrown, bent, upholstered and bought parts. Labels continue after the cut list. */
  made: MadeGroup[];
  /** What to buy for made parts besides lumber (clay, tube, fabric, foam, hardware). */
  materials: MaterialBuy[];
  boards: BoardBuy[];
  sheets: SheetBuy[];
  screws: ScrewBuy[];
  glue: boolean;
  assembly: AssemblyStep[];
  finishing: FinishStep[];
  toolsUsed: Tool[];
  suggestions: { tool: Tool; steps: number; fixes: number }[];
  warnings: string[];
  totals: { parts: number; boardFeet: number };
  /** Part id -> cut list label. */
  labels: Map<string, string>;
}

// ---------------------------------------------------------------------------
// Cut list

function sizeOps(part: Part, stock: Stock, tools: Tool[], length: Ticks = part.length): OpPlan[] {
  const p = { ...part, length };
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

/** A, B, ... Z, AA, AB ... */
export function labelFor(i: number): string {
  let s = "";
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

/** Half turns about each of a board's own axes, as pairs of mirrors. */
const HALF_TURNS: Axis[][] = [[], [1, 2], [0, 2], [0, 1]];

/**
 * A key for a part's cuts that's the same for a part turned end for end or
 * over: the legs of a table, mortised on their two inside faces, are four of
 * one part, not four different ones. (Mirror images stay apart.)
 */
function turnedKey(features: Feature[], d: Dims): string {
  if (!features.length) return "";
  return HALF_TURNS.map((axes) => shapeKey(mirrorFeatures(features, axes, d) ?? [])).sort()[0];
}

/** Cuts by shape alone: which part a cut was fitted to doesn't matter, so left and right rails match. */
const shapeKey = (features: Feature[]) =>
  features
    .map((f) => featuresKey([f.type === "part-cut" ? { ...f, to: "" } : f]))
    .sort()
    .join(",");

export function buildCutList(parts: BoardPart[], tools: Tool[], joints: Joint[] = []): CutGroup[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const groups = new Map<string, CutGroup>();
  for (const p of parts) {
    const stock = getStock(p.stockId);
    const species = getSpecies(p.speciesId);
    const spec = cutSpec(p, joints, byId);
    const features = spec.features;
    const d = spec.dims;
    const key = `${stock.id}|${species.id}|${d[0]}|${p.width}|${turnedKey(features, d)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        label: "",
        stock,
        species,
        length: d[0],
        width: p.width,
        dims: [d[0], d[1], d[2]],
        qty: 0,
        parts: [],
        features,
        boardFeet: 0,
        ops: [
          ...sizeOps(p, stock, tools, d[0]),
          ...features.filter((f) => !f.id.startsWith(TENON_CUT)).flatMap((f) => featureOps(f, d, stock, tools)),
          ...tenonOps(spec.tenons, d, tools),
        ],
      };
      groups.set(key, g);
    }
    g.qty++;
    g.parts.push(p);
    g.boardFeet += stock.kind === "board" ? boardFeet(stock.thickness, p.width, d[0]) : 0;
  }
  const list = [...groups.values()].sort(
    (a, b) =>
      a.stock.kind.localeCompare(b.stock.kind) ||
      b.stock.thickness - a.stock.thickness ||
      a.stock.name.localeCompare(b.stock.name) ||
      a.species.name.localeCompare(b.species.name) ||
      b.length - a.length ||
      b.width - a.width ||
      a.features.length - b.features.length,
  );
  list.forEach((g, i) => (g.label = labelFor(i)));
  return list;
}

// ---------------------------------------------------------------------------

const isBoard = (p: Part): p is BoardPart => !isMade(p);

/** Made kinds that are wood, so they can take joint cuts. */
const WOOD_MADE = new Set(["turned-wood", "shaped-wood", "bent-wood"]);

/** Made wooden parts with different cuts go on different lines. */
const madeCutKey = (joints: Joint[], byId: Map<string, Part>) => (p: Part) =>
  WOOD_MADE.has(kindOf(p as Part & { form: NonNullable<Part["form"]> })) ? shapeKey(partFeatures(p, joints, byId)) : "";

/** The letter each part has in the plan: cut list first, then made parts (as the plan lists them). */
export function partLabels(parts: Part[], tools: Tool[], joints: Joint[]): Map<string, string> {
  const m = new Map<string, string>();
  const cutList = buildCutList(parts.filter(isBoard), tools, joints);
  for (const g of cutList) for (const p of g.parts) m.set(p.id, g.label);
  for (const g of buildMadeList(parts, tools, labelFor, cutList.length, madeCutKey(joints, new Map(parts.map((p) => [p.id, p]))))) for (const p of g.parts) m.set(p.id, g.label);
  return m;
}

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

  const cutParts = parts.filter(isBoard);
  const cutList = buildCutList(cutParts, tools, joints);
  const made = buildMadeList(parts, tools, labelFor, cutList.length, madeCutKey(joints, byId));
  // Wooden made parts take joint cuts and trims like boards do (a mortise in a turned leg).
  for (const g of made) {
    if (g.route !== "make" || !WOOD_MADE.has(g.kind)) continue;
    const p = g.parts[0];
    const cuts = partFeatures(p, joints, byId);
    if (cuts.length) g.ops.push(...cuts.flatMap((f) => featureOps(f, g.dims, getStock(p.stockId), tools)));
  }
  const labels = new Map<string, string>();
  const cutLength = new Map<string, Ticks>();
  for (const g of cutList)
    for (const p of g.parts) {
      labels.set(p.id, g.label);
      cutLength.set(p.id, g.length);
    }

  // Boards
  const boardGroups = new Map<string, { stock: Stock; species: Species; cuts: BoardCut[] }>();
  const sheetGroups = new Map<string, { stock: Stock; species: Species; pieces: { length: Ticks; width: Ticks; name: string; label: string }[] }>();
  for (const p of cutParts) {
    const stock = getStock(p.stockId);
    const species = getSpecies(p.speciesId);
    const key = `${stock.id}|${species.id}`;
    const label = labels.get(p.id) ?? "";
    const length = cutLength.get(p.id) ?? p.length;
    if (stock.kind === "board") {
      if (length > Math.max(...stock.lengths)) continue; // reported as a part issue
      const g = boardGroups.get(key) ?? { stock, species, cuts: [] };
      g.cuts.push({ length, width: p.width, name: p.name, label });
      boardGroups.set(key, g);
    } else {
      const g = sheetGroups.get(key) ?? { stock, species, pieces: [] };
      g.pieces.push({ length, width: p.width, name: p.name, label });
      sheetGroups.set(key, g);
    }
  }
  // Turning blanks come from boards too.
  for (const g of made) {
    const b = g.blank;
    if (!b) continue;
    const longest = Math.max(...b.stock.lengths);
    for (const piece of b.pieces)
      if (piece.length > longest)
        warnings.push(
          `${g.parts[0].name}: the ${b.mode === "shaped" ? "" : "turning "}blank (${formatLength(piece.length)}) is longer than any ${b.stock.name} sold. Glue it up end to end, buy a turning blank this long, or have it turned.`,
        );
    for (const p of g.parts) {
      for (const piece of b.pieces)
        for (let i = 0; i < piece.count; i++) {
          if (piece.length > longest) continue;
          const key = `${b.stock.id}|${b.species.id}`;
          const bg = boardGroups.get(key) ?? { stock: b.stock, species: b.species, cuts: [] };
          bg.cuts.push({ length: piece.length, width: piece.width, name: `${p.name} blank`, label: g.label });
          boardGroups.set(key, bg);
        }
    }
  }
  for (const g of made) for (const p of g.parts) labels.set(p.id, g.label);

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
    const L = g.stock.lengths[0];
    const W = g.stock.width;
    const canTurn = g.stock.speciesGroup === "mdf";
    for (const p of g.pieces)
      if (!(p.length <= L && p.width <= W) && !(canTurn && p.width <= L && p.length <= W))
        warnings.push(`${p.name}: bigger than a ${formatLength(W)} x ${formatLength(L)} sheet.`);
    const layouts = layoutSheets(g.pieces, L, W, settings.kerf, canTurn);
    const area = layouts.reduce((s, l) => s + l.usedArea, 0);
    sheets.push({ stock: g.stock, species: g.species, count: layouts.length, areaUsed: layouts.length ? area / layouts.length : 0, layouts });
  }

  // Joints and hardware
  const assembly: AssemblyStep[] = [];
  const screwCounts = new Map<string, number>();
  let glue = false;
  for (const j of joints) {
    const a = byId.get(j.a);
    const b = byId.get(j.b);
    if (!a || !b) continue;
    if (!jointPresent(j, a, b)) continue;
    const screw = j.count > 0 ? (findScrew(j.screwId) ?? null) : null;
    if (screw) screwCounts.set(screw.id, (screwCounts.get(screw.id) ?? 0) + j.count);
    if (j.type === "glue" || j.glue) glue = true;
    assembly.push({ joint: j, a, b, screw, ops: jointOps(j, a, b, screw, tools) });
  }
  // Build from the bottom up: joints lower in the design come first.
  const low = (s: AssemblyStep) => Math.min(s.a.pos[1], s.b.pos[1]);
  assembly.sort((x, y) => low(x) - low(y));
  const screws: ScrewBuy[] = [...screwCounts.entries()].map(([id, count]) => {
    const screw = findScrew(id)!;
    // buy ~10% extra for strip-outs and drops (hinges: just what's needed)
    const want = screw.kind === "hinge" ? count : Math.ceil(count * 1.1);
    return { screw, count, boxes: Math.ceil(want / screw.boxOf) };
  });

  // Finishing
  const finishMap = new Map<string, FinishStep>();
  for (const p of parts) {
    const f = findFinish(p.finishId);
    if (!f) continue;
    const [L, T, W] = localSize(p).map((x) => x / 64);
    const area = (2 * (L * W + L * T + W * T)) / 144;
    const step = finishMap.get(f.id) ?? { finish: f, parts: [], area: 0, quarts: 0 };
    step.parts.push(p);
    step.area += area;
    finishMap.set(f.id, step);
  }
  const finishing = [...finishMap.values()].map((s) => ({ ...s, quarts: Math.max(1, Math.ceil((s.area * s.finish.coats) / s.finish.coverage)) }));

  // Tools used + missing
  const allOps = [...cutList.flatMap((g) => g.ops), ...made.flatMap((g) => g.ops), ...assembly.flatMap((s) => s.ops)];
  const usedIds = new Set(allOps.flatMap((o) => o.tools));
  if (parts.length) usedIds.add("tape");
  if (finishing.length) usedIds.add("sandpaper");
  const toolsUsed = tools.filter((t) => usedIds.has(t.id) && t.owned);
  // Count kinds of step, not repeats: six identical welds are one thing to sort out.
  const kinds = (status: string) => new Set(allOps.filter((o) => o.status === status).map((o) => o.label)).size;
  const missing = kinds("missing");
  if (missing)
    warnings.push(
      `${missing} step${missing > 1 ? "s" : ""} need${missing > 1 ? "" : "s"} a tool you don't own. See the cut list and assembly sections.`,
    );
  const rough = kinds("rough");
  if (rough) warnings.push(`${rough} step${rough > 1 ? "s" : ""} can only be done roughly with your tools.`);

  return {
    cutList,
    made,
    materials: madeShopping(made),
    boards,
    sheets,
    screws,
    glue,
    assembly,
    finishing,
    toolsUsed,
    suggestions: toolSuggestions(allOps, tools),
    warnings,
    totals: {
      parts: parts.length,
      boardFeet:
        cutList.reduce((s, g) => s + g.boardFeet, 0) +
        made.reduce((s, g) => s + (g.blank ? g.qty * g.blank.pieces.reduce((t, p) => t + p.count * boardFeet(g.blank!.stock.thickness, p.width, p.length), 0) : 0), 0),
    },
    labels,
  };
}

// ---------------------------------------------------------------------------
// Export

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * The cut list as CSV, for a spreadsheet or another cut-optimizer. Sizes are
 * given both as decimal inches and as fractions.
 */
export function cutListCsv(cutList: CutGroup[]): string {
  const head = [
    "Label",
    "Qty",
    "Parts",
    "Material",
    "Species",
    "Length (in)",
    "Width (in)",
    "Thickness (in)",
    "Length",
    "Width",
    "Thickness",
    "Board feet",
    "Steps",
  ];
  const rows = cutList.map((g) => [
    g.label,
    g.qty,
    [...new Set(g.parts.map((p) => p.name))].join("; "),
    g.stock.name,
    g.species.name,
    +(g.length / 64).toFixed(4),
    +(g.width / 64).toFixed(4),
    +(g.stock.thickness / 64).toFixed(4),
    formatLength(g.length),
    formatLength(g.width),
    formatLength(g.stock.thickness),
    g.boardFeet ? +g.boardFeet.toFixed(2) : "",
    g.ops.map((o) => o.label).join("; "),
  ]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
