/**
 * Snapping looks up nearby faces and edges through a grid instead of checking
 * every pair. This checks the grid finds exactly what checking every pair
 * finds, on real template parts (curved ones included), for drags in several
 * directions, near and far.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Vec3 } from "../src/core/geometry";
import { partFeatures } from "../src/core/joints";
import { emptyProject, type Part } from "../src/core/model";
import { initShapes } from "../src/core/shape";
import { onFace, partShape, snapCandidates, type SnapCandidate, type SnapShape } from "../src/core/snapping";
import { mergeTemplate, templateDefaults, TEMPLATES } from "../src/core/templates";

beforeAll(async () => {
  await initShapes();
});

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Every pair, the slow way (how snapping worked before the grid). */
function bruteCandidates(moving: SnapShape[], targets: SnapShape[], dir: Vec3, base: Vec3, raw: number, reach: number): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const near = (s: number) => Number.isFinite(s) && Math.abs(s - raw) <= reach;
  const sweepMin: Vec3 = [Infinity, Infinity, Infinity];
  const sweepMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of moving)
    for (const s of [raw - reach, raw + reach])
      for (let j = 0; j < 3; j++) {
        sweepMin[j] = Math.min(sweepMin[j], m.min[j] + base[j] + dir[j] * s);
        sweepMax[j] = Math.max(sweepMax[j], m.max[j] + base[j] + dir[j] * s);
      }
  targets.forEach((t, ti) => {
    for (const m of moving)
      for (const g of m.faces) {
        if (g.area < 0.1) continue;
        const gd = dot(g.n, dir);
        if (Math.abs(gd) < 0.02) continue;
        const gPlane = g.d + dot(g.n, base);
        for (const f of t.faces) {
          if (f.area < 0.1) continue;
          const c = dot(g.n, f.n);
          if (Math.abs(c) < 1 - 1e-6) continue;
          const s = c > 0 ? (f.d - gPlane) / gd : (-f.d - gPlane) / gd;
          if (near(s)) out.push({ s, kind: c > 0 ? "flush" : "inline", target: ti });
        }
      }
    if (![0, 1, 2].every((j) => t.max[j] >= sweepMin[j] - 1e-3 && t.min[j] <= sweepMax[j] + 1e-3)) return;
    for (const m of moving) {
      for (const f of t.faces) {
        const fd = dot(f.n, dir);
        if (Math.abs(fd) < 0.02) continue;
        for (const v0 of m.verts) {
          const v = add(v0, base);
          const s = (f.d - dot(f.n, v)) / fd;
          if (near(s) && onFace(f, add(v, scale(dir, s)))) out.push({ s, kind: "corner", target: ti });
        }
      }
      for (const g of m.faces) {
        const gd = dot(g.n, dir);
        if (Math.abs(gd) < 0.02) continue;
        const gPlane = g.d + dot(g.n, base);
        for (const w of t.verts) {
          const s = (dot(g.n, w) - gPlane) / gd;
          if (near(s) && onFace(g, sub(sub(w, base), scale(dir, s)))) out.push({ s, kind: "corner", target: ti });
        }
      }
      for (const [p0r, p1r] of m.edges) {
        const p0 = add(p0r, base);
        const ea = sub(p1r, p0r);
        for (const [q0, q1] of t.edges) {
          const eb = sub(q0, q1);
          const det = dot(dir, cross(ea, eb));
          if (Math.abs(det) < 1e-6 * Math.hypot(...ea) * Math.hypot(...eb)) continue;
          const rhs = sub(q0, p0);
          const s = dot(rhs, cross(ea, eb)) / det;
          if (!near(s)) continue;
          const a = dot(dir, cross(rhs, eb)) / det;
          const b = dot(dir, cross(ea, rhs)) / det;
          if (a < -1e-6 || a > 1 + 1e-6 || b < -1e-6 || b > 1 + 1e-6) continue;
          out.push({ s, kind: "edge", target: ti });
        }
      }
    }
  });
  return out;
}

/** The distinct snaps found: where, what kind, against which part. */
const summary = (c: SnapCandidate[]) => [...new Set(c.map((x) => `${x.target}|${x.kind}|${x.s.toFixed(5)}`))].sort();

function shapesOf(id: string): { parts: Part[]; shape: (p: Part) => SnapShape } {
  const t = TEMPLATES.find((x) => x.id === id)!;
  const { project } = mergeTemplate(emptyProject(), t.build(templateDefaults(t)), [0, 0, 0]);
  const byId = new Map(project.parts.map((p) => [p.id, p]));
  const shape = (p: Part) => partShape(p, partFeatures(p, project.joints.filter((j) => j.a === p.id || j.b === p.id), byId));
  return { parts: project.parts, shape };
}

const DIRS: Vec3[] = [
  [0, -1, 0],
  [0.6, 0.8, 0],
];

describe("grid lookups find the same snaps as checking every pair", () => {
  for (const id of ["shell-lounge", "lamp-turned", "sling-tube", "table"]) {
    it(id, () => {
      const { parts, shape } = shapesOf(id);
      // A few parts each, to keep it quick; dense curved ones are among them.
      for (const mp of parts.filter((p, i) => i % 4 === 1 && shape(p).verts.length < 6000).slice(0, 2)) {
        const moving = [shape(mp)];
        const targets = parts.filter((p) => p !== mp).map(shape);
        for (const dir of DIRS)
          for (const raw of [0, -1.1]) {
            const base: Vec3 = dir[1] ? [0.25, 0, 0] : [0, 0, 0];
            const fast = summary(snapCandidates(moving, targets, dir, base, raw, 0.6));
            const slow = summary(bruteCandidates(moving, targets, dir, base, raw, 0.6));
            expect(fast, `${mp.name} along ${dir} at ${raw}`).toEqual(slow);
          }
      }
    }, 120000);
  }
});
