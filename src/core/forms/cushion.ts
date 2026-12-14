/** Foam cushions and pads with a cover. */
import type { Manifold } from "manifold-3d";
import { inches, TICKS_PER_INCH } from "../units";
import { del, isInt } from "./curves";
import type { FormDef } from "./def";
import type { CushionForm, CushionStyle } from "./types";

const IN = 1 / TICKS_PER_INCH;

export function defaultCushion(): CushionForm {
  return { kind: "cushion", thick: inches(4), crown: inches(1 / 2), style: "boxed", foam: "hd36", piping: true };
}

export const cushion: FormDef<"cushion"> = {
  kind: "cushion",
  materials: ["fabric", "leather"],
  shapeSets: { length: false, width: false },

  clean(x) {
    if (!isInt(x.thick) || !isInt(x.crown) || x.thick <= 0) return null;
    const style: CushionStyle = ["boxed", "knife", "bun"].includes(x.style) ? x.style : "boxed";
    const out: CushionForm = { kind: "cushion", thick: x.thick, crown: Math.max(0, x.crown), style, foam: typeof x.foam === "string" ? x.foam : "hd36" };
    if (Array.isArray(x.tufts) && x.tufts.length === 2 && x.tufts.every((n: unknown) => isInt(n) && (n as number) > 0)) out.tufts = [x.tufts[0], x.tufts[1]];
    if (x.piping) out.piping = true;
    return out;
  },

  nativeSize: (f) => [0, f.thick + f.crown, 0],
  dims: (f, length, width) => [length, f.thick + f.crown, width],
  origin: () => [0, 0, 0],
  fit: (f) => f,
  issues: (f) => (f.crown > f.thick ? ["The crown is taller than the foam."] : []),

  solid(m, f, d, o) {
    const L = d[0] * IN;
    const W = d[2] * IN;
    const T = f.thick * IN;
    const crown = f.crown * IN;
    const round = f.style === "bun" ? T / 2 - 0.01 : f.style === "knife" ? Math.min(T / 2 - 0.01, 1.25) : Math.min(T / 2 - 0.01, 0.6);
    const rr = Math.max(0.05, Math.min(round, L / 2 - 0.01, W / 2 - 0.01));
    const balls: Manifold[] = [];
    for (const x of [rr, L - rr]) for (const y of [rr, T - rr]) for (const z of [rr, W - rr]) balls.push(m.Manifold.sphere(rr, 20).translate([x, y, z]));
    const hull = m.Manifold.hull(balls);
    del(...balls);
    const fine = hull.refineToLength(Math.max(0.5, Math.min(L, W) / 28) / o.detail);
    hull.delete();
    const tufts: [number, number][] = [];
    if (f.tufts) {
      const [rows, cols] = f.tufts;
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) tufts.push([((i + 1) * L) / (rows + 1), ((j + 1) * W) / (cols + 1)]);
    }
    const sigma = Math.max(0.8, Math.min(L, W) / 14);
    const dimple = Math.min(T * 0.35, 1.1);
    const mid = T / 2;
    const out = fine.warp((v) => {
      const u = (2 * v[0]) / L - 1;
      const w = (2 * v[2]) / W - 1;
      const bulge = (1 - u * u * u * u) * (1 - w * w * w * w);
      // Knife edges pinch toward the seam around the middle.
      if (f.style === "knife") {
        const edge = Math.min(v[0], L - v[0], v[2], W - v[2]);
        const k = Math.min(1, edge / 2.5);
        v[1] = mid + (v[1] - mid) * (0.25 + 0.75 * Math.sqrt(k));
      }
      const top = Math.max(0, (v[1] - mid) / mid);
      let dy = crown * bulge * top;
      for (const [tx, tz] of tufts) {
        const r2 = (v[0] - tx) ** 2 + (v[2] - tz) ** 2;
        dy -= dimple * Math.exp(-r2 / (2 * sigma * sigma)) * top;
      }
      v[1] += dy;
    });
    fine.delete();
    if (!tufts.length) return out;
    // Buttons sit in the dimples.
    const buttons = tufts.map(([tx, tz]) => {
      const u = (2 * tx) / L - 1;
      const w = (2 * tz) / W - 1;
      const y = T + crown * (1 - u ** 4) * (1 - w ** 4) - dimple;
      return m.Manifold.sphere(0.32, 12).scale([1, 0.45, 1]).translate([tx, y, tz]);
    });
    const all = m.Manifold.union([out, ...buttons]);
    del(out, ...buttons);
    return all;
  },
};
