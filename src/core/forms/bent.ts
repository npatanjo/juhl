/** Bent laminations and slings: a curve swept across the part's width. */
import { inches, TICKS_PER_INCH } from "../units";
import { curveTurn, fairSamples, isInt, smoothCurve } from "./curves";
import type { FormDef } from "./def";
import type { BentForm, CurvePoint } from "./types";

const IN = 1 / TICKS_PER_INCH;

/** A bent form's centerline as [x, y] samples in ticks. */
export function curveSamples(f: BentForm, per = 12): [number, number][] {
  return smoothCurve(
    f.curve.map((p) => ({ a: p.x, b: p.y, sharp: p.sharp })),
    per,
  );
}

/**
 * Both faces of a bent form, as one closed outline ([x, y] ticks). `per`
 * samples each span evenly; `{ turn }` samples by how much it bends.
 */
export function bentOutline(f: BentForm, per: number | { turn: number } = 12): [number, number][] {
  const c =
    typeof per === "number"
      ? curveSamples(f, per)
      : fairSamples(
          f.curve.map((p) => ({ a: p.x, b: p.y, sharp: p.sharp })),
          per.turn,
          inches(1),
        );
  const h = f.thick / 2;
  const normals = c.map((_, i) => {
    const a = c[Math.max(0, i - 1)];
    const b = c[Math.min(c.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  });
  const top = c.map((p, i) => [p[0] + normals[i][0] * h, p[1] + normals[i][1] * h] as [number, number]);
  const bottom = c.map((p, i) => [p[0] - normals[i][0] * h, p[1] - normals[i][1] * h] as [number, number]);
  return [...bottom, ...top.reverse()];
}

/** The outline's box, with the dish: where the shape sits and how big it is. */
function box(f: BentForm) {
  const o = bentOutline(f, 6);
  const xs = o.map((p) => p[0]);
  const ys = o.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys) + Math.min(0, f.dish ?? 0);
  return { minX, minY, length: Math.max(...xs) - minX, thick: Math.max(...ys) - Math.min(...ys) + Math.abs(f.dish ?? 0) };
}

const cp = (x: number, y: number, sharp?: boolean): CurvePoint => ({ x: inches(x), y: inches(y), ...(sharp ? { sharp } : {}) });

/** Bent shapes: a seat shell, a back shell, a sling. */
export const BENT_PRESETS: { id: string; name: string; curve: CurvePoint[]; thick: number; dish?: number }[] = [
  { id: "seat", name: "Seat shell", curve: [cp(0, 1.5), cp(4, 0.3), cp(12, 0), cp(19, 0.8), cp(22, 3)], thick: 5 / 8, dish: 0.5 },
  { id: "back", name: "Back shell", curve: [cp(0, 0), cp(8, 1.2), cp(16, 1.0), cp(22, 2.6), cp(24, 4)], thick: 5 / 8, dish: -0.75 },
  { id: "sling", name: "Sling", curve: [cp(0, 4), cp(8, 1), cp(16, 0), cp(22, 2)], thick: 3 / 16 },
  { id: "arc", name: "Arc", curve: [cp(0, 0), cp(10, 2.5), cp(20, 0)], thick: 3 / 4 },
];

export function defaultBent(preset = "seat"): BentForm {
  const p = BENT_PRESETS.find((b) => b.id === preset) ?? BENT_PRESETS[0];
  return { kind: "bent", curve: p.curve.map((c) => ({ ...c })), thick: inches(p.thick), ...(p.dish ? { dish: inches(p.dish) } : {}) };
}

export const bent: FormDef<"bent"> = {
  kind: "bent",
  materials: ["wood", "leather", "fabric"],
  shapeSets: { length: true, width: false },

  clean(x) {
    if (!Array.isArray(x.curve) || !isInt(x.thick) || x.thick <= 0) return null;
    const curve = x.curve.filter((p: any) => p && isInt(p.x) && isInt(p.y)).map((p: any) => ({ x: p.x, y: p.y, ...(p.sharp ? { sharp: true } : {}) }));
    if (curve.length < 2) return null;
    return { kind: "bent", curve, thick: x.thick, ...(isInt(x.dish) && x.dish ? { dish: x.dish } : {}) };
  },

  nativeSize(f) {
    const b = box(f);
    return [b.length, b.thick, 0];
  },

  dims: (f, length, width) => [length, bent.nativeSize(f)[1], width],
  origin(f) {
    const b = box(f);
    return [b.minX, b.minY, 0];
  },

  fit(f, length) {
    let b = box(f);
    // Within a tick already: leave it, so fitting twice changes nothing.
    if (Math.abs(b.length - length) <= 1 && Math.abs(b.minX) <= 1 && Math.abs(b.minY) <= 1) return f;
    // The faces sit half the thickness off the centerline, so stretching the centerline
    // doesn't stretch the outline exactly: settle it in a few passes.
    let curve = f.curve.map((p) => ({ ...p }));
    for (let i = 0; i < 4 && b.length > 0; i++) {
      const sx = length / b.length;
      curve = curve.map((p) => ({ ...p, x: (p.x - b.minX) * sx, y: p.y - b.minY }));
      b = box({ ...f, curve });
    }
    return { ...f, curve: curve.map((p) => ({ ...p, x: Math.round(p.x - b.minX), y: Math.round(p.y - b.minY) })) };
  },

  issues: () => [],

  solid(m, f, d, o) {
    const outline = bentOutline(f, { turn: curveTurn(o.detail) }).map(([x, y]) => [x * IN, y * IN] as [number, number]);
    const cs = new m.CrossSection([outline], "NonZero");
    const W = d[2] * IN;
    let solid = cs.extrude(W);
    cs.delete();
    const dish = (f.dish ?? 0) * IN;
    if (dish) {
      const fine = solid.refineToLength(Math.max(0.4, W / 24) / o.detail);
      solid.delete();
      solid = fine.warp((v) => {
        const u = (2 * v[2]) / W - 1;
        v[1] += dish * (1 - u * u);
      });
      fine.delete();
    }
    return solid;
  },
};
