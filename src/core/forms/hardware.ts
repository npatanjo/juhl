/** Bought hardware with a shape: swivel bases, lamp kits, wall standards and shelf brackets. */
import type { Manifold, ManifoldToplevel } from "manifold-3d";
import type { Dims } from "../features";
import type { Vec3 } from "../geometry";
import { inches, TICKS_PER_INCH } from "../units";
import { del, isInt } from "./curves";
import type { FormDef } from "./def";
import type { HardwareModel } from "./types";

const IN = 1 / TICKS_PER_INCH;

/** Slot spacing on wall standards (centers). */
export const STANDARD_PITCH = inches(1);

/** Bought hardware: what it's called, its starting size [length, width], and which way it stands. */
export const HARDWARE: { model: HardwareModel; name: string; hint: string; length: number; width: number; upright: boolean }[] = [
  { model: "swivel-base", name: "Swivel base", hint: "Chrome star base for lounge chairs and ottomans", length: 7, width: 24, upright: true },
  { model: "lamp-kit", name: "Lamp kit", hint: "Socket, harp, finial and cord", length: 9, width: 5, upright: true },
  { model: "wall-standard", name: "Wall standard", hint: "Slotted rail screwed to the wall", length: 72, width: 1, upright: true },
  { model: "shelf-bracket", name: "Shelf bracket", hint: "Hooks into a wall standard", length: 10, width: 2, upright: false },
];

/** Build upright (y up, centered on x = z = 0) then lay up along the part's length. */
function upright(solid: Manifold, d: Dims): Manifold {
  const T = d[1] * IN;
  const W = d[2] * IN;
  // x -> y, y -> x (length), z -> -z: a proper turn, so the solid stays right side out.
  const out = solid.transform([0, 1, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, T / 2, W / 2, 1] as any);
  solid.delete();
  return out;
}

function swivelBase(m: ManifoldToplevel, arms: number, H: number, R: number): Manifold[] {
  const parts: Manifold[] = [];
  const hubY = Math.min(1.6, H * 0.3);
  const legR = Math.min(0.55, R * 0.08);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + Math.PI / arms;
    const tip: Vec3 = [Math.cos(a) * (R - 0.6), 0.45, Math.sin(a) * (R - 0.6)];
    const s1 = m.Manifold.sphere(legR, 16).translate([0, hubY, 0]);
    const s2 = m.Manifold.sphere(legR * 0.6, 16).translate(tip);
    parts.push(m.Manifold.hull([s1, s2]));
    del(s1, s2);
    // Glide
    parts.push(m.Manifold.cylinder(0.45, 0.5, 0.45, 20).rotate([-90, 0, 0]).translate([tip[0], 0, tip[2]]));
  }
  parts.push(m.Manifold.cylinder(hubY + 0.6, 1.3, 1.1, 40).rotate([-90, 0, 0]));
  parts.push(m.Manifold.cylinder(H - hubY - 0.9, 0.7, 0.7, 32).rotate([-90, 0, 0]).translate([0, hubY + 0.5, 0]));
  parts.push(m.Manifold.cube([7, 0.3, 7], true).translate([0, H - 0.15, 0]));
  return parts;
}

/** Lamp kit: socket on a threaded neck, a harp rising round the bulb, and a finial. */
function lampKit(m: ManifoldToplevel, H: number, R: number): Manifold[] {
  const neck = m.Manifold.cylinder(1.2, 0.19, 0.19, 16).rotate([-90, 0, 0]);
  const saddle = m.Manifold.cube([R * 2, 0.12, 0.6], true).translate([0, 1.2, 0]);
  const socket = m.Manifold.cylinder(2.4, 0.62, 0.62, 32).rotate([-90, 0, 0]).translate([0, 1.3, 0]);
  const parts = [neck, saddle, socket];
  const wire = 0.06;
  for (const side of [-1, 1]) {
    const a = m.Manifold.sphere(wire, 8).translate([side * (R - wire), 1.25, 0]);
    const b = m.Manifold.sphere(wire, 8).translate([side * 0.25, H - 0.4, 0]);
    parts.push(m.Manifold.hull([a, b]));
    del(a, b);
  }
  parts.push(m.Manifold.cylinder(0.12, 0.3, 0.3, 16).rotate([-90, 0, 0]).translate([0, H - 0.45, 0]));
  parts.push(m.Manifold.sphere(0.32, 16).translate([0, H - 0.3, 0]));
  return parts;
}

/** A U-channel standard (open side facing out, +y) with a double row of slots every inch. */
function wallStandard(m: ManifoldToplevel, d: Dims): Manifold {
  const [L, T, W] = d.map((x) => x * IN);
  const wall = 0.07;
  const outer = m.Manifold.cube([L, T, W]);
  const channel = m.Manifold.cube([L + 0.2, T, W - 2 * wall]).translate([-0.1, wall, wall]);
  let s = outer.subtract(channel);
  del(outer, channel);
  // The channel leaves the front open; give it lips, with the slots in them so brackets hook in.
  const lips = [m.Manifold.cube([L, wall, W * 0.38]).translate([0, T - wall, 0]), m.Manifold.cube([L, wall, W * 0.38]).translate([0, T - wall, W * 0.62])];
  const withLips = m.Manifold.union([s, ...lips]);
  del(s, ...lips);
  s = withLips;
  const slots: Manifold[] = [];
  const pitch = STANDARD_PITCH * IN;
  for (let x = 1; x + 0.6 < L; x += pitch)
    for (const z of [W * 0.3, W * 0.7]) slots.push(m.Manifold.cube([0.6, wall * 3, 0.13]).translate([x, T - wall * 2, z - 0.065]));
  if (slots.length) {
    const all = m.Manifold.union(slots);
    const next = s.subtract(all);
    del(s, all, ...slots);
    s = next;
  }
  return s;
}

/** A flat steel bracket: a tapered arm along the length with two hooks at the wall end (x = 0). */
function shelfBracket(m: ManifoldToplevel, d: Dims): Manifold {
  const [L, T, W] = d.map((x) => x * IN);
  const arm: [number, number][] = [
    [0.45, 0],
    [L, W - 0.35],
    [L, W],
    [0.45, W],
  ];
  const cs = new m.CrossSection([arm], "NonZero");
  const hookA = m.CrossSection.square([0.45, 0.12]).translate([0, W - 0.35]);
  const hookB = m.CrossSection.square([0.45, 0.12]).translate([0, Math.max(0, W - 1.35)]);
  const all = m.CrossSection.union([cs, hookA, hookB]);
  const ex = all.extrude(T);
  del(cs, hookA, hookB, all);
  // Outline is in (x, z); the extrusion becomes the blade's thickness (a quarter turn about x).
  const out = ex.transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, T, 0, 1] as any);
  ex.delete();
  return out;
}

const MODELS: HardwareModel[] = ["swivel-base", "lamp-kit", "wall-standard", "shelf-bracket"];

export const hardware: FormDef<"hardware"> = {
  kind: "hardware",
  materials: ["metal"],
  shapeSets: { length: false, width: false },

  clean(x) {
    if (!MODELS.includes(x.model)) return null;
    return { kind: "hardware", model: x.model, ...(isInt(x.arms) ? { arms: Math.max(3, Math.min(6, x.arms)) } : {}) };
  },

  nativeSize: () => [0, 0, 0],

  dims(f, length, width) {
    if (f.model === "wall-standard") return [length, inches(5 / 8), width];
    if (f.model === "shelf-bracket") return [length, inches(3 / 16), width];
    return [length, width, width];
  },

  origin: () => [0, 0, 0],
  fit: (f) => f,
  issues: () => [],

  solid(m, f, d) {
    if (f.model === "wall-standard") return wallStandard(m, d);
    if (f.model === "shelf-bracket") return shelfBracket(m, d);
    const H = d[0] * IN;
    const R = (d[2] * IN) / 2;
    const parts = f.model === "swivel-base" ? swivelBase(m, f.arms ?? 4, H, R) : lampKit(m, H, R);
    const all = m.Manifold.union(parts);
    del(...parts);
    return upright(all, d);
  },
};
