/** Moving and turning groups of parts in the world. */
import { partFrame, normalizePart, type Part } from "./model";
import { qconj, qmul, qnormalize, qrot, type Quat } from "./frame";
import type { Vec3 } from "./geometry";

/** Move parts by a world offset (ticks). Parts at an angle move within their frame. */
export function translateParts(parts: Part[], delta: Vec3): Part[] {
  return parts.map((p) => {
    const d = p.frame ? qrot(qconj(p.frame), delta) : delta;
    return { ...p, pos: [p.pos[0] + Math.round(d[0]), p.pos[1] + Math.round(d[1]), p.pos[2] + Math.round(d[2])] as Vec3 };
  });
}

/** Rotate parts by `q` about a world point. Parts that shared a frame still share one afterwards. */
export function rotateParts(parts: Part[], q: Quat, pivot: Vec3): Part[] {
  const qc = qrot(q, pivot);
  const dWorld: Vec3 = [pivot[0] - qc[0], pivot[1] - qc[1], pivot[2] - qc[2]];
  return parts.map((p) => {
    const f2 = qnormalize(qmul(q, partFrame(p)));
    const d = qrot(qconj(f2), dWorld);
    const pos = [0, 1, 2].map((i) => p.pos[i] + Math.round(d[i])) as Vec3;
    return normalizePart({ ...p, frame: f2, pos });
  });
}

