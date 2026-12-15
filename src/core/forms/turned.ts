/** Turned pieces: a profile spun round the part's length (wood, clay, spun metal, shades). */
import type { CrossSection, ManifoldToplevel } from "manifold-3d";
import { inches, TICKS_PER_INCH } from "../units";
import { curveTurn, del, fairSamples, isInt, segmentsFor, smoothCurve } from "./curves";
import type { FormDef } from "./def";
import type { ProfilePoint, SolidOpts, TurnedForm } from "./types";

const IN = 1 / TICKS_PER_INCH;

/** The outside of a turned piece as [x, r] samples in ticks. */
export function profileSamples(f: TurnedForm, per = 12): [number, number][] {
  return smoothCurve(
    f.profile.map((p) => ({ a: p.x, b: p.r, sharp: p.sharp })),
    per,
  ).map(([x, r]) => [x, Math.max(0, r)]);
}

/** The outside of a turned piece for building its solid: sampled by how much it bends (see fairSamples). */
export function profileOutline(f: TurnedForm, maxTurnDeg: number): [number, number][] {
  return fairSamples(
    f.profile.map((p) => ({ a: p.x, b: p.r, sharp: p.sharp })),
    maxTurnDeg,
    inches(1),
  ).map(([x, r]) => [x, Math.max(0, r)]);
}

/** True when a turned profile is a straight cone or drum (every point on the line from bottom to top, within 1/16"). */
export function isStraightProfile(f: TurnedForm): boolean {
  const pts = [...f.profile].sort((a, b) => a.x - b.x);
  const a = pts[0];
  const b = pts[pts.length - 1];
  if (b.x === a.x) return true;
  return pts.every((p) => Math.abs(a.r + ((b.r - a.r) * (p.x - a.x)) / (b.x - a.x) - p.r) <= inches(1 / 16));
}

/** How much thinner than wide a turned piece is: 1 for round, less for an oval (see TurnedForm.flat). */
export function ovalRatio(f: TurnedForm): number {
  return f.flat && f.flat > 0 && f.flat < 1000 ? Math.max(0.1, f.flat / 1000) : 1;
}

/** The flat setting for an oval `thick` across when it's `width` wide (undefined when that's round). */
export function flatFor(thick: number, width: number): number | undefined {
  if (width <= 0 || thick >= width) return undefined;
  return Math.max(100, Math.min(999, Math.round((thick / width) * 1000)));
}

const pp = (x: number, r: number, sharp?: boolean): ProfilePoint => ({ x: inches(x), r: inches(r), ...(sharp ? { sharp } : {}) });

/** A plain spindle: a gentle taper. */
export function spindleProfile(): ProfilePoint[] {
  return [pp(0, 0.75, true), pp(0.5, 0.75), pp(6, 0.6), pp(11.5, 0.45), pp(12, 0.45, true)];
}

/** A bellied vase, thrown in clay: open at the top. */
export function vaseProfile(): ProfilePoint[] {
  return [pp(0, 2.25, true), pp(0.6, 3), pp(3.5, 3.6), pp(6.5, 2.4), pp(8.5, 1.1), pp(9.5, 1.0), pp(10, 1.2, true)];
}

/** A spun metal flare: wide at the bottom, narrowing to a neck. */
export function flareProfile(): ProfilePoint[] {
  return [pp(0, 3, true), pp(0.6, 2.6), pp(2.5, 1.3), pp(5, 0.75), pp(6, 0.7, true)];
}

/** A drum shade. */
export function drumProfile(): ProfilePoint[] {
  return [pp(0, 8, true), pp(10, 8, true)];
}

/** A squat round base (a turned donut), solid. */
export function baseProfile(): ProfilePoint[] {
  return [pp(0, 3.2, true), pp(0.5, 4), pp(1.2, 4.2), pp(2, 3.6), pp(2.4, 2.4, true)];
}

export function defaultTurned(kind: "wood" | "clay" | "metal" | "shade"): TurnedForm {
  switch (kind) {
    case "wood":
      return { kind: "turned", profile: spindleProfile() };
    case "clay":
      return { kind: "turned", profile: vaseProfile(), wall: inches(5 / 16), base: inches(3 / 8) };
    case "metal":
      return { kind: "turned", profile: flareProfile(), wall: inches(1 / 16), openBottom: true };
    case "shade":
      return { kind: "turned", profile: drumProfile(), wall: inches(1 / 16), openBottom: true };
  }
}

/** The half-section of a turned piece in (r, x) inches, ready to revolve. */
export function turnedSection(m: ManifoldToplevel, f: TurnedForm, o: SolidOpts): CrossSection | null {
  const draft = o.detail < 1;
  const s = profileOutline(f, curveTurn(o.detail)).map(([x, r]) => [r * IN, x * IN] as [number, number]);
  if (s.length < 2) return null;
  const x0 = s[0][1];
  const x1 = s[s.length - 1][1];
  const outer: [number, number][] = [[0, x0], ...s, [0, x1]];
  let section = new m.CrossSection([outer], "EvenOdd");
  if (f.wall) {
    // The cavity: the same outline grown past any open end, shrunk by the wall.
    const E = 50;
    const ext: [number, number][] = [...s];
    ext.push([s[s.length - 1][0], x1 + E]);
    if (f.openBottom) ext.unshift([s[0][0], x0 - E]);
    // Closed well past the axis, so shrinking it doesn't pull it off the axis.
    const closedCav = new m.CrossSection([[[-10, ext[0][1]], ...ext, [-10, ext[ext.length - 1][1]]]], "EvenOdd");
    const shrunk = closedCav.offset(-f.wall * IN, "Round", 2, draft ? 8 : 24);
    const keepFrom = f.openBottom ? x0 - E : x0 + (f.base ?? f.wall) * IN;
    const band = m.CrossSection.square([100, x1 + E - keepFrom]).translate([0, keepFrom]);
    const cavity = shrunk.intersect(band);
    const next = section.subtract(cavity);
    del(section, closedCav, shrunk, band, cavity);
    section = next;
  } else if (f.bore) {
    const hole = m.CrossSection.square([(f.bore / 2) * IN, x1 - x0 + 2]).translate([0, x0 - 1]);
    const next = section.subtract(hole);
    del(section, hole);
    section = next;
  }
  if (section.isEmpty()) {
    section.delete();
    return null;
  }
  return section;
}

export const turned: FormDef<"turned"> = {
  kind: "turned",
  materials: ["wood", "clay", "metal", "shade"],
  shapeSets: { length: true, width: true },

  clean(x) {
    if (!Array.isArray(x.profile)) return null;
    const profile = x.profile
      .filter((p: any) => p && isInt(p.x) && isInt(p.r) && p.r >= 0)
      .map((p: any) => ({ x: p.x, r: p.r, ...(p.sharp ? { sharp: true } : {}) }));
    if (profile.length < 2) return null;
    const out: TurnedForm = { kind: "turned", profile };
    if (isInt(x.wall) && x.wall > 0) out.wall = x.wall;
    if (isInt(x.base) && x.base > 0) out.base = x.base;
    if (x.openBottom) out.openBottom = true;
    if (isInt(x.bore) && x.bore > 0) out.bore = x.bore;
    if (typeof x.glaze === "string") out.glaze = x.glaze;
    if (typeof x.blank === "string") out.blank = x.blank;
    if (isInt(x.flat) && x.flat >= 100 && x.flat < 1000) out.flat = x.flat;
    return out;
  },

  nativeSize(f) {
    // From the points you placed, so sizes read as you typed them (the curve may bulge a hair past them).
    const xs = f.profile.map((p) => p.x);
    const h = Math.max(...xs) - Math.min(...xs);
    const d = 2 * Math.max(...f.profile.map((p) => p.r));
    return [h, Math.round(d * ovalRatio(f)), d];
  },

  dims: (f, length, width) => [length, Math.max(1, Math.round(width * ovalRatio(f))), width],
  origin: (f) => [Math.min(...f.profile.map((p) => p.x)), 0, 0],

  fit(f, length, width) {
    const [h, , d] = turned.nativeSize(f);
    // The piece always starts at the bottom of the part, even when the lowest dot was raised.
    const x0 = Math.min(...f.profile.map((p) => p.x));
    const sx = h > 0 ? length / h : 1;
    const sr = d > 0 ? width / d : 1;
    if (sx === 1 && sr === 1 && x0 === 0) return f;
    return { ...f, profile: f.profile.map((p) => ({ ...p, x: Math.round((p.x - x0) * sx), r: Math.max(0, Math.round(p.r * sr)) })) };
  },

  issues(f) {
    const out: string[] = [];
    const s = profileSamples(f, 6);
    if (f.wall) {
      const thin = s.slice(1, -1).some(([, r]) => r < f.wall! * 1.5);
      if (thin && !f.openBottom) out.push("The opening or a neck is narrower than the walls allow. Widen it.");
    }
    if (f.bore && s.slice(1, -1).some(([, r]) => r * 2 < f.bore! + inches(1 / 4))) out.push("Too thin around the cord hole somewhere. Thicken it or use a smaller hole.");
    return out;
  },

  solid(m, f, d, o) {
    const section = turnedSection(m, f, o);
    if (!section) return null;
    const rMax = Math.max(...f.profile.map((p) => p.r)) * IN;
    const solid = section.revolve(segmentsFor(rMax, o.detail, 32, 128));
    section.delete();
    // Revolve spins about y and lays that axis along z: (r cos, r sin, x). Send z -> x,
    // and squash the thickness for an oval.
    const T = d[1] * IN;
    const W = d[2] * IN;
    const k = ovalRatio(f);
    const out = solid.transform([0, k, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, T / 2, W / 2, 1] as any);
    solid.delete();
    return out;
  },
};
