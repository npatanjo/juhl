/**
 * Plans for made parts (see forms.ts): how to turn, throw, spin, sew, bend
 * or buy each one with the tools you own, the numbers to work to, and what
 * to buy. When a tool isn't checked, the step changes to buying the part or
 * sending it out, and says which tool would let you make it yourself.
 */
import { STOCK, type Stock } from "./catalog";
import {
  bakeForm,
  curveSamples,
  formDims,
  formKey,
  polylineLength,
  profileSamples,
  tubeRun,
  type BentForm,
  type CushionForm,
  type Form,
  type HardwareForm,
  type TubeForm,
  type TurnedForm,
} from "./forms";
import { DEFAULT_MATERIAL, findFoam, findGlaze, findMaterial, type Material } from "./materials";
import { madeOf, type Part } from "./model";
import { getSpecies, type Species } from "./species";
import type { OpPlan, OpStatus } from "./steps";
import { findTool, type Operation, type Tool } from "./tools";
import { formatLength, inches, type Ticks } from "./units";

export type MadeKind =
  | "turned-wood"
  | "thrown"
  | "spun"
  | "turned-metal"
  | "shade"
  | "tube"
  | "bent-wood"
  | "sling"
  | "cushion"
  | "hardware";

export interface Station {
  /** From the bottom (End 1). */
  at: Ticks;
  diameter: Ticks;
}

export interface BlankPiece {
  length: Ticks;
  width: Ticks;
  count: number;
}

export interface TurningBlank {
  stock: Stock;
  species: Species;
  /** "spindle": turned between centers, grain along the axis. "faceplate": a disc, grain across. */
  mode: "spindle" | "faceplate";
  /** Square size of the blank across the grain or across the disc. */
  square: Ticks;
  /** Blank length (spindle) or thickness (faceplate). */
  length: Ticks;
  layers: number;
  pieces: BlankPiece[];
}

export interface ClayNumbers {
  body: Material;
  shrink: number;
  /** Wet size is finished size times this. */
  scale: number;
  wetHeight: Ticks;
  wetDiameter: Ticks;
  wetWall: Ticks;
  wetBase: Ticks;
  /** Clay to wedge, in pounds (with trimming and throwing allowance). */
  pounds: number;
  /** Thrown in this many sections, joined leather hard. */
  sections: number;
  /** Sizing marks at wet size. */
  wetStations: Station[];
  glaze: string;
}

export interface ShadeNumbers {
  /** Flat pattern: an annular sector (radii in ticks, angle in degrees), or a rectangle when angle is 0. */
  pattern: { inner: number; outer: number; angle: number; width: Ticks; height: Ticks };
  top: Ticks;
  bottom: Ticks;
  height: Ticks;
  slant: Ticks;
  /** Harp size that puts the shade's top ring at the top of the harp. */
  harp: Ticks;
  yards: number;
}

export interface TubeNumbers {
  od: Ticks;
  wall: Ticks;
  bend: Ticks;
  cutLength: Ticks;
  /** Marks from the start of the tube to each bend's start, its angle, and how far to roll the tube before it. */
  bends: { mark: Ticks; angle: number; roll: number }[];
}

export interface BentNumbers {
  layers: number;
  veneer: Ticks;
  /** Developed (flat) length of the centerline. */
  flatLength: Ticks;
  width: Ticks;
  /** Leather and canvas slings: extra length to wrap round a rail at each end. */
  wrap: Ticks;
}

export interface CushionNumbers {
  foam: { length: Ticks; width: Ticks; thick: Ticks; name: string };
  /** Cover panels, cut sizes including 1/2" seams. */
  panels: { name: string; length: Ticks; width: Ticks; qty: number }[];
  /** Fabric yards (on the fabric's bolt width), or leather square feet. */
  yards?: number;
  sqft?: number;
  piping?: Ticks;
  zipper: Ticks;
  buttons: number;
}

export interface MadeGroup {
  key: string;
  label: string;
  kind: MadeKind;
  /** "Turned walnut", "Thrown stoneware", "Bent steel tube"... */
  title: string;
  parts: Part[];
  qty: number;
  /** Finished size [length, thickness, width]. */
  dims: [Ticks, Ticks, Ticks];
  /** The form at its finished size. */
  form: Form;
  materialName: string;
  ops: OpPlan[];
  /** Made here, bought, or sent out (when a tool isn't checked). */
  route: "make" | "buy" | "send";
  stations?: Station[];
  blank?: TurningBlank;
  clay?: ClayNumbers;
  spunDisc?: Ticks;
  shade?: ShadeNumbers;
  tube?: TubeNumbers;
  bent?: BentNumbers;
  cushion?: CushionNumbers;
}

export interface MaterialBuy {
  item: string;
  amount: string;
  note?: string;
}

const fl = (t: Ticks) => formatLength(Math.round(t));
const round32 = (t: number) => Math.round(t / 2) * 2;
const round16 = (t: number) => Math.round(t / 4) * 4;

/** A machine or hand step: ok with an owned tool that can do it, else a fallback. */
function step(
  tools: Tool[],
  op: Operation,
  label: string,
  opts: { size?: Ticks; length?: Ticks; fallback: string; fallbackStatus?: OpStatus; extra?: string[] },
): OpPlan {
  const fits = (t: Tool) =>
    t.caps.some((c) => c.op === op && (opts.size === undefined || c.maxDepth === undefined || opts.size <= c.maxDepth) && (opts.length === undefined || c.maxLength === undefined || opts.length <= c.maxLength));
  const needsOk = (t: Tool) => t.caps.filter((c) => c.op === op).every((c) => (c.needs ?? []).every((id) => findTool(tools, id)?.owned));
  const acc = (t: Tool) => Math.max(...t.caps.filter((c) => c.op === op).map((c) => c.accuracy));
  const owned = tools.filter((t) => t.owned && fits(t) && needsOk(t)).sort((a, b) => acc(b) - acc(a));
  const extra = (opts.extra ?? []).filter((id) => findTool(tools, id)?.owned);
  if (owned.length) return { label, status: "ok", tools: [owned[0].id, ...extra] };
  const candidates = tools.filter((t) => fits(t));
  const better = candidates.length
    ? [{ add: [candidates[0].id, ...(candidates[0].caps.find((c) => c.op === op)?.needs ?? []).filter((id) => !findTool(tools, id)?.owned)], status: "ok" as OpStatus }]
    : undefined;
  const short = (t: Tool) => t.name.replace(/\s*\(.*\)$/, "").replace(/:.*$/, "").toLowerCase();
  // Why an owned machine can't do it: it's too small, or something it works with isn't checked.
  const tooSmall = tools.find((t) => t.owned && t.caps.some((c) => c.op === op) && !fits(t));
  const lacking = tools.find((t) => t.owned && fits(t) && !needsOk(t));
  const missingNeeds = lacking ? lacking.caps.filter((c) => c.op === op).flatMap((c) => c.needs ?? []).filter((id) => !own(tools, id)) : [];
  const why = lacking
    ? `Your ${short(lacking)} needs ${missingNeeds.map((id) => short(findTool(tools, id) ?? ({ name: id } as Tool))).join(" and ")}, which ${missingNeeds.length > 1 ? "aren't" : "isn't"} checked. `
    : tooSmall
      ? `Too big for your ${short(tooSmall)}. `
      : "";
  return {
    label,
    status: opts.fallbackStatus ?? "workaround",
    tools: extra,
    how: why + opts.fallback,
    ...(better ? { better } : {}),
  };
}

/** The part goes out (or is bought) when the step that makes it can't be done with your tools. */
function sendIfNot(g: MadeGroup, op: OpPlan) {
  if (op.status !== "ok") g.route = "send";
}

const own = (tools: Tool[], id: string) => !!findTool(tools, id)?.owned;
const has = (tools: Tool[], op: Operation) => tools.some((t) => t.owned && t.caps.some((c) => c.op === op));

// ---------------------------------------------------------------------------
// Turned and thrown

/** Diameters at regular marks up the piece, plus every profile point. Outside only. */
export function stations(f: TurnedForm, every: Ticks = inches(1 / 2)): Station[] {
  const s = profileSamples(f, 24);
  const H = Math.max(...s.map((p) => p[0]));
  const marks = new Set<number>();
  for (let x = 0; x <= H + 0.5; x += every) marks.add(Math.min(Math.round(x), Math.round(H)));
  for (const p of f.profile) marks.add(Math.round(p.x));
  const rAt = (x: number) => {
    let best = 0;
    for (let i = 1; i < s.length; i++) {
      const [x0, r0] = s[i - 1];
      const [x1, r1] = s[i];
      if ((x - x0) * (x - x1) > 0 || x0 === x1) {
        if (Math.abs(x - x1) < 0.5) best = Math.max(best, r1);
        continue;
      }
      best = Math.max(best, r0 + ((r1 - r0) * (x - x0)) / (x1 - x0));
    }
    return best;
  };
  return [...marks]
    .filter((x) => x >= 0 && x <= H)
    .sort((a, b) => a - b)
    .map((at) => ({ at, diameter: round32(2 * rAt(at)) }));
}

function dedupeStations(list: Station[]): Station[] {
  return list.filter((s, i) => i === 0 || s.at !== list[i - 1].at);
}

/** Volume of the solid of revolution of an (r, x) outline closed to the axis, cubic inches. */
export function revolvedVolume(samples: [number, number][]): number {
  const poly: [number, number][] = [[0, samples[0][0]], ...samples.map(([x, r]) => [r, x] as [number, number]), [0, samples[samples.length - 1][0]]];
  let m = 0;
  for (let i = 0; i < poly.length; i++) {
    const [r0, x0] = poly[i];
    const [r1, x1] = poly[(i + 1) % poly.length];
    const cr = r0 * x1 - r1 * x0;
    m += (r0 + r1) * cr;
  }
  return (Math.abs((2 * Math.PI * m) / 6) / 64 ** 3);
}

/** Outside surface area of a turned piece's sides (square inches), by Pappus. */
export function sideArea(samples: [number, number][]): number {
  let a = 0;
  for (let i = 1; i < samples.length; i++) {
    const [x0, r0] = samples[i - 1];
    const [x1, r1] = samples[i];
    a += Math.PI * (r0 + r1) * Math.hypot(x1 - x0, r1 - r0);
  }
  return a / 64 ** 2;
}

/** The blank to turn from: one thick board, or boards glued up. */
export function turningBlank(species: Species, length: Ticks, diameter: Ticks): TurningBlank {
  const square = diameter + inches(1 / 4);
  const boards = STOCK.filter((s) => s.kind === "board" && species.groups.includes(s.speciesGroup));
  const pool = boards.length ? boards : STOCK.filter((s) => s.kind === "board" && s.speciesGroup === "hardwood");
  const thickest = Math.max(...pool.map((s) => s.thickness));
  const atThick = pool.filter((s) => s.thickness === thickest).sort((a, b) => a.width - b.width);
  const mode: TurningBlank["mode"] = diameter > length ? "faceplate" : "spindle";
  const stock = atThick.find((s) => s.width >= square) ?? atThick[atThick.length - 1];
  const perLayer = Math.ceil(square / stock.width);
  if (mode === "spindle") {
    const len = length + inches(1);
    const layers = Math.ceil(square / stock.thickness);
    return { stock, species, mode, square, length: len, layers, pieces: [{ length: len, width: Math.min(square, stock.width), count: layers * perLayer }] };
  }
  const thick = length + inches(1 / 4);
  const layers = Math.ceil(thick / stock.thickness);
  return { stock, species, mode, square, length: thick, layers, pieces: [{ length: square, width: Math.min(square, stock.width), count: layers * perLayer }] };
}

function turnedWoodGroup(g: MadeGroup, f: TurnedForm, sp: Species, tools: Tool[]) {
  const [L, D] = [g.dims[0], g.dims[2]];
  const blank = turningBlank(sp, L, D);
  g.blank = blank;
  g.stations = stations(f);
  const lathe = has(tools, "turn");
  const glue = blank.pieces[0].count > 1;
  const ops: OpPlan[] = [];
  if (glue)
    ops.push({
      label: `Glue up the blank: ${blank.pieces[0].count} pieces of ${blank.stock.name} ${sp.name.toLowerCase()} at ${fl(blank.pieces[0].length)} long, ${blank.layers} layer${blank.layers > 1 ? "s" : ""} thick, to make ${fl(blank.square)} square`,
      status: own(tools, "clamps") ? "ok" : "workaround",
      tools: own(tools, "clamps") ? ["clamps"] : [],
      ...(own(tools, "clamps") ? {} : { how: "Without clamps, weight the stack overnight or buy a turning blank this size." }),
    });
  const turn = step(tools, "turn", blank.mode === "spindle" ? `Turn between centers: round to ${fl(D)}, then make sizing cuts at each mark in the chart and shape between them` : `Turn on the faceplate: true the disc to ${fl(D)}, then shape the profile using the chart`, {
    size: D,
    length: blank.mode === "spindle" ? blank.length : undefined,
    extra: ["turning-tools", "calipers"],
    fallback: lathe
      ? "Send it to a turner with the chart, or buy a turned part close to it."
      : "No lathe checked: carve it by hand from the blank, sizing at each mark in the chart with calipers (saw a kerf to depth, then chisel and rasp between), or buy a turned part this size.",
  });
  sendIfNot(g, turn);
  ops.push(turn);
  if (f.bore)
    ops.push(
      step(tools, "bore-long", `Bore a ${fl(f.bore)} cord hole down the center`, {
        size: L,
        fallback: `Drill from both ends with the longest ${fl(f.bore)} bit you have, meeting in the middle. A lamp auger makes this one straight pass.`,
      }),
    );
  ops.push({ label: "Sand on the lathe through 220 grit, then part off", status: "ok", tools: ["sandpaper"] });
  g.ops = ops;
}

function thrownGroup(g: MadeGroup, f: TurnedForm, body: Material, tools: Tool[]) {
  const shrink = body.shrink ?? 0.12;
  const scale = 1 / (1 - shrink);
  const wet = scaleTurned(f, scale);
  const samples = profileSamples(f, 16);
  const wall = f.wall ?? inches(5 / 16);
  const base = f.base ?? wall;
  const r0 = samples[0][1];
  // Wall volume (thin shell) plus the base, at wet size, plus 35% for throwing and trimming.
  const finishedClay = sideArea(samples) * (wall / 64) + Math.PI * (r0 / 64) ** 2 * (base / 64);
  const wetClay = finishedClay * scale ** 3 * 1.35;
  const pounds = Math.ceil((wetClay * 0.0723) * 4) / 4;
  const wetH = g.dims[0] * scale;
  const limits = tools.filter((t) => t.owned).flatMap((t) => t.caps.filter((c) => c.op === "throw").map((c) => c.maxDepth ?? Infinity));
  // The tallest you can throw in one piece: your wheel's limit, or 14" when no wheel is checked.
  const throwLimit = limits.length ? Math.min(...limits) : inches(14);
  const sections = Math.max(1, Math.ceil(wetH / throwLimit));
  g.clay = {
    body,
    shrink,
    scale,
    wetHeight: round16(wetH),
    wetDiameter: round16(g.dims[2] * scale),
    wetWall: round16(wall * scale),
    wetBase: round16(base * scale),
    pounds,
    sections,
    // Potters work to 1/16".
    wetStations: dedupeStations(stations(wet).map((s) => ({ at: round16(s.at), diameter: round16(s.diameter) }))),
    glaze: findGlaze(f.glaze)?.name ?? "Unglazed",
  };
  g.stations = stations(f);
  const wheel = has(tools, "throw");
  g.ops = [
    { label: `Wedge ${pounds} lb of ${body.name.toLowerCase()}${sections > 1 ? `, in ${sections} balls` : ""}`, status: "ok", tools: [] },
    step(tools, "throw", `Throw to ${fl(round16(wetH))} tall and ${fl(g.clay.wetDiameter)} wide (wet size), walls ${fl(g.clay.wetWall)}${sections > 1 ? `, in ${sections} sections joined leather hard` : ""}. Check the outside with the throwing rib and the height with the gauge`, {
      extra: ["pottery-tools", "printer-3d"],
      fallback: "No wheel checked: throw it at a community studio, or ask a potter to throw it to the printed template.",
    }),
    { label: `Trim the foot leather hard, leaving the base ${fl(g.clay.wetBase)} thick`, status: wheel ? "ok" : "workaround", tools: wheel ? ["pottery-tools"] : [] },
    { label: "Dry slowly under plastic for a week, then bisque fire", status: "ok", tools: [] },
    step(tools, "fire", `${f.glaze && f.glaze !== "none" ? `Glaze (${g.clay.glaze.toLowerCase()}) and fire` : "Fire"} to maturity. Finished size: ${fl(g.dims[0])} tall, ${fl(g.dims[2])} wide`, {
      size: g.dims[2] * scale,
      length: wetH,
      fallback: "Fire it at a studio or a ceramics supply shop that rents kiln space.",
    }),
  ];
  sendIfNot(g, g.ops[1]);
}

/** A turned form scaled about its base (for wet sizes). */
export function scaleTurned(f: TurnedForm, k: number): TurnedForm {
  return {
    ...f,
    profile: f.profile.map((p) => ({ ...p, x: p.x * k, r: p.r * k })),
    ...(f.wall ? { wall: f.wall * k } : {}),
    ...(f.base ? { base: f.base * k } : {}),
  };
}

function spunGroup(g: MadeGroup, f: TurnedForm, m: Material, tools: Tool[]) {
  const samples = profileSamples(f, 16);
  // A flat disc with the same area as the piece, plus 10% for the edge you trim off.
  const area = sideArea(samples) * 64 ** 2 + (f.openBottom ? 0 : Math.PI * samples[0][1] ** 2);
  const disc = Math.round(2 * Math.sqrt(area / Math.PI) * 1.1);
  g.spunDisc = disc;
  g.stations = stations(f);
  g.ops = [
    step(tools, "turn", "Turn a spinning chuck in hardwood to the inside of the profile (use the chart, less the metal thickness)", {
      size: g.dims[2],
      extra: ["turning-tools", "calipers"],
      fallback: "Have the chuck turned, or send the drawing to a metal spinning shop: they make their own chuck.",
    }),
    step(tools, "spin", `Spin a ${fl(disc)} ${m.name.toLowerCase().replace(/,.*$/, "")} disc (${fl(f.wall ?? inches(1 / 16))} thick) over the chuck, then trim the edge`, {
      size: g.dims[2],
      fallback: `No spinning tools checked: send this drawing and the chart to a metal spinning shop (ask for ${m.name.toLowerCase()}), or buy a spun shape close to it.`,
    }),
  ];
  sendIfNot(g, g.ops[1]);
}

function turnedMetalGroup(g: MadeGroup, m: Material, tools: Tool[]) {
  g.stations = stations(g.form as TurnedForm);
  g.ops = [
    step(tools, "metal-turn", `Turn from ${fl(g.dims[2] + inches(1 / 8))} round ${m.name.toLowerCase().replace(/,.*$/, "")} bar, ${fl(g.dims[0] + inches(1 / 2))} long`, {
      size: g.dims[2],
      length: g.dims[0],
      fallback: "Send the drawing and chart to a machine shop, or buy a stock part close to it.",
    }),
  ];
  sendIfNot(g, g.ops[0]);
}

/** A conical (or drum) shade's flat pattern. */
export function shadePattern(f: TurnedForm): ShadeNumbers {
  const s = profileSamples(f, 6);
  const bottom = 2 * s[0][1];
  const top = 2 * s[s.length - 1][1];
  const height = s[s.length - 1][0] - s[0][0];
  const r1 = top / 2;
  const r2 = bottom / 2;
  const slant = Math.hypot(height, r2 - r1);
  const seam = inches(1 / 2);
  let pattern: ShadeNumbers["pattern"];
  if (Math.abs(r2 - r1) < 1) {
    pattern = { inner: 0, outer: 0, angle: 0, width: round16(2 * Math.PI * r2 + seam), height: round16(height) };
  } else {
    const big = Math.max(r1, r2);
    const small = Math.min(r1, r2);
    const outer = (slant * big) / (big - small);
    const inner = outer - slant;
    const angle = (360 * big) / outer + (seam / outer) * (180 / Math.PI);
    const rad = (angle * Math.PI) / 180;
    const width = rad >= Math.PI ? 2 * outer : 2 * outer * Math.sin(rad / 2);
    const h = rad >= Math.PI ? outer * (1 - Math.cos(rad / 2)) : outer - inner * Math.cos(rad / 2);
    pattern = { inner, outer, angle, width: round16(width), height: round16(Math.max(h, slant)) };
  }
  // Fabric: the pattern's box plus 2" all round, on a 54" bolt.
  const yards = Math.ceil((((pattern.height + inches(4)) / 64 / 36) * Math.max(1, Math.ceil((pattern.width + inches(4)) / inches(54)))) * 4) / 4;
  // The harp's top sits at the shade's top ring; its saddle sits about 1-1/2" below the bulb's base.
  const harp = Math.round(height * 0.75 + inches(1.5));
  return { pattern, top: Math.round(top), bottom: Math.round(bottom), height: Math.round(height), slant: Math.round(slant), harp, yards };
}

function shadeGroup(g: MadeGroup, f: TurnedForm, m: Material, tools: Tool[]) {
  const sh = shadePattern(f);
  g.shade = sh;
  const harpIn = Math.min(14, Math.max(7, Math.round(sh.harp / 64)));
  g.ops = [
    { label: `Cut the pattern from adhesive lampshade styrene, ${fl(sh.pattern.width)} × ${fl(sh.pattern.height)} box (print it full size)`, status: "ok", tools: [] },
    { label: `Stick on ${m.name.toLowerCase().replace(/ shade.*$/, "")} and trim it 1/2" proud on the top and bottom edges`, status: "ok", tools: [] },
    { label: `Roll it round a ${fl(sh.top)} top ring with a ${harpIn}" washer fitter and a ${fl(sh.bottom)} bottom ring; glue the seam`, status: own(tools, "clamps") ? "ok" : "workaround", tools: own(tools, "clamps") ? ["clamps"] : [], ...(own(tools, "clamps") ? {} : { how: "Hold the seam with binder clips while the glue sets." }) },
    { label: "Tuck the fabric edges round the rings with a rolling tool", status: "ok", tools: [] },
  ];
}

// ---------------------------------------------------------------------------
// Tube

function tubeGroup(g: MadeGroup, f: TubeForm, m: Material, tools: Tool[]) {
  const run = tubeRun(f);
  // Bend marks: measure from the start of the tube to where each bend starts.
  const pts = f.path;
  const bends: TubeNumbers["bends"] = [];
  let travelled = 0;
  let prevNormal: number[] | null = null;
  const n = pts.length;
  const segs = f.closed ? n : n - 1;
  for (let s = 0; s < segs; s++) {
    const a = pts[s];
    const b = pts[(s + 1) % n];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const bend = run.bends.find((x) => x.corner === b);
    // The bend this straight comes out of (none at the start of an open tube; a loop's first corner is a bend too).
    const from = run.bends.find((x) => x.corner === a);
    const trimIn = from ? from.radius * Math.tan((from.angle * Math.PI) / 360) : 0;
    if (!bend) {
      travelled += seg - trimIn;
      continue;
    }
    const trimOut = bend.radius * Math.tan((bend.angle * Math.PI) / 360);
    travelled += seg - trimIn - trimOut;
    // Roll: the angle between this bend's plane and the last one's.
    const c = b;
    const u1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = pts[(s + 2) % n];
    const u2 = [nx[0] - c[0], nx[1] - c[1], nx[2] - c[2]];
    const nrm = [u1[1] * u2[2] - u1[2] * u2[1], u1[2] * u2[0] - u1[0] * u2[2], u1[0] * u2[1] - u1[1] * u2[0]];
    const nl = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1;
    const nn = nrm.map((x) => x / nl);
    let roll = 0;
    if (prevNormal) {
      const d = Math.max(-1, Math.min(1, nn[0] * prevNormal[0] + nn[1] * prevNormal[1] + nn[2] * prevNormal[2]));
      roll = Math.round((Math.acos(d) * 180) / Math.PI);
    }
    prevNormal = nn;
    bends.push({ mark: Math.round(travelled), angle: Math.round(bend.angle * 10) / 10, roll });
    travelled += bend.radius * ((bend.angle * Math.PI) / 180);
  }
  // Extra at each end for the bender to grip; cut off after.
  const cutLength = Math.round(run.length) + (bends.length ? inches(4) : 0);
  g.tube = { od: f.od, wall: f.wall, bend: f.bend, cutLength, bends };
  const metal = m.name.toLowerCase();
  g.ops = [
    step(tools, "metal-cut", `Cut ${fl(cutLength)} of ${fl(f.od)} tube`, { fallback: "Cut it with a hacksaw and file the end square.", extra: [] }),
    ...(bends.length
      ? [
          step(tools, "bend-tube", `Mark and make ${bends.length} bend${bends.length > 1 ? "s" : ""} on a ${fl(f.bend)} radius die, following the bend schedule`, {
            size: f.od,
            fallback: "No bender checked: order it bent from a tube bending or fab shop. Give them the bend schedule.",
          }),
        ]
      : []),
    { label: "Trim the grip ends off, deburr, and drill any bolt holes", status: "ok", tools: has(tools, "metal-cut") ? tools.filter((t) => t.owned && t.caps.some((c) => c.op === "metal-cut")).slice(0, 1).map((t) => t.id) : [] },
    ...(/chrome|powder/.test(metal) ? [{ label: `Send out for ${metal.includes("chrome") ? "chrome plating" : "powder coating"}`, status: "workaround" as OpStatus, tools: [], how: "A plating or powder coat shop. Bend and drill everything first." }] : []),
  ];
  if (bends.length) sendIfNot(g, g.ops[1]);
}

// ---------------------------------------------------------------------------
// Bent laminations and slings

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

// ---------------------------------------------------------------------------
// Cushions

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

// ---------------------------------------------------------------------------
// Hardware

const HARDWARE_ITEMS: Record<HardwareForm["model"], (f: HardwareForm, d: Ticks[]) => string> = {
  "swivel-base": (f, d) => `${f.arms ?? 4}-star chrome swivel base, ${fl(d[2])} spread, ${fl(d[0])} tall`,
  "lamp-kit": (_f, d) => `Lamp kit: socket, ${Math.round(d[0] / 64)}" harp, finial, 1/8 IP threaded pipe, cord and plug`,
  "wall-standard": (_f, d) => `Slotted wall standard, ${fl(d[0])} long`,
  "shelf-bracket": (_f, d) => `Shelf bracket, ${fl(d[0])}`,
};

// ---------------------------------------------------------------------------

function kindOf(p: Part): MadeKind {
  const f = p.form!;
  const mo = madeOf(p);
  switch (f.kind) {
    case "turned":
      if (mo === "clay") return "thrown";
      if (mo === "shade" || mo === "fabric") return "shade";
      if (mo === "metal") return f.wall ? "spun" : "turned-metal";
      return "turned-wood";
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

const TITLE: Record<MadeKind, string> = {
  "turned-wood": "Turned",
  thrown: "Thrown",
  spun: "Spun",
  "turned-metal": "Machined",
  shade: "Lamp shade",
  tube: "Bent tube",
  "bent-wood": "Bent lamination",
  sling: "Sling",
  cushion: "Cushion",
  hardware: "Hardware",
};

/** Group identical made parts and plan each group. Labels continue after the cut list's. */
export function buildMadeList(parts: Part[], tools: Tool[], firstLabel: (i: number) => string, start: number): MadeGroup[] {
  const groups = new Map<string, MadeGroup>();
  for (const p of parts) {
    if (!p.form) continue;
    const dims = formDims(p.form, p.length, p.width) as [Ticks, Ticks, Ticks];
    const form = bakeForm(p.form, p.length, p.width);
    const kind = kindOf(p);
    const key = `${kind}|${p.materialId ?? p.speciesId}|${dims.join(",")}|${formKey(form)}`;
    let g = groups.get(key);
    if (!g) {
      const m = findMaterial(p.materialId);
      const sp = getSpecies(p.speciesId);
      const materialName = m ? m.name : sp.name;
      g = {
        key,
        label: "",
        kind,
        title: kind === "hardware" ? HARDWARE_ITEMS[(form as HardwareForm).model](form as HardwareForm, dims) : `${TITLE[kind]}, ${materialName.toLowerCase()}`,
        parts: [],
        qty: 0,
        dims,
        form,
        materialName,
        ops: [],
        route: kind === "hardware" ? "buy" : "make",
      };
      switch (kind) {
        case "turned-wood":
          turnedWoodGroup(g, form as TurnedForm, sp, tools);
          break;
        case "thrown":
          thrownGroup(g, form as TurnedForm, m!, tools);
          break;
        case "spun":
          spunGroup(g, form as TurnedForm, m!, tools);
          break;
        case "turned-metal":
          turnedMetalGroup(g, m!, tools);
          break;
        case "shade":
          shadeGroup(g, form as TurnedForm, m!, tools);
          break;
        case "tube":
          tubeGroup(g, form as TubeForm, m ?? { name: "Steel", kind: "metal" } as Material, tools);
          break;
        case "bent-wood":
        case "sling":
          bentGroup(g, form as BentForm, m, tools);
          break;
        case "cushion":
          cushionGroup(g, form as CushionForm, m ?? findMaterial(DEFAULT_MATERIAL.fabric)!, tools);
          break;
        case "hardware":
          g.ops = [{ label: `Buy: ${g.title}`, status: "ok", tools: [] }];
          break;
      }
      groups.set(key, g);
    }
    g.qty++;
    g.parts.push(p);
  }
  const order: MadeKind[] = ["turned-wood", "thrown", "spun", "turned-metal", "shade", "bent-wood", "tube", "sling", "cushion", "hardware"];
  const list = [...groups.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.dims[0] - a.dims[0]);
  list.forEach((g, i) => (g.label = firstLabel(start + i)));
  return list;
}

/** What to buy for made parts, other than boards for turning blanks (those join the lumber list). */
export function madeShopping(made: MadeGroup[]): MaterialBuy[] {
  const out = new Map<string, { item: string; n: number; unit: string; note?: string; round?: number }>();
  const add = (item: string, n: number, unit: string, note?: string, round = 1) => {
    const prev = out.get(item);
    if (prev) prev.n += n;
    else out.set(item, { item, n, unit, note, round });
  };
  for (const g of made) {
    const q = g.qty;
    if (g.clay) add(`${g.clay.body.name} clay`, g.clay.pounds * q, "lb", "Sold in 25 lb bags", 25);
    if (g.clay && g.clay.glaze !== "Unglazed" && g.clay.glaze !== "Unglazed (bare clay)") add(`${g.clay.glaze} glaze`, 1, "pint");
    if (g.kind === "spun" && g.spunDisc) add(`${g.materialName.replace(/,.*$/, "")} sheet for spinning, ${fl(g.spunDisc)} disc`, q, "pc", g.route === "send" ? "The spinning shop supplies this" : undefined);
    if (g.kind === "turned-metal") add(`${g.materialName.replace(/,.*$/, "")} round bar, ${fl(g.dims[2] + inches(1 / 8))}`, ((g.dims[0] + inches(1 / 2)) / 64 / 12) * q, "ft");
    if (g.shade) {
      add(`${g.materialName} fabric`, g.shade.yards * q, "yd");
      add("Adhesive lampshade styrene", q, "sheet");
      add(`Lampshade rings: ${fl(g.shade.top)} washer-fitter top, ${fl(g.shade.bottom)} bottom`, q, "set");
    }
    if (g.tube) add(`${g.materialName.replace(/,.*$/, "")} tube, ${fl(g.tube.od)} OD × ${fl(g.tube.wall)} wall`, (g.tube.cutLength / 64 / 12) * q, "ft", "Usually sold in 6' and 20' lengths");
    if (g.kind === "bent-wood" && g.bent) {
      add(`${g.materialName} veneer, ${fl(g.bent.veneer)}`, ((g.bent.flatLength + 64) * (g.bent.width + 64) * g.bent.layers * q) / 64 ** 2 / 144, "sq ft", "Or bending plywood");
      add("Urea resin glue (for laminations)", 1, "lb");
    }
    if (g.kind === "sling" && g.bent) {
      const sq = (((g.bent.flatLength + 2 * g.bent.wrap) * g.bent.width) / 64 ** 2 / 144) * q;
      if (findMaterial(g.parts[0].materialId)?.kind === "leather") add(`${g.materialName} (8-10 oz)`, Math.ceil(sq * 1.25), "sq ft");
      else add(`${g.materialName}`, Math.ceil((((g.bent.flatLength + 2 * g.bent.wrap) / 64 / 36) * q) * 4) / 4, "yd");
    }
    if (g.cushion) {
      const c = g.cushion;
      add(`${c.foam.name}, ${fl(c.foam.thick)} thick`, ((c.foam.length * c.foam.width) / 64 ** 2 / 144) * q, "sq ft");
      add("Dacron batting", ((c.foam.length + 2 * c.foam.thick) * (c.foam.width + 2 * c.foam.thick) * q) / 64 ** 2 / 1296, "sq yd");
      if (c.yards) add(`${g.materialName}`, c.yards * q, "yd");
      if (c.sqft) add(`${g.materialName}`, c.sqft * q, "sq ft", "Hides run about 50 sq ft");
      if (c.piping) add("Welt cord (piping)", (c.piping / 64 / 36) * q, "yd");
      add("Upholstery zipper", (c.zipper / 64 / 36) * q, "yd");
      if (c.buttons) add("Upholstery buttons", c.buttons * q, "pc", "Cover them in the same material");
    }
    if (g.kind === "hardware") add(g.title, q, "pc");
  }
  const fmt = (n: number, unit: string, round: number) => {
    const v = round > 1 ? Math.ceil(n / round) * round : n < 10 ? Math.ceil(n * 4) / 4 : Math.ceil(n);
    return `${v} ${unit}`;
  };
  return [...out.values()].map((x) => ({ item: x.item, amount: fmt(x.n, x.unit, x.round ?? 1), ...(x.note ? { note: x.note } : {}) }));
}
