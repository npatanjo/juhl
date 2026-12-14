/** Cushions in the plan: foam to cut, and cover pieces to sew. */
import type { CushionForm } from "../forms";
import { findFoam, type Material } from "../materials";
import type { OpStatus } from "../steps";
import type { Tool } from "../tools";
import { inches, type Ticks } from "../units";
import { fl, step } from "./shop";
import type { CushionNumbers, MadeGroup, MadeKindDef } from "./types";

export function cushionNumbers(f: CushionForm, L: Ticks, W: Ticks, cover: Material): CushionNumbers {
  const seam = inches(1 / 2);
  const T = f.thick;
  const panels: CushionNumbers["panels"] =
    f.style === "boxed"
      ? [
          { name: "Top and bottom", length: L + 2 * seam, width: W + 2 * seam, qty: 2 },
          { name: "Boxing strip", length: 2 * (L + W) + 2 * seam, width: T + 2 * seam, qty: 1 },
        ]
      : [{ name: f.style === "bun" ? "Top and bottom (rounded)" : "Top and bottom", length: L + T + 2 * seam, width: W + T + 2 * seam, qty: 2 }];
  // Lay panels out on the bolt (strips can be pieced at the corners).
  const bolt = inches(cover.boltWidth ?? 54);
  let runLength = 0;
  for (const p of panels) {
    const across = Math.max(1, Math.floor(bolt / Math.min(p.width, p.length)));
    const along = Math.max(p.width, p.length);
    const pieces = p.name === "Boxing strip" ? Math.ceil(p.length / bolt) : p.qty;
    runLength += Math.ceil(pieces / across) * (p.name === "Boxing strip" ? p.width : along);
  }
  const area = panels.reduce((s, p) => s + p.length * p.width * p.qty, 0) / 64 ** 2;
  const leather = cover.kind === "leather";
  return {
    foam: { length: L + inches(1 / 4), width: W + inches(1 / 4), thick: T, name: findFoam(f.foam).name },
    panels,
    ...(leather ? { sqft: Math.ceil((area / 144) * 1.25) } : { yards: Math.ceil((runLength / 64 / 36) * 1.1 * 4) / 4 }),
    ...(f.piping ? { piping: Math.round(2 * 2 * (L + W) * 1.05) } : {}),
    zipper: Math.round(L + 2 * inches(4)),
    buttons: f.tufts ? f.tufts[0] * f.tufts[1] : 0,
  };
}

function cushionGroup(g: MadeGroup, f: CushionForm, m: Material, tools: Tool[]) {
  const [L, , W] = g.dims;
  const n = cushionNumbers(f, L, W, m);
  g.cushion = n;
  g.ops = [
    step(tools, "cut-foam", `Cut ${n.foam.name} to ${fl(n.foam.length)} × ${fl(n.foam.width)} × ${fl(n.foam.thick)} (1/8" over all round for a snug fit)`, {
      fallback: "Cut it with a long bread knife, or have the foam shop cut it to size.",
    }),
    { label: "Glue on a layer of Dacron batting and wrap it round the sides", status: "ok", tools: [] },
    step(tools, "sew", `Cut and sew the cover: ${n.panels.map((p) => `${p.qty} × ${p.name.toLowerCase()} ${fl(p.length)} × ${fl(p.width)}`).join(", ")}${n.piping ? `, with piping in the seams` : ""}, and a ${fl(n.zipper)} zipper at the back`, {
      fallback: "Have an upholsterer sew the cover to these sizes, or make it with fabric glue and hook-and-loop tape.",
    }),
    ...(n.buttons ? [{ label: `Tuft ${n.buttons} buttons through with a long needle and waxed twine`, status: "ok" as OpStatus, tools: [] }] : []),
  ];
}


export const cushion: MadeKindDef = {
  kind: "cushion",
  title: "Cushion",
  material: "fabric",
  plan: (g, c) => cushionGroup(g, c.form as CushionForm, c.material!, c.tools),
  shop(g, add) {
    const c = g.cushion!;
    const q = g.qty;
    const f = g.form as CushionForm;
    add(`foam:${f.foam}:${c.foam.thick}`, `${c.foam.name}, ${fl(c.foam.thick)} thick`, ((c.foam.length * c.foam.width) / 64 ** 2 / 144) * q, "sq ft");
    add("batting", "Dacron batting", ((c.foam.length + 2 * c.foam.thick) * (c.foam.width + 2 * c.foam.thick) * q) / 64 ** 2 / 1296, "sq yd");
    if (c.yards) add(`fabric:${g.material?.id}`, `${g.materialName}`, c.yards * q, "yd");
    if (c.sqft) add(`hide:${g.material?.id}`, `${g.materialName}`, c.sqft * q, "sq ft", "Hides run about 50 sq ft");
    if (c.piping) add("welt-cord", "Welt cord (piping)", (c.piping / 64 / 36) * q, "yd");
    add("zipper", "Upholstery zipper", (c.zipper / 64 / 36) * q, "yd");
    if (c.buttons) add("buttons", "Upholstery buttons", c.buttons * q, "pc", "Cover them in the same material");
  },
};
