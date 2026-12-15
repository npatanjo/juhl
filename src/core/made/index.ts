/**
 * Plans for made parts (see ../forms): how to turn, throw, spin, sew, bend
 * or buy each one with the tools you own, the numbers to work to, and what
 * to buy. When a tool isn't checked, or the piece is too big for yours, the
 * step changes to buying the part or sending it out, and says why.
 *
 * Each kind lives in its own module and fills in a `MadeKindDef`; MADE below
 * is the table of them, in the order they're listed in the plan.
 */
import { fitForm, formDims, formKey, ovalRatio, type Form } from "../forms";
import { DEFAULT_MATERIAL, findMaterial } from "../materials";
import { madeOf, type Part } from "../model";
import { getSpecies } from "../species";
import type { Tool } from "../tools";
import type { Ticks } from "../units";
import { bentWood, sling } from "./bent";
import { cushion } from "./cushion";
import { hardware } from "./hardware";
import type { AddBuy } from "./shop";
import { tube } from "./tube";
import { shapedWood } from "./shaped";
import { shade, spun, thrown, turnedMetal, turnedWood } from "./turned";
import type { MadeGroup, MadeKind, MadeKindDef, MaterialBuy } from "./types";

export * from "./types";
export { revolvedVolume, scaleTurned, shadePattern, sideArea, stations, turningBlank } from "./turned";
export { cushionNumbers } from "./cushion";
export { shapingBlank } from "./shaped";

/** Every kind of made part, in plan order. */
export const MADE: { [K in MadeKind]: MadeKindDef } = {
  "turned-wood": turnedWood,
  "shaped-wood": shapedWood,
  thrown,
  spun,
  "turned-metal": turnedMetal,
  shade,
  "bent-wood": bentWood,
  tube,
  sling,
  cushion,
  hardware,
};
const ORDER = Object.keys(MADE) as MadeKind[];

/** Which kind of made part a part is: its shape plus what it's made of. */
export function kindOf(p: Part & { form: Form }): MadeKind {
  const f = p.form;
  const mo = madeOf(p);
  switch (f.kind) {
    case "turned":
      if (mo === "clay") return "thrown";
      if (mo === "shade" || mo === "fabric") return "shade";
      if (mo === "metal") return f.wall ? "spun" : "turned-metal";
      return ovalRatio(f) < 1 ? "shaped-wood" : "turned-wood";
    case "tube":
      return "tube";
    case "bent":
      return mo === "wood" ? "bent-wood" : "sling";
    case "cushion":
      return "cushion";
    case "hardware":
      return "hardware";
  }
}

/**
 * Group identical made parts and plan each group. Labels continue after the
 * cut list's. `cutKey` tells apart parts with different cuts (mortises, trims).
 */
export function buildMadeList(parts: Part[], tools: Tool[], label: (i: number) => string, start: number, cutKey: (p: Part) => string = () => ""): MadeGroup[] {
  const groups = new Map<string, MadeGroup>();
  for (const p of parts) {
    if (!p.form) continue;
    const dims = formDims(p.form, p.length, p.width) as [Ticks, Ticks, Ticks];
    const form = fitForm(p.form, p.length, p.width);
    const kind = kindOf(p as Part & { form: Form });
    const key = `${kind}|${p.materialId ?? p.speciesId}|${dims.join(",")}|${formKey(form)}|${cutKey(p)}`;
    let g = groups.get(key);
    if (!g) {
      const def = MADE[kind];
      const species = getSpecies(p.speciesId);
      const material = def.material ? (findMaterial(p.materialId) ?? findMaterial(DEFAULT_MATERIAL[def.material])) : findMaterial(p.materialId);
      const materialName = material ? material.name : species.name;
      g = {
        key,
        label: "",
        kind,
        title: `${def.title}, ${materialName.toLowerCase()}`,
        parts: [],
        qty: 0,
        dims,
        form,
        materialName,
        ...(material ? { material } : {}),
        species,
        ops: [],
        route: "make",
      };
      def.plan(g, { form, material, species, tools });
      groups.set(key, g);
    }
    g.qty++;
    g.parts.push(p);
  }
  const list = [...groups.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.dims[0] - a.dims[0]);
  list.forEach((g, i) => (g.label = label(start + i)));
  return list;
}

/** What to buy for made parts, other than boards for turning blanks (those join the lumber list). */
export function madeShopping(made: MadeGroup[]): MaterialBuy[] {
  const out = new Map<string, { item: string; n: number; unit: string; note?: string; round: number }>();
  const add: AddBuy = (key, item, n, unit, note, round = 1) => {
    const prev = out.get(key);
    if (prev) prev.n += n;
    else out.set(key, { item, n, unit, note, round });
  };
  for (const g of made) MADE[g.kind].shop(g, add);
  const fmt = (n: number, unit: string, round: number) => {
    const v = round > 1 ? Math.ceil(n / round) * round : n < 10 ? Math.ceil(n * 4) / 4 : Math.ceil(n);
    return `${v} ${unit}`;
  };
  return [...out.values()].map((x) => ({ item: x.item, amount: fmt(x.n, x.unit, x.round), ...(x.note ? { note: x.note } : {}) }));
}
