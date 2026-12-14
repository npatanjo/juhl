/**
 * Finishes: how a part looks in the 3D view, and what to buy and do in the
 * plan. Stains tint the wood's own color; paint covers it.
 */
export interface Finish {
  id: string;
  name: string;
  kind: "oil" | "clear" | "stain" | "paint";
  /** Multiplied with the wood color (stains, oils). */
  tint?: string;
  /** Solid color (paint). */
  paint?: string;
  roughness: number;
  /** What to buy, and how many coats. */
  product: string;
  coats: number;
  /** Square feet one quart covers per coat. */
  coverage: number;
  steps: string[];
}

const SAND = "Sand to 180 grit and wipe off the dust.";

export const FINISHES: Finish[] = [
  {
    id: "danish-oil",
    name: "Clear oil (Danish oil)",
    kind: "oil",
    tint: "#efd9bd",
    roughness: 0.6,
    product: "Danish oil",
    coats: 2,
    coverage: 120,
    steps: [SAND, "Flood on oil, wait 15 minutes, and wipe off all the extra.", "Let it dry overnight and add a second coat."],
  },
  {
    id: "poly-satin",
    name: "Clear satin polyurethane",
    kind: "clear",
    tint: "#fbf1e2",
    roughness: 0.45,
    product: "Water-based polyurethane, satin",
    coats: 3,
    coverage: 125,
    steps: [SAND, "Brush on a thin coat and let it dry 2 hours.", "Sand lightly with 320 grit between coats. Three coats in all."],
  },
  {
    id: "poly-gloss",
    name: "Clear gloss polyurethane",
    kind: "clear",
    tint: "#f7e8d2",
    roughness: 0.22,
    product: "Oil-based polyurethane, gloss",
    coats: 3,
    coverage: 125,
    steps: [SAND, "Brush on a thin coat and let it dry overnight.", "Sand lightly with 320 grit between coats. Three coats in all."],
  },
  {
    id: "stain-golden-oak",
    name: "Stain: golden oak",
    kind: "stain",
    tint: "#e0a564",
    roughness: 0.5,
    product: "Golden oak wood stain + satin polyurethane",
    coats: 1,
    coverage: 150,
    steps: [SAND, "Use pre-stain conditioner on pine, then wipe on stain and wipe off after 5 minutes.", "Top with two coats of polyurethane."],
  },
  {
    id: "stain-early-american",
    name: "Stain: early American",
    kind: "stain",
    tint: "#b0703f",
    roughness: 0.5,
    product: "Early American wood stain + satin polyurethane",
    coats: 1,
    coverage: 150,
    steps: [SAND, "Use pre-stain conditioner on pine, then wipe on stain and wipe off after 5 minutes.", "Top with two coats of polyurethane."],
  },
  {
    id: "stain-dark-walnut",
    name: "Stain: dark walnut",
    kind: "stain",
    tint: "#7d4e2e",
    roughness: 0.5,
    product: "Dark walnut wood stain + satin polyurethane",
    coats: 1,
    coverage: 150,
    steps: [SAND, "Use pre-stain conditioner on pine, then wipe on stain and wipe off after 5 minutes.", "Top with two coats of polyurethane."],
  },
  {
    id: "stain-ebony",
    name: "Stain: ebony",
    kind: "stain",
    tint: "#4a3528",
    roughness: 0.5,
    product: "Ebony wood stain + satin polyurethane",
    coats: 1,
    coverage: 150,
    steps: [SAND, "Wipe on stain and wipe off after 5 minutes; a second coat goes darker.", "Top with two coats of polyurethane."],
  },
  {
    id: "stain-weathered-gray",
    name: "Stain: weathered gray",
    kind: "stain",
    tint: "#c2bcb2",
    roughness: 0.6,
    product: "Weathered gray wood stain",
    coats: 1,
    coverage: 150,
    steps: [SAND, "Wipe on stain and wipe off after 5 minutes."],
  },
  {
    id: "paint-white",
    name: "Paint: white",
    kind: "paint",
    paint: "#f1efe9",
    roughness: 0.5,
    product: "Primer + white satin enamel paint",
    coats: 2,
    coverage: 100,
    steps: ["Fill screw holes with wood filler and sand to 150 grit.", "Prime, let dry, then two coats of paint."],
  },
  {
    id: "paint-black",
    name: "Paint: black",
    kind: "paint",
    paint: "#2b2a29",
    roughness: 0.45,
    product: "Primer + black satin enamel paint",
    coats: 2,
    coverage: 100,
    steps: ["Fill screw holes with wood filler and sand to 150 grit.", "Prime, let dry, then two coats of paint."],
  },
  {
    id: "paint-sage",
    name: "Paint: sage green",
    kind: "paint",
    paint: "#9fae93",
    roughness: 0.5,
    product: "Primer + sage green satin enamel paint",
    coats: 2,
    coverage: 100,
    steps: ["Fill screw holes with wood filler and sand to 150 grit.", "Prime, let dry, then two coats of paint."],
  },
  {
    id: "paint-navy",
    name: "Paint: navy",
    kind: "paint",
    paint: "#2f3d57",
    roughness: 0.5,
    product: "Primer + navy satin enamel paint",
    coats: 2,
    coverage: 100,
    steps: ["Fill screw holes with wood filler and sand to 150 grit.", "Prime, let dry, then two coats of paint."],
  },
];

const BY_ID = new Map(FINISHES.map((f) => [f.id, f]));

export const findFinish = (id: string | undefined): Finish | undefined => (id ? BY_ID.get(id) : undefined);
