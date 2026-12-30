/**
 * 3D printing a design: any parts, as one joined-up model or as separate
 * pieces to put together, at full size or scaled down.
 *
 * 1. Each part's real solid (joints cut, tenons on) is placed in the world.
 * 2. One model: the parts are fused. Separate pieces: joints get a little
 *    clearance so printed pieces slide together.
 * 3. Each piece is turned to sit on its best flat side.
 * 4. Anything bigger than the printer is cut into sections, with matching
 *    peg holes across each cut and printed pegs to line them up.
 */
import type { CrossSection, Manifold, ManifoldToplevel, Mat4 } from "manifold-3d";
import type { Feature } from "./features";
import { VIEW_DETAIL } from "./forms";
import { cutSpec, cutsParts } from "./joints";
import { localSize, partMatrix, type Part, type Project } from "./model";
import { BED_MARGIN, looseEdges, packPlates, printPart, type Placement, type PrintPart } from "./printFile";
import { buildSolid, manifoldLib } from "./shape";
import type { Tool } from "./tools";
import { TICKS_PER_INCH } from "./units";

export type PrintMode = "one" | "pieces";
/** How many times smaller than life (1 = full size), or "fit": as big as the printer takes in one go. */
export type PrintScale = number | "fit";

export interface PrintOptions {
  mode: PrintMode;
  scale: PrintScale;
  /** Printer's room in mm: width, depth, height. */
  printer: [number, number, number];
}

export interface PrintPiece extends PrintPart {
  /** Outline seen from above (mm, same origin as the piece), for the preview. */
  outline: [number, number][][];
  /** A peg for lining up sections, not part of the design. */
  peg?: boolean;
}

export interface PrintJob {
  pieces: PrintPiece[];
  places: Placement[];
  plates: number;
  /** The scale used: 1 in this many. */
  ratio: number;
  /** Size of the whole model at this scale as it stands in the design (mm): width, depth, height. */
  overall: [number, number, number];
  /** How many of the pieces are sections of something too big for the bed. */
  sections: number;
  pegs: number;
  /** One model only: how many separate bodies it came out as (more than 1: some parts don't touch). */
  bodies: number;
  /** Parts with walls too thin to print at this scale. */
  thin: string[];
  /** Parts whose shape couldn't be built. */
  failed: string[];
  /** Set instead of pieces when it would be an unreasonable number of them. */
  tooMany?: number;
}

const IN = 1 / TICKS_PER_INCH;
const MM = 25.4;
/** Room left around each side of a joint so printed pieces slide together (mm). */
const CLEARANCE = 0.15;
/** One model: each part grows by this much (mm) so parts that only touch print as one body. */
const FUSE = 0.04;
/** Two lines from a normal 0.4 mm nozzle: thinner than this doesn't print well (mm). */
export const MIN_WALL = 0.8;
/** More sections than this isn't a print job, it's a mistake in the scale. */
const MOST_SECTIONS = 400;
/** Pegs to try, biggest first: hole radius and how far it goes into each side (mm). */
const PEGS = [
  { r: 3, depth: 8 },
  { r: 2, depth: 6 },
  { r: 1.25, depth: 4 },
];
/** Wood left around a peg hole, and how much thinner the peg is than its hole, on the radius (mm). */
const PEG_WALL = 1.2;
const PEG_LOOSE = 0.1;
/** Curves are thinned out to within this of their true shape (mm): well under what a printer can show. */
const FINE = 0.01;

/** The printer's room in mm from the Tools screen (a Bambu Lab A1 mini when there's none). */
export function printerRoom(tools: Tool[]): { name: string | null; room: [number, number, number] } {
  const has = (t: Tool) => t.owned && t.caps.some((c) => c.op === "print-3d");
  const t = tools.find(has);
  const c = t?.caps.find((x) => x.op === "print-3d");
  const w = c?.maxDepth && c.maxLength ? c.maxDepth * IN * MM : 180;
  const d = c?.maxDepth && c.maxLength ? c.maxLength * IN * MM : 180;
  // The Tools screen has no height: hobby printers are about as tall as their bed is wide.
  return { name: t ? t.name.replace(/\s*\(.*\)$/, "") : null, room: [w, d, Math.min(w, d)] };
}

/** World (y up) to bed (z up). */
const STAND: Mat4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const del = (...xs: ({ delete(): void } | null | undefined)[]) => {
  for (const x of xs) x?.delete();
};

/** A part's solid as it's really cut, tenons and all, standing on the bed's axes (inches, z up). */
function realSolid(part: Part, project: Project, byId: Map<string, Part>): Manifold | null {
  const spec = cutSpec(part, project.joints, byId);
  const s = buildSolid(spec.dims, spec.features, [], part.form, VIEW_DETAIL);
  if (!s) return null;
  if (s.isEmpty()) {
    s.delete();
    return null;
  }
  // A tenon on End 1 shifts everything along: put the body back where the part is.
  const add1 = Math.max(0, ...spec.tenons.filter((t) => t.end === "end1").map((t) => t.spec.length));
  const a = s.translate([-add1 * IN, 0, 0]);
  const b = a.transform(partMatrix(part) as Mat4);
  const out = b.transform(STAND);
  del(s, a, b);
  return out;
}

/** Which parts slot into which: [the one that goes in, the one with the slot]. */
function slots(project: Project, parts: Part[]): [string, string][] {
  const ids = new Set(parts.map((p) => p.id));
  const out = new Map<string, [string, string]>();
  const add = (a: string, b: string) => {
    if (a !== b && ids.has(a) && ids.has(b)) out.set(`${a}>${b}`, [a, b]);
  };
  for (const j of project.joints) if (cutsParts(j.type) && j.type !== "miter") add(j.a, j.b);
  for (const p of parts) for (const f of (p.features ?? []) as Feature[]) if (f.type === "part-cut" && f.mode === "notch") add(f.to, p.id);
  return [...out.values()];
}

/** The part of `solid` near `slot`, grown by about `by` along the axes: enough to open up the slot it goes into. */
function grown(m: ManifoldToplevel, solid: Manifold, slot: Manifold, by: number, axes: V3[]): Manifold {
  const b = slot.boundingBox();
  const cube = m.Manifold.cube([0, 1, 2].map((i) => b.max[i] - b.min[i] + 4 * by) as V3);
  const around = cube.translate(b.min.map((x) => x - 2 * by) as V3);
  const cut = solid.intersect(around);
  const near = cut.simplify(3 * FINE);
  const copies = axes.flatMap((a) => [1, -1].map((s) => near.translate([a[0] * by * s, a[1] * by * s, a[2] * by * s])));
  const out = m.Manifold.union([near, ...copies]);
  del(cube, around, cut, near, ...copies);
  return out;
}

/** A part's own axes as directions on the bed. */
function partAxes(p: Part): V3[] {
  const m = partMatrix(p);
  return [0, 1, 2].map((c) => [m[c * 4], -m[c * 4 + 2], m[c * 4 + 1]] as V3);
}

// ---------------------------------------------------------------------------
// Which side goes down

/** The turn that sets direction `n` straight down. */
function downTurn(n: V3): Mat4 {
  // Rows: any two directions square to n, then straight up (-n).
  const up: V3 = [-n[0], -n[1], -n[2]];
  const seed: V3 = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const k = dot(seed, up);
  let u: V3 = [seed[0] - k * up[0], seed[1] - k * up[1], seed[2] - k * up[2]];
  const l = Math.hypot(...u);
  u = [u[0] / l, u[1] / l, u[2] / l];
  const v: V3 = [up[1] * u[2] - up[2] * u[1], up[2] * u[0] - up[0] * u[2], up[0] * u[1] - up[1] * u[0]];
  return [u[0], v[0], up[0], 0, u[1], v[1], up[1], 0, u[2], v[2], up[2], 0, 0, 0, 0, 1];
}

/** A solid's corners and triangles, with each triangle's direction and area. */
function triangles(s: Manifold) {
  const mesh = s.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const tris = mesh.triVerts;
  const verts = new Float64Array((vp.length / np) * 3);
  for (let i = 0; i < vp.length / np; i++) for (let k = 0; k < 3; k++) verts[i * 3 + k] = vp[i * np + k];
  const count = tris.length / 3;
  const n = new Float64Array(tris.length);
  const area = new Float64Array(count);
  for (let t = 0; t < count; t++) {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const ex = verts[b] - verts[a], ey = verts[b + 1] - verts[a + 1], ez = verts[b + 2] - verts[a + 2];
    const fx = verts[c] - verts[a], fy = verts[c + 1] - verts[a + 1], fz = verts[c + 2] - verts[a + 2];
    const x = ey * fz - ez * fy, y = ez * fx - ex * fz, z = ex * fy - ey * fx;
    const l = Math.hypot(x, y, z);
    area[t] = l / 2;
    if (l) n.set([x / l, y / l, z / l], t * 3);
  }
  return { verts, tris, count, n, area };
}

/**
 * Turn a piece (mm) to sit on the side with the most real contact with the
 * bed, as long as it isn't tall and tippy that way, then square it to the bed
 * with its long side across.
 */
function layDown(solid: Manifold): Manifold {
  const hull = solid.hull();
  const faces = triangles(hull);
  hull.delete();
  // The hull's flat sides, largest first, plus the way it already stands.
  const byDir = new Map<string, { n: V3; area: number }>();
  for (let t = 0; t < faces.count; t++) {
    if (!faces.area[t]) continue;
    const n: V3 = [faces.n[t * 3], faces.n[t * 3 + 1], faces.n[t * 3 + 2]];
    const key = n.map((x) => Math.round(x * 500)).join();
    const same = byDir.get(key);
    if (same) same.area += faces.area[t];
    else byDir.set(key, { n, area: faces.area[t] });
  }
  const sides = [...byDir.values()].sort((x, y) => y.area - x.area).slice(0, 16);
  sides.unshift({ n: [0, 0, -1], area: Infinity });
  const skin = triangles(solid);
  const { verts: v, tris, n: tn, area } = skin;
  const reach = new Float64Array(v.length / 3);
  let best = { n: [0, 0, -1] as V3, score: -1 };
  for (const { n } of sides) {
    let lo = -Infinity;
    let hi = Infinity;
    for (let i = 0; i < reach.length; i++) {
      const h = v[i * 3] * n[0] + v[i * 3 + 1] * n[1] + v[i * 3 + 2] * n[2];
      reach[i] = h;
      if (h > lo) lo = h;
      if (h < hi) hi = h;
    }
    const near = lo - 0.05;
    let contact = 0;
    for (let t = 0; t < skin.count; t++) {
      if (reach[tris[t * 3]] < near || reach[tris[t * 3 + 1]] < near || reach[tris[t * 3 + 2]] < near) continue;
      if (tn[t * 3] * n[0] + tn[t * 3 + 1] * n[1] + tn[t * 3 + 2] * n[2] > 0.999) contact += area[t];
    }
    const tippy = contact ? (lo - hi) / (6 * Math.sqrt(contact)) : 1;
    const score = contact / Math.max(1, tippy) ** 2;
    // The way it already stands is looked at first, and wins a near tie.
    if (score > best.score * 1.02 + 1e-6) best = { n, score };
  }
  const down = best.n[2] < -0.99999 ? solid.translate([0, 0, 0]) : solid.transform(downTurn(best.n));
  // Square to the bed: the tightest rectangle round its shadow has a side along the shadow's hull.
  const shadow = down.project();
  const round = shadow.hull();
  const pts = round.toPolygons()[0] ?? [];
  del(shadow, round);
  let turn = { deg: 0, area: Infinity };
  const angles = [0, ...pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length];
    return Math.atan2(q[1] - p[1], q[0] - p[0]);
  })];
  for (const a of angles) {
    const [c, s] = [Math.cos(-a), Math.sin(-a)];
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of pts) {
      const u = x * c - y * s;
      const v = x * s + y * c;
      x0 = Math.min(x0, u);
      x1 = Math.max(x1, u);
      y0 = Math.min(y0, v);
      y1 = Math.max(y1, v);
    }
    const area = (x1 - x0) * (y1 - y0);
    if (area < turn.area * 0.999) turn = { deg: (-a * 180) / Math.PI + (x1 - x0 < y1 - y0 ? 90 : 0), area };
  }
  if (!turn.deg) return down;
  const out = down.rotate([0, 0, turn.deg]);
  down.delete();
  return out;
}

/** Scaled to print size, with no more triangles than that size needs. */
function scaled(s: Manifold, k: number): Manifold {
  const big = s.scale(k);
  const out = big.simplify(FINE);
  big.delete();
  return out;
}

/** Moved so its box starts at the origin. */
function toOrigin(s: Manifold): Manifold {
  const b = s.boundingBox();
  return s.translate([-b.min[0], -b.min[1], -b.min[2]]);
}

const sizeOf = (s: Manifold): V3 => {
  const b = s.boundingBox();
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
};

/** Separate bodies, or null when it's a single one (or has a sealed hollow, which has to stay with its shell). */
function bodiesOf(s: Manifold): Manifold[] | null {
  const xs = s.decompose();
  if (xs.length > 1 && xs.every((x) => x.volume() > 0)) return xs;
  del(...xs);
  return null;
}

// ---------------------------------------------------------------------------
// Too big for the bed

/** The space a piece may take up (mm), turned to suit how the piece lies. */
function roomFor(size: V3, room: V3): V3 {
  const r: V3 = [room[0] - 2 * BED_MARGIN, room[1] - 2 * BED_MARGIN, room[2] - 1];
  const cuts = (a: number, b: number) => Math.ceil(size[0] / a - 1e-6) * Math.ceil(size[1] / b - 1e-6);
  return cuts(r[1], r[0]) < cuts(r[0], r[1]) ? [r[1], r[0], r[2]] : r;
}

const sectionsFor = (size: V3, room: V3): V3 => {
  const r = roomFor(size, room);
  return [0, 1, 2].map((i) => Math.max(1, Math.ceil(size[i] / r[i] - 1e-6))) as V3;
};

/** Turns that put bed axis `a` straight up and keep the rest in order, and back again. */
const AXIS_UP: { to: Mat4; back: Mat4; u: 0 | 1 | 2; v: 0 | 1 | 2 }[] = [
  { u: 1, v: 2, to: [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1], back: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1] },
  { u: 2, v: 0, to: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1], back: [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1] },
  { u: 0, v: 1, to: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], back: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
];

/** The two points of a cut face furthest apart (just one on a small face). */
function pegSpots(face: CrossSection, r: number): [number, number][] {
  const pts = face.toPolygons().flat() as [number, number][];
  if (!pts.length) return [];
  const mid = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  const far = (from: number[]) => pts.reduce((b, p) => (Math.hypot(p[0] - from[0], p[1] - from[1]) > Math.hypot(b[0] - from[0], b[1] - from[1]) ? p : b), pts[0]);
  const a = far(mid);
  const b = far(a);
  return Math.hypot(a[0] - b[0], a[1] - b[1]) > 5 * r ? [a, b] : [a];
}

/** Cut a piece that starts at the origin into sections of equal size, with peg holes across each cut. */
function cutUp(m: ManifoldToplevel, solid: Manifold, n: V3): { sections: Manifold[]; pegs: { r: number; length: number }[] } {
  const size = sizeOf(solid);
  const pegs: { r: number; length: number }[] = [];
  const holes: Manifold[] = [];
  for (const a of [0, 1, 2] as const) {
    if (n[a] < 2) continue;
    const { to, back, u, v } = AXIS_UP[a];
    const up = solid.transform(to);
    for (let k = 1; k < n[a]; k++) {
      const at = (size[a] * k) / n[a];
      const face = up.slice(at);
      for (let i = 0; i < n[u]; i++)
        for (let j = 0; j < n[v]; j++) {
          const w = size[u] / n[u];
          const h = size[v] / n[v];
          const cell = m.CrossSection.square([w, h]).translate([i * w, j * h]);
          const mine = face.intersect(cell);
          const spots = mine.decompose();
          for (const s of spots) {
            // The biggest peg that has solid all around it, clear of the other cuts.
            for (const { r, depth } of PEGS) {
              const inset = s.offset(-(r + PEG_WALL), "Miter");
              // (Holes from cuts the other way reach `depth` in from the edges of this cell.)
              const pad: [number, number] = [n[u] > 1 ? depth + 2 * r : 0, n[v] > 1 ? depth + 2 * r : 0];
              const clear = m.CrossSection.square([Math.max(0.01, w - 2 * pad[0]), Math.max(0.01, h - 2 * pad[1])]).translate([i * w + pad[0], j * h + pad[1]]);
              const ok = inset.intersect(clear);
              const picks = pegSpots(ok, r).filter(([x, y]) => {
                const probe = m.Manifold.cylinder(2 * depth + 1, r + PEG_WALL * 0.8, r + PEG_WALL * 0.8, 16).translate([x, y, at - depth - 0.5]);
                const out = probe.subtract(up);
                const inside = out.volume() < 0.01 * probe.volume();
                del(probe, out);
                return inside;
              });
              del(inset, clear, ok);
              if (!picks.length) continue;
              for (const [x, y] of picks) {
                const c = m.Manifold.cylinder(2 * depth, r, r, 40).translate([x, y, at - depth]);
                holes.push(c.transform(back));
                c.delete();
                pegs.push({ r: r - PEG_LOOSE, length: 2 * depth - 0.8 });
              }
              break;
            }
          }
          del(cell, mine, ...spots);
        }
      face.delete();
    }
    up.delete();
  }
  let body = solid;
  if (holes.length) {
    const all = m.Manifold.union(holes);
    body = solid.subtract(all);
    del(all, ...holes);
  }
  // Peel off slabs along each axis in turn.
  let stack = [body];
  for (const a of [0, 1, 2] as const) {
    const next: Manifold[] = [];
    for (const s of stack) {
      let rest = s;
      for (let k = 1; k < n[a]; k++) {
        const normal: V3 = [0, 0, 0];
        normal[a] = 1;
        const [above, below] = rest.splitByPlane(normal, (size[a] * k) / n[a]);
        if (rest !== solid) rest.delete();
        next.push(below);
        rest = above;
      }
      next.push(rest);
    }
    stack = next;
  }
  const sections: Manifold[] = [];
  for (const s of stack) {
    const apart = s.isEmpty() ? [] : bodiesOf(s);
    if (apart) {
      sections.push(...apart);
      if (s !== solid) s.delete();
    } else sections.push(s);
  }
  // Crumbs left by a cut that just grazes an edge aren't worth printing.
  const keep = sections.filter((s) => s.volume() > 0.5);
  for (const s of sections) if (!keep.includes(s) && s !== solid) s.delete();
  return { sections: keep, pegs };
}

// ---------------------------------------------------------------------------
// The whole job

/** A tidy scale at least as small as `r`: whole numbers from 1:4, tenths below. */
export const tidyRatio = (r: number): number => (r <= 1 ? 1 : r >= 4 ? Math.ceil(r - 1e-6) : Math.ceil(r * 10 - 1e-6) / 10);

/** The thinnest a part gets, in inches. */
function thinnest(p: Part): number {
  const d = [...localSize(p)];
  if (p.form && "wall" in p.form && p.form.wall) d.push(p.form.wall);
  if (p.form?.kind === "bent") d.push(p.form.thick);
  return Math.min(...d) * IN;
}

/** Everything needed to print these parts. Null until the shape engine has loaded. */
export function buildPrintJob(project: Project, ids: string[], opts: PrintOptions): PrintJob | null {
  const m = manifoldLib();
  if (!m) return null;
  const want = new Set(ids);
  const parts = project.parts.filter((p) => want.has(p.id));
  const byId = new Map(project.parts.map((p) => [p.id, p]));
  const failed: string[] = [];
  const solids: { part: Part; solid: Manifold }[] = [];
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const part of parts) {
    const solid = realSolid(part, project, byId);
    if (!solid) {
      failed.push(part.name);
      continue;
    }
    solids.push({ part, solid });
    const b = solid.boundingBox();
    for (let i = 0; i < 3; i++) {
      box.min[i] = Math.min(box.min[i], b.min[i]);
      box.max[i] = Math.max(box.max[i], b.max[i]);
    }
  }
  const job: PrintJob = { pieces: [], places: [], plates: 0, ratio: 1, overall: [0, 0, 0], sections: 0, pegs: 0, bodies: 0, thin: [], failed };
  if (!solids.length) return job;

  /** Every piece at 1:ratio in mm, laid down. */
  const shape = (ratio: number): { name: string; solid: Manifold }[] => {
    const k = MM / ratio;
    if (opts.mode === "one") {
      const grownParts = solids.map(({ solid }) => {
        const big = scaled(solid, k);
        const b = big.boundingBox();
        const s = [0, 1, 2].map((i) => 1 + FUSE / Math.max(FUSE, b.max[i] - b.min[i])) as V3;
        const c = [0, 1, 2].map((i) => (b.max[i] + b.min[i]) / 2) as V3;
        const out = big.transform([s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, c[0] * (1 - s[0]), c[1] * (1 - s[1]), c[2] * (1 - s[2]), 1]);
        big.delete();
        return out;
      });
      const all = m.Manifold.union(grownParts);
      del(...grownParts);
      const laid = layDown(all);
      all.delete();
      const apart = bodiesOf(laid);
      const name = solids.length === 1 ? solids[0].part.name : project.name || "Model";
      if (!apart) return [{ name, solid: laid }];
      laid.delete();
      return apart.map((solid, i) => ({ name: `${name}, body ${i + 1}`, solid }));
    }
    const at = new Map(solids.map((s, i) => [s.part.id, i]));
    const cut = solids.map((s) => scaled(s.solid, k));
    const whole = [...cut];
    for (const [a, b] of slots(project, solids.map((s) => s.part))) {
      const i = at.get(a);
      const j = at.get(b);
      if (i === undefined || j === undefined) continue;
      const tool = grown(m, whole[i], whole[j], CLEARANCE, partAxes(solids[i].part));
      const next = cut[j].subtract(tool);
      tool.delete();
      if (cut[j] !== whole[j]) cut[j].delete();
      cut[j] = next;
    }
    const seen = new Map<string, number>();
    const total = new Map<string, number>();
    for (const { part } of solids) total.set(part.name, (total.get(part.name) ?? 0) + 1);
    const out = solids.map(({ part }, i) => {
      const nth = (seen.get(part.name) ?? 0) + 1;
      seen.set(part.name, nth);
      return { name: total.get(part.name)! > 1 ? `${part.name} (${nth})` : part.name, solid: layDown(cut[i]) };
    });
    for (let i = 0; i < cut.length; i++) {
      if (cut[i] !== whole[i]) cut[i].delete();
      whole[i].delete();
    }
    return out;
  };

  /** How much smaller these pieces must be for each to fit in one go. */
  const over = (xs: { solid: Manifold }[]) =>
    Math.max(
      ...xs.map(({ solid }) => {
        const s = sizeOf(solid);
        const long = Math.max(s[0], s[1]);
        const short = Math.min(s[0], s[1]);
        const w = opts.printer[0] - 2 * BED_MARGIN;
        const d = opts.printer[1] - 2 * BED_MARGIN;
        return Math.max(long / Math.max(w, d), short / Math.min(w, d), s[2] / (opts.printer[2] - 1));
      }),
    );

  // To fit, start from a guess at the boxes: building curved parts bigger than they'll be is slow.
  const longest =
    opts.mode === "one" ? Math.max(...[0, 1, 2].map((i) => box.max[i] - box.min[i])) : Math.max(...solids.flatMap(({ part }) => localSize(part))) * IN;
  let ratio = opts.scale === "fit" ? tidyRatio((longest * MM) / (Math.max(...opts.printer) - 2 * BED_MARGIN)) : Math.max(0.01, opts.scale);
  let laid = shape(ratio);
  if (opts.scale === "fit") {
    // Usually one correction at most. After the first, only ever smaller, so it always settles.
    for (let pass = 0; pass < 5; pass++) {
      const next = tidyRatio(ratio * over(laid) * 1.0005);
      if (pass ? next <= ratio : next === ratio) break;
      del(...laid.map((x) => x.solid));
      ratio = next;
      laid = shape(ratio);
    }
  }
  del(...solids.map((s) => s.solid));
  job.ratio = ratio;
  job.overall = [0, 1, 2].map((i) => ((box.max[i] - box.min[i]) * MM) / ratio) as V3;
  job.bodies = opts.mode === "one" ? laid.length : 0;
  job.thin = [...new Set(solids.filter(({ part }) => (thinnest(part) * MM) / ratio < MIN_WALL - 1e-6).map(({ part }) => part.name))];

  const count = laid.reduce((s, x) => s + sectionsFor(sizeOf(x.solid), opts.printer).reduce((a, b) => a * b, 1), 0);
  if (count > MOST_SECTIONS + laid.length) {
    del(...laid.map((x) => x.solid));
    return { ...job, tooMany: count };
  }

  const add = (name: string, solid: Manifold, peg?: boolean) => {
    // Cleaning up slivers from the cuts can very occasionally pinch the skin
    // together along an edge, which slicers complain about: another try at a
    // different fineness comes out clean.
    let best: { part: PrintPart; loose: number } | null = null;
    let outline: [number, number][][] = [];
    for (const fine of [FINE, FINE / 2, 2 * FINE, 0.001, 3 * FINE]) {
      const clean = solid.simplify(fine);
      const o = toOrigin(clean);
      const part = printPart(name, o);
      const loose = looseEdges(part);
      if (!best || loose < best.loose) {
        best = { part, loose };
        const shadow = o.project();
        const simple = shadow.simplify(0.15);
        outline = simple.toPolygons() as [number, number][][];
        del(shadow, simple);
      }
      del(clean, o);
      if (!loose) break;
    }
    job.pieces.push({ ...best!.part, outline, ...(peg ? { peg } : {}) });
  };
  const pegs: { r: number; length: number }[] = [];
  for (const { name, solid } of laid) {
    const n = sectionsFor(sizeOf(solid), opts.printer);
    if (n[0] * n[1] * n[2] === 1) {
      add(name, solid);
      solid.delete();
      continue;
    }
    const start = toOrigin(solid);
    solid.delete();
    const cut = cutUp(m, start, n);
    cut.sections.forEach((s, i) => add(cut.sections.length > 1 ? `${name}, section ${i + 1} of ${cut.sections.length}` : name, s));
    if (cut.sections.length > 1) job.sections += cut.sections.length;
    pegs.push(...cut.pegs);
    del(...cut.sections.filter((s) => s !== start), start);
  }
  pegs.forEach((p, i) => {
    const c = m.Manifold.cylinder(p.length, p.r, p.r, 40);
    add(`Peg ${i + 1}`, c, true);
    c.delete();
  });
  job.pegs = pegs.length;
  Object.assign(job, packPlates(job.pieces.map((p) => [p.size[0], p.size[1]]), [opts.printer[0], opts.printer[1]]));
  return job;
}

