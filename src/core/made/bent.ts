/** Bent laminations (wood) and slings (leather, canvas) in the plan. */
import { curveSamples, polylineLength, type BentForm } from "../forms";
import type { Material } from "../materials";
import type { Tool } from "../tools";
import { inches } from "../units";
import { fl, has, own, step } from "./shop";
import type { MadeGroup, MadeKindDef } from "./types";

function bentGroup(g: MadeGroup, f: BentForm, m: Material | undefined, tools: Tool[]) {
  const c = curveSamples(f, 16);
  const flat = Math.round(polylineLength(c));
  if (!m) {
    // Bent plywood: 1/16" veneers (or 1/8" bending ply) glued over a form.
    const veneer = f.thick >= inches(1 / 2) ? inches(1 / 16) : inches(1 / 32);
    const layers = Math.max(3, Math.round(f.thick / veneer));
    g.bent = { layers, veneer, flatLength: flat, width: g.dims[2], wrap: 0 };
    g.ops = [
      { label: `Build the form: stack and glue MDF or plywood ribs, then shape the top to the curve (print the curve full size and trace it)`, status: has(tools, "curve-cut") ? "ok" : "workaround", tools: tools.filter((t) => t.owned && t.caps.some((x) => x.op === "curve-cut")).slice(0, 1).map((t) => t.id) },
      { label: `Cut ${layers} veneers ${fl(flat + inches(1))} × ${fl(g.dims[2] + inches(1))}, grain of the face layers along the length`, status: "ok", tools: [] },
      step(tools, "bend-wood", `Spread glue (urea resin or Unibond) and press the ${layers} layers onto the form for 8 hours`, {
        fallback: own(tools, "clamps") ? "No vacuum press checked: make the form in two halves and clamp the stack between them, every 3\" or so." : "Needs clamps or a vacuum bag: check one in Tools, or have a shop press it.",
        fallbackStatus: own(tools, "clamps") ? "workaround" : "missing",
        extra: ["clamps"],
      }),
      { label: `Trim to ${fl(g.dims[2])} wide and to length; expect about 5% spring-back`, status: "ok", tools: tools.filter((t) => t.owned && t.caps.some((x) => x.op === "rip")).slice(0, 1).map((t) => t.id) },
    ];
    return;
  }
  // Slings and straps: flat pieces wrapped round rails.
  const wrap = inches(3);
  g.bent = { layers: 1, veneer: f.thick, flatLength: flat, width: g.dims[2], wrap };
  const leather = m.kind === "leather";
  g.ops = [
    { label: `Cut ${leather ? "leather" : m.name.toLowerCase()} ${fl(flat + 2 * wrap)} × ${fl(g.dims[2] + (leather ? 0 : inches(1)))}${leather ? "" : " (1/2\" hems)"}`, status: "ok", tools: [] },
    leather
      ? step(tools, "leather", "Bevel the edges, fold each end round its rail and stitch or rivet a loop", { fallback: "Stitch by hand with an awl, or have a saddler finish the loops." })
      : step(tools, "sew", "Hem the edges and sew a sleeve at each end for the rail", { fallback: "Have an upholsterer sew the sleeves, or use fabric glue and grommets." }),
  ];
}


export const bentWood: MadeKindDef = {
  kind: "bent-wood",
  title: "Bent lamination",
  plan: (g, c) => bentGroup(g, c.form as BentForm, undefined, c.tools),
  shop(g, add) {
    const b = g.bent!;
    add(`veneer:${g.species.id}:${b.veneer}`, `${g.materialName} veneer, ${fl(b.veneer)}`, ((b.flatLength + 64) * (b.width + 64) * b.layers * g.qty) / 64 ** 2 / 144, "sq ft", "Or bending plywood");
    add("urea-glue", "Urea resin glue (for laminations)", 1, "lb");
  },
};

export const sling: MadeKindDef = {
  kind: "sling",
  title: "Sling",
  material: "leather",
  plan: (g, c) => bentGroup(g, c.form as BentForm, c.material!, c.tools),
  shop(g, add) {
    const b = g.bent!;
    const flat = b.flatLength + 2 * b.wrap;
    if (g.material?.kind === "leather") add(`hide:${g.material.id}`, `${g.materialName} (8-10 oz)`, Math.ceil(((flat * b.width) / 64 ** 2 / 144) * g.qty * 1.25), "sq ft");
    else add(`fabric:${g.material?.id}`, `${g.materialName}`, Math.ceil(((flat / 64 / 36) * g.qty) * 4) / 4, "yd");
  },
};
