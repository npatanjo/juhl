/**
 * Wood species (and other sheet materials) a part can be made of.
 *
 * A part's stock (2x4, 3/4" plywood) and its species are separate choices,
 * limited by what is actually sold: you can buy a 2x4 in Douglas fir but not in
 * walnut. Colors and grain settings drive the 3D view; hardness and notes show
 * up in the part panel and the plan.
 */
import type { SpeciesGroup } from "./catalog";

/** How the face grain looks: flat-sawn arches, straight, quartersawn flecks, ribbon stripes, or bold stripes. */
export type Figure = "cathedral" | "straight" | "ray" | "ribbon" | "stripe" | "none";

export interface Species {
  id: string;
  name: string;
  type: "softwood" | "hardwood" | "sheet";
  /** Where it's usually bought. */
  source: "big-box" | "lumberyard" | "specialty";
  groups: SpeciesGroup[];
  /** Base color and darker grain color for the 3D view. */
  color: string;
  grain: string;
  figure: Figure;
  /** Open pores (0 = none, 1 = very open like oak). */
  pores: number;
  /** Mineral or heartwood streaks of another color (poplar's green). */
  streak?: string;
  /** Janka hardness in lbf, when it applies. */
  hardness?: number;
  notes?: string;
}

const PREDRILL = "Pre-drill pilot holes before screwing.";
const OILY = "Oily: wipe joints with acetone before gluing.";
const DUST = "The dust can irritate skin and lungs. Wear a mask.";
const VERY_HARD = "Very hard: pre-drill everything and use sharp blades.";

type Def = Omit<Species, "groups" | "type" | "source"> & Partial<Pick<Species, "groups" | "source">>;

const soft = (d: Def): Species => ({ type: "softwood", source: "big-box", groups: ["board"], ...d });
const hard = (d: Def): Species => ({
  type: "hardwood",
  source: "lumberyard",
  groups: ["board", "hardwood"],
  ...d,
  notes: d.notes ?? ((d.hardness ?? 0) >= 900 ? PREDRILL : undefined),
});
const sheet = (d: Def & { groups: SpeciesGroup[] }): Species => ({ type: "sheet", source: "big-box", ...d });

export const SPECIES: Species[] = [
  // Softwoods
  soft({ id: "spf", name: "SPF (spruce-pine-fir)", groups: ["softwood-dimensional"], color: "#ecdcb8", grain: "#cdb58a", figure: "cathedral", pores: 0, hardness: 450 }),
  soft({ id: "douglas-fir", name: "Douglas fir", groups: ["softwood-dimensional", "board"], color: "#e0b78c", grain: "#ad7246", figure: "cathedral", pores: 0, hardness: 660 }),
  soft({ id: "syp", name: "Southern yellow pine", groups: ["softwood-dimensional"], color: "#ebc98f", grain: "#bf833f", figure: "cathedral", pores: 0, hardness: 690 }),
  soft({ id: "hem-fir", name: "Hem-fir", groups: ["softwood-dimensional"], color: "#e8d4ae", grain: "#c6a77a", figure: "straight", pores: 0, hardness: 500 }),
  soft({ id: "pine", name: "Pine (common board)", color: "#eacfa0", grain: "#c99a62", figure: "cathedral", pores: 0, hardness: 420 }),
  soft({ id: "cedar", name: "Western red cedar", groups: ["board", "softwood-dimensional"], color: "#c58b63", grain: "#8d5737", figure: "cathedral", pores: 0, hardness: 350, notes: "Soft and weather-resistant. Use stainless or coated screws outdoors." }),
  soft({ id: "cypress", name: "Cypress", groups: ["board", "softwood-dimensional"], source: "lumberyard", color: "#e0c39a", grain: "#b89464", figure: "cathedral", pores: 0, hardness: 510 }),
  soft({ id: "redwood", name: "Redwood", groups: ["board", "softwood-dimensional"], source: "lumberyard", color: "#b9654a", grain: "#8c4532", figure: "straight", pores: 0, hardness: 420 }),

  // Domestic hardwoods
  hard({ id: "poplar", name: "Poplar", source: "big-box", color: "#e1d9b8", grain: "#b2ab84", figure: "straight", pores: 0.1, streak: "#a4a77c", hardness: 540, notes: "Easy to work and paints well. Often has green streaks." }),
  hard({ id: "red-oak", name: "Red oak", source: "big-box", color: "#d3a57c", grain: "#9d6943", figure: "cathedral", pores: 0.9, hardness: 1290 }),
  hard({ id: "white-oak", name: "White oak", color: "#c6a57a", grain: "#896a44", figure: "cathedral", pores: 0.8, hardness: 1360 }),
  hard({ id: "qs-white-oak", name: "Quartersawn white oak", source: "specialty", color: "#c7a476", grain: "#8f6d45", figure: "ray", pores: 0.6, hardness: 1360 }),
  hard({ id: "maple", name: "Hard maple", source: "big-box", color: "#efdfc3", grain: "#d3b98f", figure: "straight", pores: 0.05, hardness: 1450, notes: "Pre-drill pilot holes. Burns easily with dull blades." }),
  hard({ id: "soft-maple", name: "Soft maple", color: "#e8d2ad", grain: "#c5a678", figure: "straight", pores: 0.05, hardness: 950 }),
  hard({ id: "cherry", name: "Cherry", color: "#cb9068", grain: "#95573a", figure: "straight", pores: 0.1, hardness: 950, notes: "Darkens a lot in sunlight over the first months. Pre-drill pilot holes." }),
  hard({ id: "walnut", name: "Black walnut", color: "#6d4b36", grain: "#3f281b", figure: "cathedral", pores: 0.5, hardness: 1010 }),
  hard({ id: "ash", name: "White ash", color: "#e2d1ad", grain: "#a68b5e", figure: "cathedral", pores: 0.8, hardness: 1320 }),
  hard({ id: "hickory", name: "Hickory", color: "#dcc3a0", grain: "#a07850", figure: "cathedral", pores: 0.6, hardness: 1820, notes: VERY_HARD }),
  hard({ id: "beech", name: "Beech", color: "#e6c9a2", grain: "#c79f72", figure: "ray", pores: 0.05, hardness: 1300 }),
  hard({ id: "birch", name: "Yellow birch", color: "#e9d4ad", grain: "#c7a575", figure: "straight", pores: 0.05, hardness: 1260 }),
  hard({ id: "alder", name: "Red alder", color: "#d9a679", grain: "#b07b50", figure: "straight", pores: 0.05, hardness: 590, notes: "Soft for a hardwood. Takes stain evenly." }),
  hard({ id: "aspen", name: "Aspen", color: "#ece0c6", grain: "#d1c09c", figure: "straight", pores: 0, hardness: 420 }),
  hard({ id: "basswood", name: "Basswood", color: "#eee1c5", grain: "#d8c6a2", figure: "straight", pores: 0, hardness: 410, notes: "Very soft and even. Great for carving." }),
  hard({ id: "sycamore", name: "Sycamore", color: "#e6d3b7", grain: "#c3a785", figure: "ray", pores: 0.05, hardness: 770 }),
  hard({ id: "elm", name: "Elm", color: "#c9a27a", grain: "#8f6a46", figure: "cathedral", pores: 0.6, hardness: 830 }),
  hard({ id: "butternut", name: "Butternut", source: "specialty", color: "#d7b48a", grain: "#9c7650", figure: "cathedral", pores: 0.5, hardness: 490 }),
  hard({ id: "mesquite", name: "Mesquite", source: "specialty", color: "#a86d44", grain: "#6e4429", figure: "straight", pores: 0.3, hardness: 2345, notes: VERY_HARD }),
  hard({ id: "osage-orange", name: "Osage orange", source: "specialty", color: "#d9a83b", grain: "#a6772a", figure: "straight", pores: 0.3, hardness: 2040, notes: `${VERY_HARD} Turns brown over time.` }),

  // Imported hardwoods
  hard({ id: "sapele", name: "Sapele", color: "#a5553a", grain: "#74351f", figure: "ribbon", pores: 0.3, hardness: 1410, notes: "Interlocked grain tears out; take light cuts. Pre-drill pilot holes." }),
  hard({ id: "khaya", name: "African mahogany", color: "#b66a48", grain: "#83472d", figure: "ribbon", pores: 0.4, hardness: 830 }),
  hard({ id: "mahogany", name: "Genuine mahogany", source: "specialty", color: "#b5714f", grain: "#8a5034", figure: "straight", pores: 0.4, hardness: 800 }),
  hard({ id: "spanish-cedar", name: "Spanish cedar", source: "specialty", color: "#c98a63", grain: "#9d6141", figure: "straight", pores: 0.3, hardness: 600, notes: "Aromatic; used for humidors and drawer linings." }),
  hard({ id: "teak", name: "Teak", source: "specialty", color: "#b98b56", grain: "#8a6236", figure: "straight", pores: 0.3, hardness: 1070, notes: `${OILY} Dulls blades quickly.` }),
  hard({ id: "iroko", name: "Iroko", source: "specialty", color: "#b4874e", grain: "#7f5b2f", figure: "ribbon", pores: 0.4, hardness: 1260, notes: `${DUST} A cheaper outdoor alternative to teak.` }),
  hard({ id: "jatoba", name: "Jatoba (Brazilian cherry)", source: "specialty", color: "#a4472f", grain: "#702a19", figure: "straight", pores: 0.3, hardness: 2690, notes: VERY_HARD }),
  hard({ id: "purpleheart", name: "Purpleheart", source: "specialty", color: "#7a3f63", grain: "#55284a", figure: "straight", pores: 0.2, hardness: 2520, notes: `${VERY_HARD} Turns purple after cutting.` }),
  hard({ id: "padauk", name: "Padauk", source: "specialty", color: "#c4492c", grain: "#8c2a17", figure: "straight", pores: 0.4, hardness: 1970, notes: `${DUST} Bright orange-red that darkens with age.` }),
  hard({ id: "wenge", name: "Wenge", source: "specialty", color: "#4a3628", grain: "#22160f", figure: "stripe", pores: 0.6, hardness: 1630, notes: `${DUST} Splintery; sand carefully.` }),
  hard({ id: "zebrawood", name: "Zebrawood", source: "specialty", color: "#d8c08c", grain: "#4c3826", figure: "stripe", pores: 0.3, hardness: 1830, notes: "Bold stripes. Interlocked grain tears out; take light cuts." }),
  hard({ id: "bubinga", name: "Bubinga", source: "specialty", color: "#9e4a38", grain: "#6b2b20", figure: "ribbon", pores: 0.2, hardness: 2410, notes: VERY_HARD }),
  hard({ id: "ipe", name: "Ipe", source: "specialty", color: "#6e4b33", grain: "#4a3020", figure: "straight", pores: 0.2, hardness: 3510, notes: `${VERY_HARD} ${OILY} Lasts decades outdoors.` }),
  hard({ id: "cocobolo", name: "Cocobolo", source: "specialty", color: "#a35a32", grain: "#4f2a17", figure: "stripe", pores: 0.1, hardness: 1136, notes: `${OILY} ${DUST}` }),
  hard({ id: "bloodwood", name: "Bloodwood", source: "specialty", color: "#9a2b22", grain: "#6b1812", figure: "straight", pores: 0.1, hardness: 2900, notes: VERY_HARD }),
  hard({ id: "yellowheart", name: "Yellowheart", source: "specialty", color: "#e3c24f", grain: "#b8962d", figure: "straight", pores: 0.1, hardness: 1790, notes: VERY_HARD }),
  hard({ id: "canarywood", name: "Canarywood", source: "specialty", color: "#d9a35a", grain: "#9a6431", figure: "stripe", pores: 0.2, hardness: 1520 }),
  hard({ id: "tigerwood", name: "Tigerwood", source: "specialty", color: "#c08a4e", grain: "#5b3a22", figure: "stripe", pores: 0.2, hardness: 2170, notes: `${VERY_HARD} ${OILY}` }),

  // Sheet goods
  sheet({ id: "birch-ply", name: "Birch plywood", groups: ["plywood"], color: "#ecdab8", grain: "#cdb78f", figure: "straight", pores: 0 }),
  sheet({ id: "baltic-birch", name: "Baltic birch plywood", groups: ["plywood"], source: "lumberyard", color: "#efdfc2", grain: "#d2bd96", figure: "straight", pores: 0, notes: "Void-free plies; edges look good left exposed." }),
  sheet({ id: "pine-ply", name: "Sanded pine plywood", groups: ["plywood"], color: "#e7c792", grain: "#c39a5e", figure: "cathedral", pores: 0 }),
  sheet({ id: "oak-ply", name: "Red oak plywood", groups: ["plywood"], color: "#d7ad84", grain: "#a6764f", figure: "cathedral", pores: 0.6 }),
  sheet({ id: "white-oak-ply", name: "White oak plywood", groups: ["plywood"], source: "lumberyard", color: "#cdab7e", grain: "#977450", figure: "cathedral", pores: 0.5 }),
  sheet({ id: "maple-ply", name: "Maple plywood", groups: ["plywood"], source: "lumberyard", color: "#efdcbc", grain: "#d3b993", figure: "straight", pores: 0 }),
  sheet({ id: "walnut-ply", name: "Walnut plywood", groups: ["plywood"], source: "lumberyard", color: "#7d5639", grain: "#513424", figure: "cathedral", pores: 0.4 }),
  sheet({ id: "cherry-ply", name: "Cherry plywood", groups: ["plywood"], source: "lumberyard", color: "#c78c64", grain: "#975b3c", figure: "straight", pores: 0.1 }),
  sheet({
    id: "mdf",
    name: "MDF",
    groups: ["mdf"],
    color: "#c4a77f",
    grain: "#c4a77f",
    figure: "none",
    pores: 0,
    notes: "Pre-drill and use coarse screws; MDF splits near edges.",
  }),
];

const BY_ID = new Map(SPECIES.map((s) => [s.id, s]));

export function getSpecies(id: string): Species {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`Unknown species: ${id}`);
  return s;
}

export function findSpecies(id: string): Species | undefined {
  return BY_ID.get(id);
}

export function speciesFor(group: SpeciesGroup): Species[] {
  return SPECIES.filter((s) => s.groups.includes(group));
}

/** A sensible default species for a stock group. */
export function defaultSpecies(group: SpeciesGroup): string {
  switch (group) {
    case "softwood-dimensional":
      return "spf";
    case "board":
      return "pine";
    case "hardwood":
      return "red-oak";
    case "plywood":
      return "birch-ply";
    case "mdf":
      return "mdf";
  }
}

export const SOURCE_LABEL: Record<Species["source"], string> = {
  "big-box": "Home centers",
  lumberyard: "Lumberyards",
  specialty: "Specialty dealers",
};

/** Sections for species pickers. */
export function speciesSections(list: Species[]): { title: string; items: Species[] }[] {
  const imported = new Set([
    "sapele", "khaya", "mahogany", "spanish-cedar", "teak", "iroko", "jatoba", "purpleheart", "padauk", "wenge",
    "zebrawood", "bubinga", "ipe", "cocobolo", "bloodwood", "yellowheart", "canarywood", "tigerwood",
  ]);
  return [
    { title: "Softwoods", items: list.filter((s) => s.type === "softwood") },
    { title: "Domestic hardwoods", items: list.filter((s) => s.type === "hardwood" && !imported.has(s.id)) },
    { title: "Imported hardwoods", items: list.filter((s) => imported.has(s.id)) },
    { title: "Sheet goods", items: list.filter((s) => s.type === "sheet") },
  ].filter((s) => s.items.length);
}
