/**
 * Start from a shape and a wood, not a lumber size. Each shape knows which
 * stock it's usually cut from; which exact board or sheet you buy is worked
 * out (and can be changed) in the plan.
 */
import { STOCK, getStock, type Stock } from "./catalog";
import type { Mat3 } from "./geometry";
import { isMade, localToWorld, sizeLimits, type BoardPart, type Part } from "./model";
import { translateParts } from "./transform";
import { getSpecies, SPECIES, type Species } from "./species";
import { orient } from "./orient";
import { feet, inches, type Ticks } from "./units";

export type ShapeId = "board" | "wide-board" | "strip" | "rail" | "leg" | "post" | "slab" | "panel" | "thin-panel";

export interface ShapeDef {
  id: ShapeId;
  name: string;
  hint: string;
  /** Stock to cut it from, best first. The first one sold in the chosen wood wins. */
  stocks: string[];
  length: Ticks;
  /** Width to cut it to (defaults to the stock's full width). */
  width?: Ticks;
  rot?: Mat3;
}

const X: [number, number, number] = [1, 0, 0];
const Y: [number, number, number] = [0, 1, 0];
const Z: [number, number, number] = [0, 0, 1];
const UPRIGHT = orient([
  [X, Y],
  [Z, Z],
]);
const ON_EDGE = orient([
  [X, X],
  [Z, Y],
]);
const FACING = orient([
  [X, Y],
  [Z, X],
]);

export const SHAPES: ShapeDef[] = [
  { id: "board", name: "Board", hint: "Shelves, sides, tops", stocks: ["board-1x6", "board-2x6"], length: inches(24) },
  { id: "wide-board", name: "Wide board", hint: "Wide shelves and sides", stocks: ["board-1x12", "board-2x12"], length: inches(30) },
  { id: "strip", name: "Strip", hint: "Edging, cleats, slats", stocks: ["board-1x2", "board-2x2"], length: inches(24) },
  { id: "rail", name: "Rail", hint: "Aprons, stretchers, frames", stocks: ["board-1x4", "board-5/4x4", "board-2x4"], length: inches(24), rot: ON_EDGE },
  { id: "leg", name: "Leg", hint: "Table and chair legs", stocks: ["board-8/4x4", "board-2x2"], length: inches(29), width: inches(1.75), rot: UPRIGHT },
  { id: "post", name: "Post", hint: "Heavy legs and posts", stocks: ["board-4x4", "board-6x6"], length: inches(30), rot: UPRIGHT },
  { id: "slab", name: "Thick top", hint: "Benches and heavy tops", stocks: ["board-8/4x8", "board-6/4x6", "board-2x10"], length: inches(36) },
  { id: "panel", name: "Panel", hint: "Cabinet boxes, big flat parts", stocks: ["sheet-ply-3/4", "sheet-mdf-3/4"], length: inches(30), width: inches(16), rot: FACING },
  { id: "thin-panel", name: "Thin panel", hint: "Backs and drawer bottoms", stocks: ["sheet-ply-1/4", "sheet-mdf-1/2"], length: inches(30), width: inches(24), rot: FACING },
];

/** Woods offered first in the Add panel. Everything else is under "More woods". */
export const COMMON_WOODS = ["pine", "poplar", "red-oak", "white-oak", "maple", "cherry", "walnut", "ash", "douglas-fir", "cedar", "birch", "mdf"];

/** Plywood with a matching face veneer, for panels in a solid wood. */
const PLY_FOR: Record<string, string> = {
  "red-oak": "oak-ply",
  "white-oak": "white-oak-ply",
  "qs-white-oak": "white-oak-ply",
  maple: "maple-ply",
  "soft-maple": "maple-ply",
  walnut: "walnut-ply",
  cherry: "cherry-ply",
  pine: "pine-ply",
  "douglas-fir": "pine-ply",
  birch: "birch-ply",
};

/** The species a stock is made in, given the wood the person picked (panels get a matching plywood). */
export function speciesForStock(stock: Stock, wood: Species): string | null {
  if (wood.groups.includes(stock.speciesGroup)) return wood.id;
  if (stock.speciesGroup === "plywood" && wood.type !== "sheet") return PLY_FOR[wood.id] ?? "birch-ply";
  return null;
}

/** What to add for a shape in a wood, or null when that shape isn't sold in that wood. */
export function shapeStock(shape: ShapeDef, woodId: string): { stockId: string; speciesId: string } | null {
  const wood = getSpecies(woodId);
  for (const id of shape.stocks) {
    const sp = speciesForStock(getStock(id), wood);
    if (sp) return { stockId: id, speciesId: sp };
  }
  return null;
}

/** Options for a new part of this shape in this wood. */
export function shapePart(shape: ShapeDef, woodId: string): { stockId: string; opts: Partial<Part> } | null {
  const pick = shapeStock(shape, woodId);
  if (!pick) return null;
  const stock = getStock(pick.stockId);
  const width = shape.width !== undefined ? Math.min(shape.width, stock.width) : stock.kind === "sheet" ? inches(16) : stock.width;
  return {
    stockId: pick.stockId,
    opts: { name: shape.name, speciesId: pick.speciesId, length: shape.length, width, ...(shape.rot ? { rot: shape.rot } : {}) },
  };
}

/**
 * Stock this part could be cut from instead: the same kind and thickness,
 * sold in its wood, wide and long enough. Narrowest first.
 */
export function stockChoices(part: Pick<BoardPart, "stockId" | "speciesId" | "width" | "length" | "form">): Stock[] {
  const cur = getStock(part.stockId);
  const sp = getSpecies(part.speciesId);
  return STOCK.filter(
    (s) =>
      s.kind === cur.kind &&
      s.thickness === cur.thickness &&
      sp.groups.includes(s.speciesGroup) &&
      s.width >= part.width &&
      Math.max(...s.lengths) >= Math.min(part.length, Math.max(...cur.lengths)),
  ).sort((a, b) => a.width - b.width);
}

/** Made parts aren't limited by a board size: this is just a sane cap for dragging. */
export const MADE_MAX = feet(20);

/** The longest and widest a part can be: from its stock for boards and sheets. */
export function partLimits(p: Part): { length: Ticks; width: Ticks } {
  if (isMade(p)) return { length: MADE_MAX, width: MADE_MAX };
  return { length: sizeLimits(getStock(p.stockId)).length, width: maxWidthAtThickness(p) };
}

/** The widest a part can be made at its thickness, in its wood. */
export function maxWidthAtThickness(part: Pick<BoardPart, "stockId" | "speciesId" | "form">): Ticks {
  const cur = getStock(part.stockId);
  const sp = getSpecies(part.speciesId);
  const ws = STOCK.filter((s) => s.kind === cur.kind && s.thickness === cur.thickness && sp.groups.includes(s.speciesGroup)).map((s) => s.width);
  return Math.max(cur.width, ...ws);
}

/** The narrowest stock of the same thickness that fits a new width (or the current stock if it still fits). */
export function stockForWidth(part: Pick<BoardPart, "stockId" | "speciesId" | "length" | "form">, width: Ticks): string {
  const cur = getStock(part.stockId);
  if (width <= cur.width) return cur.id;
  return stockChoices({ ...part, width })[0]?.id ?? cur.id;
}

/** Thicknesses a part can be, in its wood and kind (boards or sheets). */
export function thicknessChoices(part: Pick<BoardPart, "stockId" | "speciesId" | "form">): Ticks[] {
  const cur = getStock(part.stockId);
  const sp = getSpecies(part.speciesId);
  const set = new Set(STOCK.filter((s) => s.kind === cur.kind && sp.groups.includes(s.speciesGroup)).map((s) => s.thickness));
  set.add(cur.thickness);
  return [...set].sort((a, b) => a - b);
}

/** Change thickness: the narrowest stock at that thickness that's wide enough (or the widest there is). */
export function stockForThickness(part: Pick<BoardPart, "stockId" | "speciesId" | "width" | "form">, thickness: Ticks): Stock | null {
  const cur = getStock(part.stockId);
  const sp = getSpecies(part.speciesId);
  const at = STOCK.filter((s) => s.kind === cur.kind && s.thickness === thickness && sp.groups.includes(s.speciesGroup)).sort((a, b) => a.width - b.width);
  return at.find((s) => s.width >= part.width) ?? at[at.length - 1] ?? null;
}

/**
 * Change a part's wood. When its stock isn't sold in that wood, move to the
 * nearest stock that is (same kind, closest thickness, wide enough).
 */
export function restock(part: BoardPart, woodId: string): Partial<BoardPart> {
  const cur = getStock(part.stockId);
  const wood = getSpecies(woodId);
  const direct = speciesForStock(cur, wood);
  if (direct) return { speciesId: direct };
  const candidates = STOCK.filter((s) => speciesForStock(s, wood) && (s.kind === cur.kind || wood.type === "sheet"));
  if (!candidates.length) return {};
  const score = (s: Stock) => Math.abs(s.thickness - cur.thickness) * 4 + (s.width >= part.width ? s.width - part.width : 1e6);
  const best = candidates.sort((a, b) => score(a) - score(b))[0];
  return { stockId: best.id, speciesId: speciesForStock(best, wood)!, width: Math.min(part.width, best.width) };
}

/** Every wood a person can pick from (solid woods, then sheets). */
export const ALL_WOODS = SPECIES;

/**
 * The thickness a drag lands on: the sold thickness nearest `raw` (ticks), in
 * the part's wood and kind (boards or sheets).
 */
export function snapThickness(part: Pick<BoardPart, "stockId" | "speciesId" | "form">, raw: number): Ticks {
  const list = thicknessChoices(part);
  return list.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a), list[0]);
}

/**
 * Change a board's thickness by dragging one of its wide faces: it moves to
 * stock of that thickness (see stockForThickness), and the other face stays
 * where it was in the world.
 */
export function setBoardThickness(p: BoardPart, thickness: Ticks, moving: "face1" | "face2"): BoardPart {
  const stock = stockForThickness(p, thickness);
  const cur = getStock(p.stockId);
  if (!stock || stock.thickness === cur.thickness) return p;
  const next: BoardPart = { ...p, stockId: stock.id };
  // face2 is y = 0 and face1 is y = thickness in the part's own coordinates.
  const before = localToWorld(p, [0, moving === "face1" ? 0 : cur.thickness, 0]);
  const after = localToWorld(next, [0, moving === "face1" ? 0 : stock.thickness, 0]);
  return translateParts([next], [before[0] - after[0], before[1] - after[1], before[2] - after[2]])[0] as BoardPart;
}
