/**
 * Running a router along a joint: the edges that carry on from one board's
 * edge onto the boards it meets, like the outside edge of a mitered frame
 * turning the corner. Rounding one edge of the chain rounds them all.
 *
 * Two long edges continue each other when they meet end to end (within
 * 1/32") and share a flat face (same plane, facing the same way), so the bit
 * can ride on that face across the seam.
 */
import { EDGE_BY_ID, EDGES, faceFrame, faceNormal, type EdgeId, type Feature } from "./features";
import type { Vec3 } from "./geometry";
import { isMade, localSize, localToWorld, type Part } from "./model";

const TOL = 2; // ticks (1/32")

export interface EdgeRef {
  partId: string;
  edge: EdgeId;
}

/** A long edge's ends in the part's own coordinates, trimmed by angled end cuts (ticks). */
export function edgeSpan(p: Part, edge: EdgeId, features: Feature[] = p.features ?? []): [Vec3, Vec3] {
  const d = localSize(p);
  const e = EDGE_BY_ID.get(edge)!;
  const fa = faceFrame(e.a, d);
  const fb = faceFrame(e.b, d);
  const a: Vec3 = [0, 0, 0];
  a[fa.n] = fa.plane;
  a[fb.n] = fb.plane;
  const b: Vec3 = [...a];
  b[e.along] = d[e.along];
  if (e.along !== 0) return [a, b];
  const [L, T, W] = d;
  let x0 = 0;
  let x1 = L;
  for (const f of features) {
    if (f.type !== "end-cut") continue;
    const tm = Math.tan((f.miter * Math.PI) / 180);
    const tb = Math.tan((f.bevel * Math.PI) / 180);
    if (!tm && !tb) continue;
    const y0 = f.bevel >= 0 ? 0 : T;
    const z0 = f.miter >= 0 ? 0 : W;
    // Where the cut plane crosses this edge's line.
    const back = tb * (a[1] - y0) + tm * (a[2] - z0);
    if (f.end === "end2") x1 = Math.min(x1, L - back);
    else x0 = Math.max(x0, back);
  }
  a[0] = x0;
  b[0] = x1;
  return [a, b];
}

interface WorldEdge {
  ref: EdgeRef;
  ends: [Vec3, Vec3];
  /** The two faces it's between: outward normal and plane offset (world). */
  faces: { n: Vec3; d: number }[];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist = (a: Vec3, b: Vec3) => Math.hypot(...sub(a, b));

function worldEdges(p: Part): WorldEdge[] {
  const o = localToWorld(p, [0, 0, 0]);
  const dir = (local: Vec3): Vec3 => sub(localToWorld(p, local), o);
  const d = localSize(p);
  return EDGES.filter((e) => e.group === "long").map((e) => {
    const [a, b] = edgeSpan(p, e.id);
    const ends: [Vec3, Vec3] = [localToWorld(p, a), localToWorld(p, b)];
    const faces = [e.a, e.b].map((f) => {
      const n = dir(faceNormal(f));
      const l = Math.hypot(...n);
      const nn = n.map((x) => x / l) as Vec3;
      const ff = faceFrame(f, d);
      const at: Vec3 = [0, 0, 0];
      at[ff.n] = ff.plane;
      return { n: nn, d: dot(nn, localToWorld(p, at)) };
    });
    return { ref: { partId: p.id, edge: e.id }, ends, faces };
  });
}

function continues(x: WorldEdge, y: WorldEdge): boolean {
  const meet = x.ends.some((a) => y.ends.some((b) => dist(a, b) <= TOL));
  if (!meet) return false;
  return x.faces.some((f) => y.faces.some((g) => dot(f.n, g.n) > 0.9999 && Math.abs(f.d - g.d) <= TOL));
}

/** The edge and every edge that carries on from it across touching boards, start first. */
export function edgeChain(parts: Part[], start: EdgeRef): EdgeRef[] {
  const boards = parts.filter((p) => !isMade(p) && !p.hidden);
  const all = new Map(boards.map((p) => [p.id, worldEdges(p)]));
  const find = (r: EdgeRef) => all.get(r.partId)?.find((w) => w.ref.edge === r.edge);
  const first = find(start);
  if (!first) return [start];
  const out: WorldEdge[] = [first];
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    for (const [id, edges] of all) {
      if (id === cur.ref.partId) continue;
      for (const w of edges) {
        if (out.some((o) => o.ref.partId === w.ref.partId && o.ref.edge === w.ref.edge)) continue;
        if (out.some((o) => o.ref.partId === w.ref.partId)) continue; // one edge per board
        if (continues(cur, w)) out.push(w);
      }
    }
  }
  return out.map((w) => w.ref);
}
