/** Bent tube in the plan: what to cut, and a bend schedule. */
import { tubeRun, type TubeForm } from "../forms";
import type { Material } from "../materials";
import type { OpStatus } from "../steps";
import type { Tool } from "../tools";
import { inches } from "../units";
import { fl, has, sendIfNot, step } from "./shop";
import type { MadeGroup, MadeKindDef, TubeNumbers } from "./types";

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


export const tube: MadeKindDef = {
  kind: "tube",
  title: "Bent tube",
  material: "metal",
  plan: (g, c) => tubeGroup(g, c.form as TubeForm, c.material!, c.tools),
  shop(g, add) {
    const t = g.tube!;
    add(`tube:${g.material?.id}:${t.od}:${t.wall}`, `${g.materialName.replace(/,.*$/, "")} tube, ${fl(t.od)} OD × ${fl(t.wall)} wall`, (t.cutLength / 64 / 12) * g.qty, "ft", "Usually sold in 6' and 20' lengths");
  },
};
