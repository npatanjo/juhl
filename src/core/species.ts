/**
 * Wood species (and other sheet materials) a part can be made of.
 *
 * A part's stock (2x4, 3/4" plywood) and its species are separate choices,
 * limited by what is actually sold: you can buy a 2x4 in Douglas fir but not in
 * walnut.
 */
import type { SpeciesGroup } from "./catalog";

export interface Species {
  id: string;
  name: string;
  type: "softwood" | "hardwood" | "sheet";
  groups: SpeciesGroup[];
  /** Base color and darker grain color for the 3D view. */
  color: string;
  grain: string;
  /** Janka hardness in lbf, when it applies. */
  hardness?: number;
  notes?: string;
}

export const SPECIES: Species[] = [
  {
    id: "spf",
    name: "SPF (spruce-pine-fir)",
    type: "softwood",
    groups: ["softwood-dimensional"],
    color: "#e8cf9f",
    grain: "#c9a46a",
    hardness: 450,
  },
  {
    id: "douglas-fir",
    name: "Douglas fir",
    type: "softwood",
    groups: ["softwood-dimensional", "board"],
    color: "#e2b98a",
    grain: "#b9835a",
    hardness: 660,
  },
  {
    id: "syp",
    name: "Southern yellow pine",
    type: "softwood",
    groups: ["softwood-dimensional"],
    color: "#eccb8c",
    grain: "#c38f4c",
    hardness: 690,
  },
  {
    id: "pine",
    name: "Pine (common board)",
    type: "softwood",
    groups: ["board"],
    color: "#efd5a6",
    grain: "#cda46c",
    hardness: 420,
  },
  {
    id: "poplar",
    name: "Poplar",
    type: "hardwood",
    groups: ["board"],
    color: "#dcd3a8",
    grain: "#a9a67c",
    hardness: 540,
  },
  {
    id: "red-oak",
    name: "Red oak",
    type: "hardwood",
    groups: ["board"],
    color: "#d4a77c",
    grain: "#a36e48",
    hardness: 1290,
    notes: "Pre-drill pilot holes before screwing.",
  },
  {
    id: "white-oak",
    name: "White oak",
    type: "hardwood",
    groups: ["board"],
    color: "#c9a77a",
    grain: "#94704a",
    hardness: 1360,
    notes: "Pre-drill pilot holes before screwing.",
  },
  {
    id: "maple",
    name: "Hard maple",
    type: "hardwood",
    groups: ["board"],
    color: "#efdcbc",
    grain: "#cfb48a",
    hardness: 1450,
    notes: "Pre-drill pilot holes before screwing.",
  },
  {
    id: "cherry",
    name: "Cherry",
    type: "hardwood",
    groups: ["board"],
    color: "#c58a62",
    grain: "#94583a",
    hardness: 950,
    notes: "Pre-drill pilot holes before screwing.",
  },
  {
    id: "walnut",
    name: "Black walnut",
    type: "hardwood",
    groups: ["board"],
    color: "#7a5338",
    grain: "#4e3222",
    hardness: 1010,
    notes: "Pre-drill pilot holes before screwing.",
  },
  {
    id: "birch-ply",
    name: "Birch plywood",
    type: "sheet",
    groups: ["plywood"],
    color: "#ecd9b6",
    grain: "#cdb78f",
  },
  {
    id: "pine-ply",
    name: "Sanded pine plywood",
    type: "sheet",
    groups: ["plywood"],
    color: "#e7c792",
    grain: "#c39a5e",
  },
  {
    id: "oak-ply",
    name: "Red oak plywood",
    type: "sheet",
    groups: ["plywood"],
    color: "#d7ad84",
    grain: "#a6764f",
  },
  {
    id: "mdf",
    name: "MDF",
    type: "sheet",
    groups: ["mdf"],
    color: "#b89a74",
    grain: "#b89a74",
    notes: "Pre-drill and use coarse screws; MDF splits near edges.",
  },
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
    case "plywood":
      return "birch-ply";
    case "mdf":
      return "mdf";
  }
}
