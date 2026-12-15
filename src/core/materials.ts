/**
 * Materials that aren't wood: clay bodies and glazes, metals, upholstery
 * fabric and leather, lamp shade materials, and cushion foam. Wood comes
 * from species.ts.
 */

export type MaterialKind = "clay" | "metal" | "fabric" | "leather" | "shade";

export interface Material {
  id: string;
  name: string;
  kind: MaterialKind;
  /** Color in the 3D view (sRGB hex). For clay, the fired color. */
  color: string;
  roughness: number;
  metalness: number;
  /** Surface texture drawn in the 3D view. */
  texture?: "weave" | "boucle" | "leather" | "speckle" | "brushed";
  /** Clay: how much it shrinks from wet to fired, as a fraction (0.12 = 12%). */
  shrink?: number;
  /** Clay: wet color, for the throwing template. */
  wet?: string;
  /** Upholstery fabric: bolt width (inches). */
  boltWidth?: number;
  note?: string;
}

export const MATERIALS: Material[] = [
  // Clay bodies. Shrinkage is wet to fired at the body's usual cone.
  { id: "stoneware", name: "Stoneware, buff (cone 6)", kind: "clay", color: "#d9cbb4", roughness: 0.85, metalness: 0, texture: "speckle", shrink: 0.12, wet: "#8f8273" },
  { id: "speckled-stoneware", name: "Speckled stoneware (cone 6)", kind: "clay", color: "#e2d8c6", roughness: 0.85, metalness: 0, texture: "speckle", shrink: 0.12, wet: "#968b7e" },
  { id: "porcelain", name: "Porcelain (cone 6)", kind: "clay", color: "#f1efe9", roughness: 0.6, metalness: 0, shrink: 0.14, wet: "#b9b8b2" },
  { id: "earthenware", name: "Red earthenware (cone 04)", kind: "clay", color: "#b0583a", roughness: 0.85, metalness: 0, shrink: 0.07, wet: "#7a3d2a" },
  { id: "dark-stoneware", name: "Dark stoneware (cone 6)", kind: "clay", color: "#5a4a40", roughness: 0.85, metalness: 0, texture: "speckle", shrink: 0.12, wet: "#4a3d35" },

  // Metals
  { id: "aluminum-brushed", name: "Aluminum, brushed", kind: "metal", color: "#c9ccd0", roughness: 0.32, metalness: 1, texture: "brushed" },
  { id: "aluminum-spun", name: "Aluminum, spun satin", kind: "metal", color: "#d2d4d6", roughness: 0.38, metalness: 1, texture: "brushed" },
  { id: "chrome", name: "Steel, chrome plated", kind: "metal", color: "#eef0f3", roughness: 0.06, metalness: 1 },
  { id: "steel-brushed", name: "Stainless steel, brushed", kind: "metal", color: "#bfc2c5", roughness: 0.3, metalness: 1, texture: "brushed" },
  { id: "steel-black", name: "Steel, black powder coat", kind: "metal", color: "#2a2b2d", roughness: 0.55, metalness: 0.4 },
  { id: "brass", name: "Brass", kind: "metal", color: "#d8b46a", roughness: 0.22, metalness: 1 },
  { id: "copper", name: "Copper", kind: "metal", color: "#d08a5e", roughness: 0.25, metalness: 1 },

  // Upholstery fabric (54" bolts)
  { id: "linen-oat", name: "Linen, oatmeal", kind: "fabric", color: "#d8cdb8", roughness: 0.95, metalness: 0, texture: "weave", boltWidth: 54 },
  { id: "tweed-green", name: "Tweed, moss green", kind: "fabric", color: "#8a9a52", roughness: 0.97, metalness: 0, texture: "boucle", boltWidth: 54 },
  { id: "tweed-chartreuse", name: "Tweed, chartreuse", kind: "fabric", color: "#a3b43c", roughness: 0.96, metalness: 0, texture: "weave", boltWidth: 54 },
  { id: "boucle-cream", name: "Bouclé, cream", kind: "fabric", color: "#ece6da", roughness: 1, metalness: 0, texture: "boucle", boltWidth: 54 },
  { id: "wool-charcoal", name: "Wool, charcoal", kind: "fabric", color: "#4b4d50", roughness: 0.95, metalness: 0, texture: "weave", boltWidth: 54 },
  { id: "velvet-rust", name: "Velvet, rust", kind: "fabric", color: "#a4522c", roughness: 0.75, metalness: 0, texture: "weave", boltWidth: 54 },
  { id: "canvas-natural", name: "Canvas, natural", kind: "fabric", color: "#ddd2bc", roughness: 0.95, metalness: 0, texture: "weave", boltWidth: 60 },
  { id: "canvas-black", name: "Canvas, black", kind: "fabric", color: "#2b2b2b", roughness: 0.95, metalness: 0, texture: "weave", boltWidth: 60 },

  // Leather (sold by the hide, about 50 sq ft)
  { id: "leather-cognac", name: "Leather, cognac", kind: "leather", color: "#b4582c", roughness: 0.5, metalness: 0, texture: "leather" },
  { id: "leather-saddle", name: "Leather, saddle tan", kind: "leather", color: "#8a5232", roughness: 0.55, metalness: 0, texture: "leather" },
  { id: "leather-black", name: "Leather, black", kind: "leather", color: "#222020", roughness: 0.45, metalness: 0, texture: "leather" },
  { id: "leather-oxblood", name: "Leather, oxblood", kind: "leather", color: "#5e1f1f", roughness: 0.5, metalness: 0, texture: "leather" },

  // Lamp shades
  { id: "shade-linen", name: "Linen shade, ivory", kind: "shade", color: "#f1e9d6", roughness: 1, metalness: 0, texture: "weave", boltWidth: 54 },
  { id: "shade-cotton", name: "Cotton shade, white", kind: "shade", color: "#f6f4ef", roughness: 1, metalness: 0, texture: "weave", boltWidth: 54 },
  { id: "shade-parchment", name: "Parchment paper shade", kind: "shade", color: "#efdcb6", roughness: 0.9, metalness: 0 },
  { id: "shade-black", name: "Linen shade, black", kind: "shade", color: "#26252a", roughness: 1, metalness: 0, texture: "weave", boltWidth: 54 },
];

const BY_ID = new Map(MATERIALS.map((m) => [m.id, m]));
export const findMaterial = (id: string | undefined): Material | undefined => (id ? BY_ID.get(id) : undefined);
export const materialsOf = (kind: MaterialKind): Material[] => MATERIALS.filter((m) => m.kind === kind);

export const DEFAULT_MATERIAL: Record<MaterialKind, string> = {
  clay: "stoneware",
  metal: "aluminum-spun",
  fabric: "linen-oat",
  leather: "leather-cognac",
  shade: "shade-linen",
};

export interface Glaze {
  id: string;
  name: string;
  color: string;
  roughness: number;
}

export const GLAZES: Glaze[] = [
  { id: "none", name: "Unglazed (bare clay)", color: "", roughness: 0.85 },
  { id: "white-matte", name: "Satin white", color: "#efece4", roughness: 0.55 },
  { id: "celadon", name: "Celadon", color: "#a9c2a6", roughness: 0.12 },
  { id: "tenmoku", name: "Tenmoku brown", color: "#4a2a17", roughness: 0.15 },
  { id: "rutile-blue", name: "Rutile blue", color: "#46698a", roughness: 0.25 },
  { id: "shino", name: "Shino orange", color: "#d19567", roughness: 0.5 },
  { id: "black-matte", name: "Matte black", color: "#1f1f20", roughness: 0.7 },
];
export const findGlaze = (id: string | undefined): Glaze | undefined => GLAZES.find((g) => g.id === id);

export interface Foam {
  id: string;
  name: string;
  /** Short description for the menu. */
  feel: string;
}

export const FOAMS: Foam[] = [
  { id: "hd36", name: "HD36 high-density foam", feel: "Medium, the usual seat cushion" },
  { id: "hq-firm", name: "Firm high-resilience foam", feel: "Firm, for thin seats and benches" },
  { id: "lux", name: "Soft lux foam", feel: "Soft, for backs and pillows" },
  { id: "memory", name: "Memory foam over HD base", feel: "Sinks in slowly" },
  { id: "fiber", name: "Down-alternative fiber fill", feel: "Loose and squishy, for back pillows" },
];
export const findFoam = (id: string | undefined): Foam => FOAMS.find((f) => f.id === id) ?? FOAMS[0];
