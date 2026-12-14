/**
 * Stock catalog: the real lumber and sheet goods parts are cut from.
 *
 * Sizes follow US big-box standards: a "2x4" is nominally 2" x 4" but actually
 * 1-1/2" x 3-1/2". Every part in a design points at one of these entries, so
 * the cut list and shopping list always speak in sizes you can buy.
 */
import { feet, inches, type Ticks } from "./units";

/** "made": turned, thrown, bent, upholstered or bought parts (see forms.ts); the plan works out their material. */
export type StockKind = "board" | "sheet" | "made";

/** Which species can come in a given stock. */
export type SpeciesGroup = "softwood-dimensional" | "board" | "hardwood" | "plywood" | "mdf";

export interface Stock {
  id: string;
  name: string; // what you'd ask for at the store: "2x4", "3/4\" plywood"
  kind: StockKind;
  nominal: string; // "2x4", "1x6", "3/4\""
  thickness: Ticks; // actual
  /** Actual width for boards. For sheets, the short side of a full sheet. */
  width: Ticks;
  /** Lengths sold (boards) or the long side of a full sheet (sheets). */
  lengths: Ticks[];
  speciesGroup: SpeciesGroup;
}

const board = (
  nominal: string,
  thick: number,
  width: number,
  lengthsFt: number[],
  group: SpeciesGroup,
): Stock => ({
  id: `board-${nominal}`,
  name: nominal,
  kind: "board",
  nominal,
  thickness: inches(thick),
  width: inches(width),
  lengths: lengthsFt.map(feet),
  speciesGroup: group,
});

const sheet = (
  id: string,
  name: string,
  nominal: string,
  thick: number,
  group: SpeciesGroup,
): Stock => ({
  id,
  name,
  kind: "sheet",
  nominal,
  thickness: inches(thick),
  width: inches(48),
  lengths: [inches(96)],
  speciesGroup: group,
});

export const MADE_STOCK = "made";

const BOARD_LENGTHS = [4, 6, 8, 10, 12];
const FRAMING_LENGTHS = [8, 10, 12, 16];

export const STOCK: Stock[] = [
  // 1x boards (pine, poplar, oak... at actual 3/4" thick)
  board("1x2", 0.75, 1.5, BOARD_LENGTHS, "board"),
  board("1x3", 0.75, 2.5, BOARD_LENGTHS, "board"),
  board("1x4", 0.75, 3.5, BOARD_LENGTHS, "board"),
  board("1x6", 0.75, 5.5, BOARD_LENGTHS, "board"),
  board("1x8", 0.75, 7.25, BOARD_LENGTHS, "board"),
  board("1x10", 0.75, 9.25, BOARD_LENGTHS, "board"),
  board("1x12", 0.75, 11.25, BOARD_LENGTHS, "board"),
  // 5/4 boards are 1" actual
  board("5/4x4", 1, 3.5, [8, 10, 12], "board"),
  board("5/4x6", 1, 5.5, [8, 10, 12], "board"),
  // Thick hardwood from a lumberyard, surfaced four sides (6/4 to 1-1/4", 8/4 to 1-3/4")
  board("6/4x4", 1.25, 3.5, [6, 8, 10], "hardwood"),
  board("6/4x6", 1.25, 5.5, [6, 8, 10], "hardwood"),
  board("8/4x4", 1.75, 3.5, [6, 8, 10], "hardwood"),
  board("8/4x6", 1.75, 5.5, [6, 8, 10], "hardwood"),
  board("8/4x8", 1.75, 7.25, [6, 8, 10], "hardwood"),
  // Dimensional framing lumber
  board("2x2", 1.5, 1.5, [8], "softwood-dimensional"),
  board("2x3", 1.5, 2.5, [8], "softwood-dimensional"),
  board("2x4", 1.5, 3.5, FRAMING_LENGTHS, "softwood-dimensional"),
  board("2x6", 1.5, 5.5, FRAMING_LENGTHS, "softwood-dimensional"),
  board("2x8", 1.5, 7.25, FRAMING_LENGTHS, "softwood-dimensional"),
  board("2x10", 1.5, 9.25, FRAMING_LENGTHS, "softwood-dimensional"),
  board("2x12", 1.5, 11.25, FRAMING_LENGTHS, "softwood-dimensional"),
  board("4x4", 3.5, 3.5, [8, 10, 12], "softwood-dimensional"),
  board("6x6", 5.5, 5.5, [8, 10, 12], "softwood-dimensional"),
  // Sheet goods: 4' x 8'. Plywood runs slightly under nominal thickness.
  sheet("sheet-ply-1/4", '1/4" plywood', '1/4"', 7 / 32, "plywood"),
  sheet("sheet-ply-1/2", '1/2" plywood', '1/2"', 15 / 32, "plywood"),
  sheet("sheet-ply-3/4", '3/4" plywood', '3/4"', 23 / 32, "plywood"),
  sheet("sheet-mdf-1/2", '1/2" MDF', '1/2"', 0.5, "mdf"),
  sheet("sheet-mdf-3/4", '3/4" MDF', '3/4"', 0.75, "mdf"),
  // Made parts aren't cut from stock: their shape sets their size (see isMade and partLimits in
  // model.ts and shapes.ts). This entry only names them; nothing should read its sizes.
  {
    id: MADE_STOCK,
    name: "Made part",
    kind: "made",
    nominal: "",
    thickness: inches(1),
    width: inches(96),
    lengths: [inches(120)],
    speciesGroup: "hardwood",
  },
];

const BY_ID = new Map(STOCK.map((s) => [s.id, s]));

export function getStock(id: string): Stock {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`Unknown stock: ${id}`);
  return s;
}

export function findStock(id: string): Stock | undefined {
  return BY_ID.get(id);
}

/** Longest length available for a stock (the most a single part can be). */
export const maxLength = (s: Stock): Ticks => Math.max(...s.lengths);
