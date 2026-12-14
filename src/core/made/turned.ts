/** Turned pieces in the plan: turned wood, thrown clay, spun metal, machined metal and lamp shades. */
import { STOCK } from "../catalog";
import { profileSamples, type TurnedForm } from "../forms";
import { findGlaze, type Material } from "../materials";
import type { Species } from "../species";
import type { OpPlan } from "../steps";
import type { Tool } from "../tools";
import { inches, type Ticks } from "../units";
import { fl, has, own, round16, round32, sendIfNot, step } from "./shop";
import type { MadeGroup, MadeKindDef, ShadeNumbers, Station, TurningBlank } from "./types";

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

/** The board a turning was made from, as its blank, while it's still thick and wide enough. */
export function boardBlank(stockId: string | undefined, species: Species, length: Ticks, diameter: Ticks): TurningBlank | null {
  const stock = STOCK.find((s) => s.id === stockId && s.kind === "board");
  if (!stock || diameter > length) return null;
  const square = Math.min(stock.thickness, stock.width);
  if (square < diameter) return null;
  const len = length + inches(1);
  return { stock, species, mode: "spindle", square, length: len, layers: 1, pieces: [{ length: len, width: square, count: 1 }] };
}

function turnedWoodGroup(g: MadeGroup, f: TurnedForm, sp: Species, tools: Tool[]) {
  const [L, D] = [g.dims[0], g.dims[2]];
  const blank = boardBlank(f.blank, sp, L, D) ?? turningBlank(sp, L, D);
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
    glazeId: findGlaze(f.glaze)?.id ?? "none",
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


const metalName = (g: MadeGroup) => g.materialName.replace(/,.*$/, "");

export const turnedWood: MadeKindDef = {
  kind: "turned-wood",
  title: "Turned",
  plan: (g, c) => turnedWoodGroup(g, c.form as TurnedForm, c.species, c.tools),
  // The blank's boards join the lumber list (see plan.ts).
  shop: () => {},
};

export const thrown: MadeKindDef = {
  kind: "thrown",
  title: "Thrown",
  material: "clay",
  plan: (g, c) => thrownGroup(g, c.form as TurnedForm, c.material!, c.tools),
  shop(g, add) {
    const clay = g.clay!;
    add(`clay:${clay.body.id}`, `${clay.body.name} clay`, clay.pounds * g.qty, "lb", "Sold in 25 lb bags", 25);
    if (clay.glazeId !== "none") add(`glaze:${clay.glazeId}`, `${clay.glaze} glaze`, 1, "pint");
  },
};

export const spun: MadeKindDef = {
  kind: "spun",
  title: "Spun",
  material: "metal",
  plan: (g, c) => spunGroup(g, c.form as TurnedForm, c.material!, c.tools),
  shop(g, add) {
    add(`spin-sheet:${g.material?.id}:${g.spunDisc}`, `${metalName(g)} sheet for spinning, ${fl(g.spunDisc!)} disc`, g.qty, "pc", g.route === "send" ? "The spinning shop supplies this" : undefined);
  },
};

export const turnedMetal: MadeKindDef = {
  kind: "turned-metal",
  title: "Machined",
  material: "metal",
  plan: (g, c) => turnedMetalGroup(g, c.material!, c.tools),
  shop(g, add) {
    const dia = g.dims[2] + inches(1 / 8);
    add(`bar:${g.material?.id}:${dia}`, `${metalName(g)} round bar, ${fl(dia)}`, ((g.dims[0] + inches(1 / 2)) / 64 / 12) * g.qty, "ft");
  },
};

export const shade: MadeKindDef = {
  kind: "shade",
  title: "Lamp shade",
  material: "shade",
  plan: (g, c) => shadeGroup(g, c.form as TurnedForm, c.material!, c.tools),
  shop(g, add) {
    const sh = g.shade!;
    add(`shade-fabric:${g.material?.id}`, `${g.materialName} fabric`, sh.yards * g.qty, "yd");
    add("shade-styrene", "Adhesive lampshade styrene", g.qty, "sheet");
    add(`shade-rings:${sh.top}:${sh.bottom}`, `Lampshade rings: ${fl(sh.top)} washer-fitter top, ${fl(sh.bottom)} bottom`, g.qty, "set");
  },
};
