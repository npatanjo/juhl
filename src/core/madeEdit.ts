/**
 * Editing made parts: swap in a new shape while the part stays where it is,
 * change what it's made of, and start new made parts from the Add panel.
 */
import { MADE_STOCK } from "./catalog";
import type { Vec3 } from "./geometry";
import {
  bakeForm,
  defaultBent,
  defaultCushion,
  defaultTube,
  defaultTurned,
  HARDWARE,
  nativeSize,
  type BentForm,
  type Form,
  type HardwareModel,
  type TurnedForm,
} from "./forms";
import { DEFAULT_MATERIAL, findMaterial, type MaterialKind } from "./materials";
import { localSize, localToWorld, madeOf, type MadeOf, type Part } from "./model";
import { orient } from "./orient";
import { inches } from "./units";

const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];
/** Length straight up: turned pieces, posts, standards. */
export const UPRIGHT = orient([
  [X, Y],
  [Z, Z],
]);

/** Shelf brackets: arm toward you, blade standing up. */
export const BRACKET = orient([
  [X, Z],
  [Z, Y],
]);

/** The point a made part keeps still when its shape changes: the middle of its bottom for round things, else its corner. */
function anchor(p: Part): Vec3 {
  const d = localSize(p);
  const round = p.form?.kind === "turned" || (p.form?.kind === "hardware" && (p.form.model === "swivel-base" || p.form.model === "lamp-kit"));
  return round ? [0, d[1] / 2, d[2] / 2] : [0, 0, 0];
}

/** `next` moved so its anchor sits where `prev`'s did (in the part's frame, whole ticks). */
export function keepAnchor(prev: Part, next: Part): Part {
  const strip = (p: Part): Part => ({ ...p, frame: undefined });
  const a = localToWorld(strip(prev), anchor(prev));
  const b = localToWorld(strip(next), anchor(next));
  const pos: Vec3 = [0, 1, 2].map((i) => Math.round(next.pos[i] + a[i] - b[i])) as Vec3;
  return { ...next, pos };
}

/**
 * Give a part a new shape, drawn at the size it should be (as `bakeForm`
 * gives it). Its length and width follow the shape, so it isn't stretched.
 */
export function withForm(p: Part, form: Form): Part {
  const n = nativeSize(form);
  let next: Part = { ...p, form };
  if (form.kind === "turned" || form.kind === "tube") next = { ...next, length: Math.max(1, n[0]), width: Math.max(1, n[2]) };
  else if (form.kind === "bent") next = { ...next, length: Math.max(1, n[0]) };
  return keepAnchor(p, next);
}

/** The part's shape at its actual size, for editing. */
export function actualForm(p: Part): Form | undefined {
  return p.form ? bakeForm(p.form, p.length, p.width) : undefined;
}

/** Round a baked form's numbers to whole ticks before storing it. */
export function tidyForm(f: Form): Form {
  const r = Math.round;
  switch (f.kind) {
    case "turned":
      return { ...f, profile: f.profile.map((q) => ({ ...q, x: r(q.x), r: Math.max(0, r(q.r)) })) };
    case "tube":
      return { ...f, path: f.path.map((v) => v.map(r) as Vec3) };
    case "bent":
      return { ...f, curve: f.curve.map((q) => ({ ...q, x: r(q.x), y: r(q.y) })) };
    default:
      return f;
  }
}

/** A turned profile runs bottom to top: point `i` moved to height `x` can't pass the points either side. */
export function keepProfileOrder(xs: number[], i: number, x: number): number {
  const lo = i > 0 ? xs[i - 1] : -Infinity;
  const hi = i < xs.length - 1 ? xs[i + 1] : Infinity;
  return Math.max(lo, Math.min(hi, x));
}

/**
 * A tube path with a corner added after corner `after` (the last corner when
 * none is picked, or when the picked one has since been removed): halfway to
 * the next corner, or 6" on past the end.
 */
export function addTubeCorner(path: Vec3[], after: number | null): Vec3[] {
  const last = path.length - 1;
  const i = Math.max(0, Math.min(after ?? last, last));
  const a = path[i];
  const b = path[i + 1];
  if (!b) return [...path, [a[0] + inches(6), a[1], a[2]]];
  const mid = a.map((x, k) => Math.round((x + b[k]) / 2)) as Vec3;
  return [...path.slice(0, i + 1), mid, ...path.slice(i + 1)];
}

/** What a made part can be made of. */
export function materialChoices(f: Form): MadeOf[] {
  switch (f.kind) {
    case "turned":
      return ["wood", "clay", "metal", "shade"];
    case "bent":
      return ["wood", "leather", "fabric"];
    case "tube":
      return ["metal"];
    case "cushion":
      return ["fabric", "leather"];
    case "hardware":
      return ["metal"];
  }
}

/**
 * Change what a made part is made of. Turned pieces change how they're made
 * too: clay is thrown hollow, a shade is an open shell, wood is turned solid.
 */
export function changeMaterial(p: Part, kind: MadeOf, materialId?: string): Part {
  const id = kind === "wood" ? undefined : (materialId ?? (findMaterial(p.materialId)?.kind === kind ? p.materialId : DEFAULT_MATERIAL[kind as MaterialKind]));
  let next: Part = { ...p };
  if (id) next.materialId = id;
  else delete next.materialId;
  const f = p.form;
  if (f?.kind === "turned" && kind !== madeOf(p)) {
    const { wall: _w, base: _b, openBottom: _o, glaze: _g, bore: _bo, ...plain } = f;
    let nf: TurnedForm = plain;
    if (kind === "clay") nf = { ...plain, wall: inches(5 / 16), base: inches(3 / 8), glaze: "white-matte" };
    if (kind === "shade") nf = { ...plain, wall: inches(1 / 16), openBottom: true };
    if (kind === "metal") nf = { ...plain, wall: inches(1 / 16), openBottom: true };
    next = { ...next, form: nf };
  }
  if (f?.kind === "bent" && kind !== madeOf(p)) {
    const thick = kind === "wood" ? inches(5 / 8) : inches(3 / 16);
    next = keepAnchor(p, { ...next, form: { ...(f as BentForm), thick } });
  }
  return next;
}

export type MadeShape = "turned" | "thrown" | "spun" | "shade" | "tube" | "shell" | "sling" | "cushion" | HardwareModel;

export interface MadeShapeDef {
  id: MadeShape;
  name: string;
  hint: string;
}

/** The made-part tiles in the Add panel. */
export const MADE_SHAPES: MadeShapeDef[] = [
  { id: "turned", name: "Turned", hint: "Legs, stems and bases, on a lathe" },
  { id: "thrown", name: "Thrown", hint: "Clay on the wheel: lamp bases, vases" },
  { id: "spun", name: "Spun metal", hint: "Flares and cups spun from sheet" },
  { id: "shade", name: "Lamp shade", hint: "Drum, cone or bell" },
  { id: "tube", name: "Bent tube", hint: "Steel or aluminum frames" },
  { id: "shell", name: "Bent shell", hint: "Molded plywood seats and backs" },
  { id: "sling", name: "Sling", hint: "Leather or canvas seats" },
  { id: "cushion", name: "Cushion", hint: "Foam with a fabric or leather cover" },
  ...HARDWARE.map((h) => ({ id: h.model, name: h.name, hint: h.hint })),
];

/** Options for a new made part (for addPart with MADE_STOCK). `wood` is the wood picked in the Add panel. */
export function madePart(shape: MadeShape, wood: string): Partial<Part> {
  const base = (form: Form, extra: Partial<Part> = {}): Partial<Part> => {
    const n = nativeSize(form);
    return { form, length: n[0], width: n[2] || inches(18), speciesId: wood, ...extra };
  };
  switch (shape) {
    case "turned":
      return base(defaultTurned("wood"), { name: "Turned leg", rot: UPRIGHT });
    case "thrown":
      return base(defaultTurned("clay"), { name: "Thrown base", rot: UPRIGHT, materialId: "stoneware" });
    case "spun":
      return base(defaultTurned("metal"), { name: "Spun flare", rot: UPRIGHT, materialId: "aluminum-spun" });
    case "shade":
      return base(defaultTurned("shade"), { name: "Shade", rot: UPRIGHT, materialId: "shade-linen" });
    case "tube":
      return base(defaultTube("u"), { name: "Tube frame", materialId: "chrome" });
    case "shell":
      return base(defaultBent("seat"), { name: "Seat shell", width: inches(20) });
    case "sling":
      return base(defaultBent("sling"), { name: "Sling", width: inches(20), materialId: "leather-cognac" });
    case "cushion":
      return { form: defaultCushion(), length: inches(22), width: inches(22), name: "Cushion", materialId: "linen-oat", speciesId: wood };
    default: {
      const h = HARDWARE.find((x) => x.model === shape)!;
      return {
        form: { kind: "hardware", model: h.model, ...(h.model === "swivel-base" ? { arms: 4 } : {}) },
        length: inches(h.length),
        width: inches(h.width),
        name: h.name,
        materialId: h.model === "wall-standard" ? "steel-brushed" : h.model === "shelf-bracket" ? "steel-black" : h.model === "lamp-kit" ? "brass" : "chrome",
        speciesId: wood,
        ...(h.upright ? { rot: UPRIGHT } : h.model === "shelf-bracket" ? { rot: BRACKET } : {}),
      };
    }
  }
}

export { MADE_STOCK };
