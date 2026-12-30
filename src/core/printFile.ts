/**
 * Files for a 3D printer: pieces laid out on the printer's plates and written
 * as STL or 3MF. Everything is in millimetres with z up from the bed.
 */
import type { Manifold } from "manifold-3d";

export interface PrintPart {
  name: string;
  /** Corners in millimetres (x, y, z), with the piece resting on the bed at z = 0 and its box starting at x = y = 0. */
  verts: Float32Array;
  /** Three corner numbers per triangle. */
  tris: Uint32Array;
  /** Size on the bed and height, mm. */
  size: [number, number, number];
}

/** Take out pairs of triangles folded flat against each other (what's left of a sliver once its corners join). */
function dropFolds(tris: number[]): void {
  const seen = new Map<string, number[]>();
  const drop = new Set<number>();
  for (let t = 0; t < tris.length; t += 3) {
    const key = [tris[t], tris[t + 1], tris[t + 2]].sort((x, y) => x - y).join();
    const twin = seen.get(key)?.pop();
    if (twin === undefined) {
      const list = seen.get(key);
      if (list) list.push(t);
      else seen.set(key, [t]);
    } else {
      drop.add(twin);
      drop.add(t);
    }
  }
  if (!drop.size) return;
  const keep = tris.filter((_, i) => !drop.has(i - (i % 3)));
  tris.length = 0;
  for (const x of keep) tris.push(x);
}

/** Edges that don't have exactly two triangles: slicers call these non-manifold and offer to repair them. */
export function looseEdges(p: Pick<PrintPart, "tris">): number {
  const uses = new Map<number, number>();
  for (let t = 0; t < p.tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = p.tris[t + k];
      const b = p.tris[t + ((k + 1) % 3)];
      const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  let n = 0;
  for (const u of uses.values()) if (u !== 2) n++;
  return n;
}

/** Read a solid (already resting on the bed at the origin) into a print part. Doesn't delete it. */
export function printPart(name: string, solid: Manifold): PrintPart {
  const mesh = solid.getMesh();
  const np = mesh.numProp;
  // To the nearest micron, joining corners that land together: the files round
  // off anyway, and this way no triangle collapses in them and leaves a gap.
  const at = new Map<string, number>();
  const xyz: number[] = [];
  const id = Array.from({ length: mesh.vertProperties.length / np }, (_, i) => {
    const v = [0, 1, 2].map((k) => Math.round(mesh.vertProperties[i * np + k] * 1000) / 1000 || 0);
    const key = v.join();
    let n = at.get(key);
    if (n === undefined) {
      n = at.size;
      at.set(key, n);
      xyz.push(...v);
    }
    return n;
  });
  const tris: number[] = [];
  for (let t = 0; t < mesh.triVerts.length; t += 3) {
    const [a, b, c] = [id[mesh.triVerts[t]], id[mesh.triVerts[t + 1]], id[mesh.triVerts[t + 2]]];
    if (a !== b && b !== c && c !== a) tris.push(a, b, c);
  }
  dropFolds(tris);
  const bb = solid.boundingBox();
  return { name, verts: new Float32Array(xyz), tris: new Uint32Array(tris), size: [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]] };
}

// ---------------------------------------------------------------------------
// Laying pieces out on plates

/** Printer bed in mm: width and depth. */
export type Bed = [number, number];

export interface Placement {
  /** Which plate, from 0. */
  plate: number;
  /** Where the piece's box starts on that plate (mm). */
  x: number;
  y: number;
  /** Turned a quarter turn on the bed. */
  turned: boolean;
}

/** Space between pieces on a plate (mm). */
const GAP = 5;
/** Kept clear around the bed's edge, each side (mm). */
export const BED_MARGIN = 3;

/**
 * Rows of pieces on as few plates as a simple layout manages, biggest first.
 * A piece too big for the bed gets a plate to itself.
 */
export function packPlates(sizes: [number, number][], bed: Bed): { places: Placement[]; plates: number } {
  const W = bed[0] - 2 * BED_MARGIN + 1e-3;
  const D = bed[1] - 2 * BED_MARGIN + 1e-3;
  const items = sizes.map(([w, d], i) => {
    // Long side across, unless it only fits the other way.
    const turn = w < d ? d <= W && w <= D : !(w <= W && d <= D) && d <= W && w <= D;
    return { i, turned: turn, w: turn ? d : w, d: turn ? w : d };
  });
  items.sort((a, b) => b.d - a.d || b.w - a.w || a.i - b.i);
  type Row = { y: number; d: number; x: number };
  const plates: { rows: Row[]; end: number }[] = [];
  const places: Placement[] = new Array(sizes.length);
  for (const it of items) {
    let done = false;
    for (let p = 0; p < plates.length && !done; p++) {
      const pl = plates[p];
      let row = pl.rows.find((r) => it.d <= r.d && r.x + it.w <= W);
      if (!row && pl.end + it.d <= D && it.w <= W) {
        row = { y: pl.end, d: it.d, x: 0 };
        pl.rows.push(row);
        pl.end += it.d + GAP;
      }
      if (!row) continue;
      places[it.i] = { plate: p, x: row.x + BED_MARGIN, y: row.y + BED_MARGIN, turned: it.turned };
      row.x += it.w + GAP;
      done = true;
    }
    if (done) continue;
    plates.push({ rows: [{ y: 0, d: it.d, x: it.w + GAP }], end: it.d + GAP });
    places[it.i] = { plate: plates.length - 1, x: BED_MARGIN, y: BED_MARGIN, turned: it.turned };
  }
  return { places, plates: plates.length };
}

/** Where a placed piece goes in the file: plates sit in a grid, a fifth of a bed apart. */
function filePlace(parts: PrintPart[], bed: Bed): { turned: boolean; x: number; y: number }[] {
  const { places, plates } = packPlates(parts.map((p) => [p.size[0], p.size[1]]), bed);
  const cols = Math.ceil(Math.sqrt(plates));
  return places.map((p, i) => ({
    turned: p.turned,
    // A quarter turn swings the piece to the left of its origin, so it's moved back by its depth.
    x: (p.plate % cols) * bed[0] * 1.2 + p.x + (p.turned ? parts[i].size[1] : 0),
    y: -Math.floor(p.plate / cols) * bed[1] * 1.2 + p.y,
  }));
}

// ---------------------------------------------------------------------------
// STL

/** Binary STL holding every piece, laid out so none overlap. */
export function toStl(parts: PrintPart[], bed: Bed): Uint8Array {
  const total = parts.reduce((s, p) => s + p.tris.length / 3, 0);
  const buf = new ArrayBuffer(84 + total * 50);
  const view = new DataView(buf);
  const header = "Furniture 3D print, millimetres";
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, total, true);
  const at = filePlace(parts, bed);
  let o = 84;
  parts.forEach((p, i) => {
    const { turned, x, y } = at[i];
    const v = new Float32Array(p.verts.length);
    for (let k = 0; k < v.length; k += 3) {
      v[k] = (turned ? -p.verts[k + 1] : p.verts[k]) + x;
      v[k + 1] = (turned ? p.verts[k] : p.verts[k + 1]) + y;
      v[k + 2] = p.verts[k + 2];
    }
    for (let t = 0; t < p.tris.length; t += 3) {
      const a = p.tris[t] * 3, b = p.tris[t + 1] * 3, c = p.tris[t + 2] * 3;
      const ax = v[b] - v[a], ay = v[b + 1] - v[a + 1], az = v[b + 2] - v[a + 2];
      const bx = v[c] - v[a], by = v[c + 1] - v[a + 1], bz = v[c + 2] - v[a + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      for (const n of [nx / l, ny / l, nz / l]) { view.setFloat32(o, n, true); o += 4; }
      for (const s of [a, b, c]) for (let k = 0; k < 3; k++) { view.setFloat32(o, v[s + k], true); o += 4; }
      o += 2;
    }
  });
  return new Uint8Array(buf);
}

// ---------------------------------------------------------------------------
// 3MF

/** A 3MF file: one named object per piece, so the slicer can arrange or print them separately. */
export function to3mf(parts: PrintPart[], bed: Bed): Uint8Array {
  const at = filePlace(parts, bed);
  const n = (x: number) => String(+x.toFixed(5));
  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">Furniture</metadata><resources>`,
  ];
  parts.forEach((p, i) => {
    out.push(`<object id="${i + 1}" name="${escapeXml(p.name)}" type="model"><mesh><vertices>`);
    for (let k = 0; k < p.verts.length; k += 3) out.push(`<vertex x="${n(p.verts[k])}" y="${n(p.verts[k + 1])}" z="${n(p.verts[k + 2])}"/>`);
    out.push("</vertices><triangles>");
    for (let t = 0; t < p.tris.length; t += 3) out.push(`<triangle v1="${p.tris[t]}" v2="${p.tris[t + 1]}" v3="${p.tris[t + 2]}"/>`);
    out.push("</triangles></mesh></object>");
  });
  out.push("</resources><build>");
  at.forEach((a, i) => out.push(`<item objectid="${i + 1}" transform="${a.turned ? "0 1 0 -1 0 0" : "1 0 0 0 1 0"} 0 0 1 ${n(a.x)} ${n(a.y)} 0"/>`));
  out.push("</build></model>");
  const types = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return zipStore([
    ["[Content_Types].xml", types],
    ["_rels/.rels", rels],
    ["3D/3dmodel.model", out.join("")],
  ]);
}

export const escapeXml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip archive with stored (uncompressed) entries: all a 3MF needs. */
export function zipStore(files: [string, string][]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = enc.encode(text);
    const nameB = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameB.length, true);
    chunks.push(new Uint8Array(local.buffer), nameB, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameB.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameB);
    offset += 30 + nameB.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

