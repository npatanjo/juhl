/**
 * Solids for made parts (see forms.ts), built with Manifold in inches in the
 * part's own coordinates: x from 0 to its length, y through its thickness,
 * z across its width. Turned pieces spin round a line along x through the
 * middle of the other two.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import type { Dims } from "./features";
import {
  bakeForm,
  bentOutline,
  STANDARD_PITCH,
  cross,
  profileSamples,
  tubeRun,
  type BentForm,
  type CushionForm,
  type Form,
  type HardwareForm,
  type TubeForm,
  type TurnedForm,
} from "./forms";
import type { Vec3 } from "./geometry";
import { TICKS_PER_INCH } from "./units";

const IN = 1 / TICKS_PER_INCH;

/** Segments round a circle of radius r (inches): smooth up close, cheap when small. */
/** 1 for full detail; lower while a shape is being dragged, so it keeps up with the pointer. */
let detail = 1;

/** Build with coarser curves (for live previews while dragging a profile). */
export function draftDetail<T>(fn: () => T): T {
  const was = detail;
  detail = 0.4;
  try {
    return fn();
  } finally {
    detail = was;
  }
}

export const segmentsFor = (r: number, lo = 24, hi = 96) => Math.max(Math.round(lo * detail), Math.min(Math.round(hi * detail), Math.round((Math.round(r * 24) + 24) * detail)));

function del(...xs: { delete(): void }[]) {
  for (const x of xs) x.delete();
}

/** The solid for a form at the part's size `d` (ticks). The caller must delete() it. */
export function formSolid(m: ManifoldToplevel, form: Form, d: Dims): Manifold | null {
  const f = bakeForm(form, d[0], d[2]);
  try {
    switch (f.kind) {
      case "turned":
        return turnedSolid(m, f, d);
      case "tube":
        return tubeSolid(m, f);
      case "bent":
        return bentSolid(m, f, d);
      case "cushion":
        return cushionSolid(m, f, d);
      case "hardware":
        return hardwareSolid(m, f, d);
    }
  } catch (e) {
    console.error("Couldn't build the made part", e);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Turned

/** The half-section of a turned piece in (r, x) inches, ready to revolve. */
export function turnedSection(m: ManifoldToplevel, f: TurnedForm): CrossSection | null {
  const s = profileSamples(f, detail < 1 ? 5 : 12).map(([x, r]) => [r * IN, x * IN] as [number, number]);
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
    const shrunk = closedCav.offset(-f.wall * IN, "Round", 2, detail < 1 ? 8 : 24);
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

function turnedSolid(m: ManifoldToplevel, f: TurnedForm, d: Dims): Manifold | null {
  const section = turnedSection(m, f);
  if (!section) return null;
  const rMax = Math.max(...f.profile.map((p) => p.r)) * IN;
  const solid = section.revolve(segmentsFor(rMax, 32, 128));
  section.delete();
  // Revolve spins about y and lays that axis along z: (r cos, r sin, x). Send z -> x.
  const T = d[1] * IN;
  const W = d[2] * IN;
  const out = solid.transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, T / 2, W / 2, 1] as any);
  solid.delete();
  return out;
}

// ---------------------------------------------------------------------------
// Tube

/** Column-major 4x4 taking x, y, z to the given axes, then moving by t. */
function basis(ex: Vec3, ey: Vec3, ez: Vec3, t: Vec3): number[] {
  return [...ex, 0, ...ey, 0, ...ez, 0, ...t, 1];
}

function anyPerp(u: Vec3): Vec3 {
  const a: Vec3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const c = cross(u, a);
  const l = Math.hypot(...c);
  return [c[0] / l, c[1] / l, c[2] / l];
}

function tubeSolid(m: ManifoldToplevel, f: TubeForm): Manifold | null {
  const run = tubeRun(f);
  const r = (f.od / 2) * IN;
  const segs = segmentsFor(r, 20, 40);
  const pieces: Manifold[] = [];
  const toIn = (v: Vec3): Vec3 => [v[0] * IN, v[1] * IN, v[2] * IN];
  for (const s of run.straights) {
    const a = toIn(s.from);
    const b = toIn(s.to);
    const v: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const h = Math.hypot(...v);
    if (h < 1e-4) continue;
    const ez: Vec3 = [v[0] / h, v[1] / h, v[2] / h];
    const ex = anyPerp(ez);
    const ey = cross(ez, ex);
    // A hair longer at each end so it fuses with the bends.
    const cyl = m.Manifold.cylinder(h + 0.002, r, r, segs).translate([0, 0, -0.001]);
    pieces.push(cyl.transform(basis(ex, ey, ez, a) as any));
    cyl.delete();
  }
  for (const bend of run.bends) {
    const C = toIn(bend.center);
    const S = toIn(bend.start);
    const R = bend.radius * IN;
    if (R < 1e-4) continue;
    const ex: Vec3 = [(S[0] - C[0]) / R, (S[1] - C[1]) / R, (S[2] - C[2]) / R];
    const E = toIn(bend.end);
    const toEnd: Vec3 = [E[0] - C[0], E[1] - C[1], E[2] - C[2]];
    // In-plane direction square to ex, toward the end of the arc.
    const k = toEnd[0] * ex[0] + toEnd[1] * ex[1] + toEnd[2] * ex[2];
    const perp: Vec3 = [toEnd[0] - ex[0] * k, toEnd[1] - ex[1] * k, toEnd[2] - ex[2] * k];
    const pl = Math.hypot(...perp) || 1;
    const ey: Vec3 = [perp[0] / pl, perp[1] / pl, perp[2] / pl];
    const ez = cross(ex, ey);
    const circle = m.CrossSection.circle(r, segs).translate([R, 0]);
    // revolve() spins round y and maps y -> z: the ring lies in x-y, starting on +x toward +y.
    const arc = circle.revolve(Math.max(12, Math.round((segs * bend.angle) / 90)), bend.angle + 0.05);
    circle.delete();
    pieces.push(arc.transform(basis(ex, ey, ez, C) as any));
    arc.delete();
  }
  if (!pieces.length) return null;
  const out = m.Manifold.union(pieces);
  del(...pieces);
  return out;
}

// ---------------------------------------------------------------------------
// Bent laminations and slings

function bentSolid(m: ManifoldToplevel, f: BentForm, d: Dims): Manifold | null {
  const outline = bentOutline(f, detail < 1 ? 5 : 12).map(([x, y]) => [x * IN, y * IN] as [number, number]);
  const cs = new m.CrossSection([outline], "NonZero");
  const W = d[2] * IN;
  let solid = cs.extrude(W);
  cs.delete();
  const dish = (f.dish ?? 0) * IN;
  if (dish) {
    const fine = solid.refineToLength(Math.max(0.4, W / 24) / detail);
    solid.delete();
    solid = fine.warp((v) => {
      const u = (2 * v[2]) / W - 1;
      v[1] += dish * (1 - u * u);
    });
    fine.delete();
  }
  return solid;
}

// ---------------------------------------------------------------------------
// Cushions

function cushionSolid(m: ManifoldToplevel, f: CushionForm, d: Dims): Manifold | null {
  const L = d[0] * IN;
  const W = d[2] * IN;
  const T = f.thick * IN;
  const crown = f.crown * IN;
  const round = f.style === "bun" ? T / 2 - 0.01 : f.style === "knife" ? Math.min(T / 2 - 0.01, 1.25) : Math.min(T / 2 - 0.01, 0.6);
  const rr = Math.max(0.05, Math.min(round, L / 2 - 0.01, W / 2 - 0.01));
  const segs = 20;
  const balls: Manifold[] = [];
  for (const x of [rr, L - rr]) for (const y of [rr, T - rr]) for (const z of [rr, W - rr]) balls.push(m.Manifold.sphere(rr, segs).translate([x, y, z]));
  const hull = m.Manifold.hull(balls);
  del(...balls);
  const fine = hull.refineToLength(Math.max(0.5, Math.min(L, W) / 28) / detail);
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
}

// ---------------------------------------------------------------------------
// Hardware

/** Build upright (y up, centered on x = z = 0) then lay up along the part's length. */
function upright(solid: Manifold, d: Dims): Manifold {
  const T = d[1] * IN;
  const W = d[2] * IN;
  // x -> y, y -> x (length), z -> -z: a proper turn, so the solid stays right side out.
  const out = solid.transform([0, 1, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, T / 2, W / 2, 1] as any);
  solid.delete();
  return out;
}

function hardwareSolid(m: ManifoldToplevel, f: HardwareForm, d: Dims): Manifold | null {
  if (f.model === "wall-standard") return wallStandard(m, d);
  if (f.model === "shelf-bracket") return shelfBracket(m, d);
  const H = d[0] * IN;
  const R = (d[2] * IN) / 2;
  const parts: Manifold[] = [];
  if (f.model === "swivel-base") {
    const arms = f.arms ?? 4;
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
    const hub = m.Manifold.cylinder(hubY + 0.6, 1.3, 1.1, 40).rotate([-90, 0, 0]);
    parts.push(hub);
    const post = m.Manifold.cylinder(H - hubY - 0.9, 0.7, 0.7, 32).rotate([-90, 0, 0]).translate([0, hubY + 0.5, 0]);
    parts.push(post);
    const plate = m.Manifold.cube([7, 0.3, 7], true).translate([0, H - 0.15, 0]);
    parts.push(plate);
  } else {
    // Lamp kit: socket on a threaded neck, a harp rising round the bulb, and a finial.
    const neck = m.Manifold.cylinder(1.2, 0.19, 0.19, 16).rotate([-90, 0, 0]);
    const saddle = m.Manifold.cube([R * 2, 0.12, 0.6], true).translate([0, 1.2, 0]);
    const socket = m.Manifold.cylinder(2.4, 0.62, 0.62, 32).rotate([-90, 0, 0]).translate([0, 1.3, 0]);
    parts.push(neck, saddle, socket);
    const wire = 0.06;
    for (const side of [-1, 1]) {
      const a = m.Manifold.sphere(wire, 8).translate([side * (R - wire), 1.25, 0]);
      const b = m.Manifold.sphere(wire, 8).translate([side * 0.25, H - 0.4, 0]);
      parts.push(m.Manifold.hull([a, b]));
      del(a, b);
    }
    parts.push(m.Manifold.cylinder(0.12, 0.3, 0.3, 16).rotate([-90, 0, 0]).translate([0, H - 0.45, 0]));
    parts.push(m.Manifold.sphere(0.32, 16).translate([0, H - 0.3, 0]));
  }
  const all = m.Manifold.union(parts);
  del(...parts);
  return upright(all, d);
}

/** A U-channel standard (open side facing out, +y) with a double row of slots every inch. */
function wallStandard(m: ManifoldToplevel, d: Dims): Manifold {
  const [L, T, W] = d.map((x) => x * IN);
  const wall = 0.07;
  const outer = m.Manifold.cube([L, T, W]);
  const channel = m.Manifold.cube([L + 0.2, T, W - 2 * wall]).translate([-0.1, wall, wall]);
  let s = outer.subtract(channel);
  del(outer, channel);
  // Slots through the face that sits against the wall's far side, so brackets hook in.
  const slots: Manifold[] = [];
  const pitch = STANDARD_PITCH * IN;
  for (let x = 1; x + 0.6 < L; x += pitch)
    for (const z of [W * 0.3, W * 0.7]) slots.push(m.Manifold.cube([0.6, wall * 3, 0.13]).translate([x, T - wall * 2, z - 0.065]));
  // The channel above leaves the front open; give it lips with the slots in them.
  const lips = [m.Manifold.cube([L, wall, W * 0.38]).translate([0, T - wall, 0]), m.Manifold.cube([L, wall, W * 0.38]).translate([0, T - wall, W * 0.62])];
  const withLips = m.Manifold.union([s, ...lips]);
  del(s, ...lips);
  s = withLips;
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
