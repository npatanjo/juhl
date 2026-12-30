/**
 * Profile templates for turned and thrown pieces, to print on paper or on a
 * 3D printer:
 *
 * - Outside rib: a plate whose edge is the piece's outside, standing on the
 *   wheel head (or lathe bed side) at the piece's bottom. Hold it against the
 *   spinning piece to check or shape the profile.
 * - Inside rib (hollow pieces): a band following the inside wall.
 * - Height and rim gauge: stands beside the piece; its arm's underside is
 *   the rim height and its tip is the rim's outside.
 *
 * Shapes are outlines in inches (u = out from the axis, v = up from the
 * bottom), at the size you work to: wet size for clay.
 */
import type { ManifoldToplevel } from "manifold-3d";
import { fairSamples, type TurnedForm } from "./forms";
import { escapeXml, printPart, type PrintPart } from "./printFile";
import { TICKS_PER_INCH } from "./units";

export type Outline = [number, number][];

export interface TemplatePiece {
  name: string;
  /** Closed outline, counter-clockwise, inches. */
  outline: Outline;
  /** Short tick marks on the working edge every inch up (inches, as [u, v] pairs of segment ends). */
  ticks: [number, number, number, number][];
}

export interface ProfileTemplates {
  pieces: TemplatePiece[];
  /** Thickness to print (inches). */
  thickness: number;
}

const IN = 1 / TICKS_PER_INCH;

/** Offset a polyline sideways by d (positive = to the left of travel). */
function offsetLine(pts: Outline, d: number): Outline {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [p[0] - (dy / l) * d, p[1] + (dx / l) * d];
  });
}

function signedArea(o: Outline): number {
  let a = 0;
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

const ccw = (o: Outline): Outline => (signedArea(o) < 0 ? [...o].reverse() : o);

/**
 * The profile at print resolution: a point wherever the smooth curve turns
 * more than a quarter of a degree, and at least every 1/32" (about 0.8 mm),
 * so a printed rib's edge is smooth to the touch, not faceted. Sharp points
 * stay crisp corners.
 */
export function printProfile(f: TurnedForm): [number, number][] {
  return fairSamples(
    f.profile.map((p) => ({ a: p.x, b: p.r, sharp: p.sharp })),
    PRINT_TURN_DEG,
    TICKS_PER_INCH / 32,
    720,
  ).map(([x, r]) => [x, Math.max(0, r)]);
}

/** Most a printed template's edge turns between points (degrees). */
export const PRINT_TURN_DEG = 0.25;

/** Templates for a turned form at the size you work to (pass the wet-size form for clay). */
export function profileTemplates(f: TurnedForm, opts: { margin?: number; thickness?: number } = {}): ProfileTemplates {
  const margin = opts.margin ?? 1.25;
  const s: Outline = printProfile(f).map(([x, r]) => [r * IN, x * IN]);
  const H = Math.max(...s.map((p) => p[1]));
  const R = Math.max(...s.map((p) => p[0]));
  const back = R + margin;
  const pieces: TemplatePiece[] = [];

  // Outside rib: from the bottom up the outside, out to the back edge, down to the base line.
  const outside: Outline = [...s, [s[s.length - 1][0], H + 0.4], [back, H + 0.4], [back, 0]];
  if (s[0][1] > 0 || s[0][0] > 0) outside.push([s[0][0], 0]);
  const ticks: TemplatePiece["ticks"] = [];
  for (let v = 1; v < H; v += 1) {
    const u = edgeAt(s, v);
    if (u !== null) ticks.push([u, v, u + 0.3, v]);
  }
  pieces.push({ name: "Outside rib", outline: ccw(dedupe(outside)), ticks });

  // Inside rib: a band along the inside wall, for hollow pieces.
  if (f.wall) {
    const w = f.wall * IN;
    const base = (f.openBottom ? 0 : (f.base ?? f.wall)) * IN;
    const inner = offsetLine(s, -w).filter((p) => p[1] >= base - 1e-6 && p[0] > 0.05);
    if (inner.length > 2) {
      const band = Math.min(1.25, Math.max(0.6, Math.min(...inner.map((p) => p[0])) * 0.8));
      const insideEdge = offsetLine(inner, -band).map(([u, v]) => [Math.max(0, u), v] as [number, number]);
      const top = inner[inner.length - 1];
      const outline: Outline = [...inner, [top[0], H + 1.2], [Math.max(0, top[0] - band), H + 1.2], ...insideEdge.reverse()];
      pieces.push({ name: "Inside rib", outline: ccw(dedupe(outline)), ticks: [] });
    }
  }

  // Height and rim gauge.
  const rim = s[s.length - 1][0];
  const post = back + 0.2;
  const gauge: Outline = [
    [post, 0],
    [post + 1.4, 0],
    [post + 1.4, 0.4],
    [post + 0.4, 0.4],
    [post + 0.4, H],
    [Math.max(0, rim), H],
    [Math.max(0, rim), H + 0.4],
    [post + 0.4, H + 0.4],
    [post, H + 0.4],
  ];
  pieces.push({ name: "Height and rim gauge", outline: ccw(gauge), ticks: [] });
  return { pieces, thickness: opts.thickness ?? 0.16 };
}

/** Outside radius at height v, the outermost crossing. */
function edgeAt(s: Outline, v: number): number | null {
  let best: number | null = null;
  for (let i = 1; i < s.length; i++) {
    const [u0, v0] = s[i - 1];
    const [u1, v1] = s[i];
    if ((v - v0) * (v - v1) > 0 || v0 === v1) continue;
    const u = u0 + ((u1 - u0) * (v - v0)) / (v1 - v0);
    best = best === null ? u : Math.max(best, u);
  }
  return best;
}

function dedupe(o: Outline): Outline {
  return o.filter((p, i) => {
    const q = o[(i + 1) % o.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4;
  });
}

// ---------------------------------------------------------------------------
// Printing

/**
 * Solids for a 3D printer, in millimetres. Pieces bigger than the bed are cut
 * into strips across their height, numbered from the bottom, each with a
 * short lap so they line up when glued.
 */
export function printParts(m: ManifoldToplevel, t: ProfileTemplates, bed: [number, number] = [180, 180]): PrintPart[] {
  const MM = 25.4;
  const out: PrintPart[] = [];
  const room = Math.min(...bed) - 6;
  for (const piece of t.pieces) {
    const pts = piece.outline.map(([u, v]) => [u * MM, v * MM] as [number, number]);
    const cs = new m.CrossSection([pts], "Positive");
    // Engrave the inch ticks half way through.
    let solid = cs.extrude(t.thickness * MM);
    cs.delete();
    if (piece.ticks.length) {
      const cuts = piece.ticks.map(([u0, v0, u1]) => m.Manifold.cube([(u1 - u0) * MM, 0.8, t.thickness * MM]).translate([u0 * MM, v0 * MM - 0.4, (t.thickness * MM) / 2]));
      const all = m.Manifold.union(cuts);
      const next = solid.subtract(all);
      solid.delete();
      all.delete();
      for (const c of cuts) c.delete();
      solid = next;
    }
    const bb = solid.boundingBox();
    const w = bb.max[0] - bb.min[0];
    const h = bb.max[1] - bb.min[1];
    // Fits as is, or turned on the diagonal? Otherwise split across the height.
    const fits = (a: number, b: number) => (a <= bed[0] - 4 && b <= bed[1] - 4) || (a <= bed[1] - 4 && b <= bed[0] - 4);
    const strips = fits(w, h) ? 1 : Math.ceil(h / room);
    for (let k = 0; k < strips; k++) {
      let part = solid;
      if (strips > 1) {
        const y0 = bb.min[1] + (h * k) / strips;
        const y1 = bb.min[1] + (h * (k + 1)) / strips;
        const box = m.Manifold.cube([w + 2, y1 - y0, t.thickness * MM + 2]).translate([bb.min[0] - 1, y0, -1]);
        part = solid.intersect(box);
        box.delete();
      }
      const pb = part.boundingBox();
      const placed = part.translate([-pb.min[0], -pb.min[1], -pb.min[2]]);
      if (part !== solid) part.delete();
      out.push(printPart(strips > 1 ? `${piece.name} ${k + 1} of ${strips}` : piece.name, placed));
      placed.delete();
    }
    solid.delete();
  }
  return out;
}

/** The templates as a full-size SVG to print on paper (check the 1" square after printing). */
export function templatesSvg(t: ProfileTemplates, title: string): string {
  const pad = 0.5;
  let x = pad;
  const groups: string[] = [];
  let H = 0;
  for (const p of t.pieces) {
    const us = p.outline.map((q) => q[0]);
    const vs = p.outline.map((q) => q[1]);
    const u0 = Math.min(...us);
    const w = Math.max(...us) - u0;
    const h = Math.max(...vs);
    H = Math.max(H, h);
    const pts = p.outline.map(([u, v]) => `${(u - u0 + x).toFixed(3)},${(-v).toFixed(3)}`).join(" ");
    const ticks = p.ticks.map(([a, b, c, d]) => `<line x1="${(a - u0 + x).toFixed(3)}" y1="${(-b).toFixed(3)}" x2="${(c - u0 + x).toFixed(3)}" y2="${(-d).toFixed(3)}"/>`).join("");
    groups.push(`<g><polygon points="${pts}"/>${ticks}<text x="${(x + 0.1).toFixed(3)}" y="0.4">${escapeXml(p.name)}</text></g>`);
    x += w + pad;
  }
  const W = x + 1.5;
  const top = H + 0.8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${top + 1}in" viewBox="0 ${-top} ${W} ${top + 1}">
<style>polygon{fill:none;stroke:#000;stroke-width:0.02}line{stroke:#000;stroke-width:0.015}text{font:0.18px sans-serif}</style>
<text x="${pad}" y="${-top + 0.35}" style="font-size:0.25px">${escapeXml(title)} (full size)</text>
${groups.join("\n")}
<rect x="${W - 1.25}" y="${-top + 0.1}" width="1" height="1" style="fill:none;stroke:#000;stroke-width:0.02"/><text x="${W - 1.25}" y="${-top + 1.35}">1" check square</text>
</svg>`;
}

/** A lamp shade's flat pattern, full size, as SVG (cut from styrene; add fabric 1/2" proud). */
export function shadePatternSvg(p: { inner: number; outer: number; angle: number; width: number; height: number }, title: string): string {
  const inch = (t: number) => t / TICKS_PER_INCH;
  const pad = 0.5;
  let body: string;
  let W: number;
  let H: number;
  if (!p.angle) {
    W = inch(p.width);
    H = inch(p.height);
    body = `<rect x="0" y="0" width="${W}" height="${H}"/><line x1="${W - 0.5}" y1="0" x2="${W - 0.5}" y2="${H}" class="seam"/>`;
  } else {
    const R = inch(p.outer);
    const r = inch(p.inner);
    const a = (p.angle * Math.PI) / 180;
    const pt = (rad: number, t: number): [number, number] => [rad * Math.sin(t - a / 2), -rad * Math.cos(t - a / 2)];
    const large = p.angle > 180 ? 1 : 0;
    const [ox0, oy0] = pt(R, 0);
    const [ox1, oy1] = pt(R, a);
    const [ix0, iy0] = pt(r, 0);
    const [ix1, iy1] = pt(r, a);
    const seamT = a - 0.5 / R;
    const [sx0, sy0] = pt(r, seamT);
    const [sx1, sy1] = pt(R, seamT);
    body = `<path d="M${ox0},${oy0} A${R},${R} 0 ${large} 1 ${ox1},${oy1} L${ix1},${iy1} A${r},${r} 0 ${large} 0 ${ix0},${iy0} Z"/><line x1="${sx0}" y1="${sy0}" x2="${sx1}" y2="${sy1}" class="seam"/>`;
    // Bounding box of the sector.
    const xs: number[] = [];
    const ys: number[] = [];
    for (let k = 0; k <= 64; k++) for (const rad of [r, R]) {
      const [x, y] = pt(rad, (a * k) / 64);
      xs.push(x);
      ys.push(y);
    }
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    W = Math.max(...xs) - x0;
    H = Math.max(...ys) - y0;
    body = `<g transform="translate(${-x0} ${-y0})">${body}</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W + 2 * pad}in" height="${H + 2 * pad + 1.6}in" viewBox="${-pad} ${-pad - 1.6} ${W + 2 * pad} ${H + 2 * pad + 1.6}">
<style>path,rect{fill:none;stroke:#000;stroke-width:0.02}.seam{stroke:#000;stroke-width:0.01;stroke-dasharray:0.1 0.08}text{font:0.18px sans-serif}</style>
<text x="0" y="-1.2" style="font-size:0.25px">${escapeXml(title)}: shade pattern (full size)</text>
<text x="0" y="-0.9">Cut on the solid line. The dashed line is the 1/2" seam overlap.</text>
<rect x="${W - 1}" y="-1.5" width="1" height="1"/><text x="${W - 1}" y="-0.3">1" check</text>
${body}
</svg>`;
}

/** A bent lamination's curve, full size, as SVG: trace it onto the form ribs. */
export function curveSvg(pts: [number, number][], thick: number, title: string): string {
  const s = pts.map(([x, y]) => [x / TICKS_PER_INCH, y / TICKS_PER_INCH] as [number, number]);
  const t = thick / TICKS_PER_INCH;
  const xs = s.map((p) => p[0]);
  const ys = s.map((p) => p[1]);
  const x0 = Math.min(...xs) - 0.5;
  const y1 = Math.max(...ys) + t + 0.5;
  const W = Math.max(...xs) - x0 + 0.5;
  const H = y1 - (Math.min(...ys) - t - 2);
  const d = (o: number) => offsetLine(s, o).map(([x, y], i) => `${i ? "L" : "M"}${(x - x0).toFixed(3)},${(y1 - y).toFixed(3)}`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H + 1}in" viewBox="0 -1 ${W} ${H + 1}">
<style>path{fill:none;stroke:#000;stroke-width:0.02}.c{stroke-dasharray:0.15 0.1;stroke-width:0.01}text{font:0.18px sans-serif}rect{fill:none;stroke:#000;stroke-width:0.02}</style>
<text x="0.2" y="-0.6" style="font-size:0.25px">${escapeXml(title)}: bending form curve (full size)</text>
<text x="0.2" y="-0.3">Solid lines: the two faces of the lamination. Cut the form's top to the lower line.</text>
<rect x="${W - 1.2}" y="-0.95" width="1" height="1"/>
<path d="${d(t / 2)}"/><path d="${d(-t / 2)}"/><path class="c" d="${d(0)}"/>
</svg>`;
}
