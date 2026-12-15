/**
 * Editing made parts: swap in a new shape while the part stays where it is,
 * change what it's made of, and start new made parts from the Add panel.
 */
import { getStock, MADE_STOCK } from "./catalog";
import type { Vec3 } from "./geometry";
import {
  defaultBent,
  defaultCushion,
  defaultTube,
  defaultTurned,
  HARDWARE,
  fitForm,
  formOrigin,
  ovalRatio,
  nativeSize,
  shapeSets,
  type BentForm,
  type Form,
  type HardwareModel,
  type TurnedForm,
} from "./forms";
import { DEFAULT_MATERIAL, findMaterial, type MaterialKind } from "./materials";
import { localSize, localToWorld, madeOf, type BoardPart, type MadeOf, type MadePart, type Part } from "./model";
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
 * Keep a made part's shape and size in step: the one place forms are put at
 * the part's size (the store calls this on every change). When the shape
 * changed and the size didn't, the size follows the shape (you dragged a dot)
 * and the part moves so the shape stays put on screen. Otherwise the shape
 * stretches to the size (you typed a new height).
 */
export function fitMadePart(prev: Part | undefined, p: Part): Part {
  if (!p.form) return p;
  const sets = shapeSets(p.form);
  const reshaped = !!prev?.form && prev.form !== p.form && prev.length === p.length && prev.width === p.width;
  if (reshaped && (sets.length || sets.width)) {
    const n = nativeSize(p.form);
    const length = sets.length ? Math.max(1, Math.round(n[0])) : p.length;
    const width = sets.width ? Math.max(1, Math.round(n[2])) : p.width;
    const o = formOrigin(p.form);
    const sized: Part = { ...p, length, width, form: fitForm(p.form, length, width) };
    const kept = keepAnchor(prev!, sized);
    const strip = (x: Part): Part => ({ ...x, frame: undefined });
    const a = localToWorld(strip(kept), [0, 0, 0]);
    const b = localToWorld(strip(kept), o);
    return { ...kept, pos: [0, 1, 2].map((i) => kept.pos[i] + Math.round(b[i] - a[i])) as Vec3 };
  }
  const form = fitForm(p.form, p.length, p.width);
  return form === p.form ? p : { ...p, form };
}

/** Shape dots snap to 1/16" (4 ticks) unless dragged freely. */
const DOT_SNAP = 4;
const dotSnap = (v: number, free: boolean) => (free ? Math.round(v) : Math.round(v / DOT_SNAP) * DOT_SNAP);

/**
 * A shape dot dragged in the 3D view: dot `i` of `start` (the part as it was
 * when the drag began) moved to `l`, a point in that part's own coordinates
 * (ticks). `side` is the outline direction a turned dot sits on (local y, z).
 * Returns the part refitted to its new shape, so it stays put on screen.
 * Always build from the drag's start: building on the last move's part would
 * add the shift that keeps the shape in place again on every move.
 */
export function dragShapeDot(start: Part, i: number, l: Vec3, side: [number, number], free: boolean): Part {
  const f = start.form;
  if (!f) return start;
  const d = localSize(start);
  let next: Form;
  switch (f.kind) {
    case "turned": {
      const x = keepProfileOrder(
        f.profile.map((q) => q.x),
        i,
        dotSnap(l[0], free),
      );
      // Across the outline you see; a flattened piece is thinner through its thickness.
      const flat = ovalRatio(f);
      const r = Math.max(0, dotSnap(((l[1] - d[1] / 2) * side[0]) / flat + (l[2] - d[2] / 2) * side[1], free));
      next = { ...f, profile: f.profile.map((q, k) => (k === i ? { ...q, x, r } : q)) };
      break;
    }
    case "bent":
      next = { ...f, curve: f.curve.map((q, k) => (k === i ? { ...q, x: dotSnap(l[0], free), y: dotSnap(l[1], free) } : q)) };
      break;
    case "tube":
      next = { ...f, path: f.path.map((q, k) => (k === i ? (l.map((v) => dotSnap(v, free)) as Vec3) : q)) };
      break;
    default:
      return start;
  }
  return fitMadePart(start, { ...start, form: next });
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
    const { wall: _w, base: _b, openBottom: _o, glaze: _g, bore: _bo, blank: _bl, ...plain } = f;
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

/**
 * A board made round in one step: a plain cylinder as long as the board and
 * as thick as its thinner side, centered where the board was, in the same
 * wood. The board's stock is kept as the turning blank. Board cuts and the
 * width formula don't carry over (the shape editor takes over from here).
 */
export function turnBoard(p: BoardPart): MadePart {
  const stock = getStock(p.stockId);
  const r = Math.max(1, Math.floor(Math.min(stock.thickness, p.width) / 2));
  const d = 2 * r;
  const { features: _f, exprs, ...rest } = p;
  const pt = (x: number, sharp?: boolean) => ({ x, r, ...(sharp ? { sharp } : {}) });
  const form: TurnedForm = { kind: "turned", profile: [pt(0, true), pt(Math.round(p.length / 2)), pt(p.length, true)], ...(stock.kind === "board" ? { blank: stock.id } : {}) };
  const name = p.name === stock.name ? `Turned ${stock.name}` : p.name;
  const next: MadePart = { ...rest, name, stockId: MADE_STOCK, width: d, form };
  // Keep the middle of the board where it was.
  const strip = (x: Part): Part => ({ ...x, frame: undefined });
  const a = localToWorld(strip(p), [p.length / 2, stock.thickness / 2, p.width / 2]);
  const b = localToWorld(strip(next), [p.length / 2, r, r]);
  const pos = [0, 1, 2].map((i) => Math.round(next.pos[i] + a[i] - b[i])) as Vec3;
  const moved = pos.some((v, i) => v !== p.pos[i]);
  const keep = Object.fromEntries(Object.entries(exprs ?? {}).filter(([k]) => k === "length" || (!moved && k !== "width")));
  return { ...next, pos, ...(Object.keys(keep).length ? { exprs: keep } : {}) };
}

export type MadeShape = "cylinder" | "oval" | "turned" | "thrown" | "spun" | "shade" | "tube" | "shell" | "sling" | "cushion" | HardwareModel;

export interface MadeShapeDef {
  id: MadeShape;
  name: string;
  hint: string;
}

/** The made-part tiles in the Add panel. */
/** The plain round shape at the top of the Add panel: a straight cylinder to reshape. */
export const CYLINDER: MadeShapeDef = { id: "cylinder", name: "Cylinder", hint: "Dowels, legs and posts; reshape it into anything round" };
/** Next to it: a flattened round, shaped by hand (mid-century arms and legs). */
export const OVAL: MadeShapeDef = { id: "oval", name: "Oval", hint: "Flattened rounds: chair arms and legs, shaped by hand" };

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
    case "cylinder":
      return base(
        {
          kind: "turned",
          profile: [
            { x: 0, r: inches(1) },
            { x: inches(6), r: inches(1) },
            { x: inches(12), r: inches(1) },
          ],
        },
        { name: "Cylinder", rot: UPRIGHT },
      );
    case "oval":
      // 2" wide, 1" thick, 12" long.
      return base(
        {
          kind: "turned",
          profile: [
            { x: 0, r: inches(1) },
            { x: inches(6), r: inches(1) },
            { x: inches(12), r: inches(1) },
          ],
          flat: 500,
        },
        { name: "Oval", rot: UPRIGHT },
      );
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

/** A point on a turned profile or bent curve: `a` along, `b` across (ticks). */
export interface CurvePoint {
  a: number;
  b: number;
  sharp?: boolean;
}

/** How much of a dragged point's move the points beside it take, one and two away. */
const FOLLOW = [1, 0.5, 0.15];

/**
 * Move point `i` to (a, b) with the points beside it following part of the
 * way, so the curve bends smoothly instead of kinking at the dot. The ends
 * and sharp corners stay put, and nothing follows past them. `turned`
 * profiles keep their order bottom to top and stay right of the center line.
 */
export function softMove(pts: CurvePoint[], i: number, a: number, b: number, turned: boolean): CurvePoint[] {
  const da = a - pts[i].a;
  const db = b - pts[i].b;
  const out = pts.map((p) => ({ ...p }));
  out[i] = { ...out[i], a, b };
  for (const step of [-1, 1]) {
    for (let k = 1; k < FOLLOW.length; k++) {
      const j = i + step * k;
      if (j <= 0 || j >= pts.length - 1 || pts[j].sharp) break;
      out[j] = { ...out[j], a: Math.round(pts[j].a + da * FOLLOW[k]), b: Math.round(pts[j].b + db * FOLLOW[k]) };
    }
  }
  return turned ? keepTurned(out) : out;
}

/**
 * One Taubin smoothing round (shrink toward the neighbors' middle, then grow
 * back out a little) over points of any number of coordinates. Only points
 * where `free(j)` is true move. `closed` joins the last point to the first.
 */
function taubin(pts: number[][], free: (j: number) => boolean, closed: boolean, rounds = 1): number[][] {
  const n = pts.length;
  const nb = (j: number, d: number) => (closed ? (j + d + n) % n : j + d);
  const pass = (src: number[][], f: number) =>
    src.map((p, j) => {
      if (!free(j)) return p;
      const a = src[nb(j, -1)];
      const b = src[nb(j, 1)];
      return p.map((x, k) => x + ((a[k] + b[k]) / 2 - x) * f);
    });
  let cur = pts;
  for (let r = 0; r < rounds; r++) cur = pass(pass(cur, 0.5), -0.53);
  return cur;
}

/**
 * Even out a curve: each point that isn't an end or a sharp corner moves part
 * way toward the line through its neighbors, then back out a little, so the
 * curve gets fairer without shrinking (Taubin smoothing). `only` limits it to
 * one point and the two either side.
 */
export function fairCurve(pts: CurvePoint[], turned: boolean, only?: number | null): CurvePoint[] {
  const free = (j: number) => j > 0 && j < pts.length - 1 && !pts[j].sharp && (only == null || Math.abs(j - only) <= 2);
  const cur = taubin(
    pts.map((p) => [p.a, p.b]),
    free,
    false,
  );
  const out = pts.map((p, j) => (free(j) ? { ...p, a: Math.round(cur[j][0]), b: Math.round(cur[j][1]) } : { ...p }));
  return turned ? keepTurned(out) : out;
}

/**
 * Even out a tube's path: corners move toward a fairer line and the ends (of
 * an open path) stay put. `only` limits it to one corner and two either side.
 */
export function fairPath(path: Vec3[], closed: boolean, only?: number | null): Vec3[] {
  const n = path.length;
  if (n < 3) return path;
  const near = (j: number) => only == null || Math.min(Math.abs(j - only), closed ? n - Math.abs(j - only) : Infinity) <= 2;
  const free = (j: number) => (closed || (j > 0 && j < n - 1)) && near(j);
  const cur = taubin(path, free, closed);
  return path.map((p, j) => (free(j) ? (cur[j].map((x) => Math.round(x)) as Vec3) : p));
}

/**
 * Even out a sketched outline (closed): only round points move, so straight
 * edges and sharp corners stay exactly where they were drawn.
 */
export function fairSketch<P extends { u: number; v: number; round?: boolean }>(pts: P[], only?: number | null): P[] {
  const n = pts.length;
  if (n < 3) return pts;
  const near = (j: number) => only == null || Math.min(Math.abs(j - only), n - Math.abs(j - only)) <= 2;
  const free = (j: number) => !!pts[j].round && near(j);
  const cur = taubin(
    pts.map((p) => [p.u, p.v]),
    free,
    true,
  );
  return pts.map((p, j) => (free(j) ? { ...p, u: Math.round(cur[j][0]), v: Math.round(cur[j][1]) } : p));
}

/** Turned profiles: heights in order bottom to top, radius never below zero. */
function keepTurned(pts: CurvePoint[]): CurvePoint[] {
  const xs = pts.map((p) => p.a);
  return pts.map((p, i) => {
    const a = keepProfileOrder(xs, i, p.a);
    xs[i] = a;
    return { ...p, a, b: Math.max(0, p.b) };
  });
}
