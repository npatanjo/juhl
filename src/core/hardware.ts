/**
 * Fasteners Furniture knows about: wood screws, pocket screws, dowel pins
 * and hinges.
 */
import { inches, type Ticks } from "./units";

export interface Screw {
  id: string;
  name: string;
  kind: "wood" | "pocket" | "dowel" | "hinge";
  gauge: number; // #8, #10 (0 for dowels)
  /** Dowels: pin diameter (also the drill bit size). Cup hinges: the cup's bore. */
  diameter?: Ticks;
  length: Ticks;
  /** Pilot bit for softwood and for hardwood (twist bits). */
  pilotSoft: Ticks;
  pilotHard: Ticks;
  /** Typical box size at the store, for the shopping list. */
  boxOf: number;
}

const wood = (gauge: number, len: number, soft: number, hard: number, boxOf = 100): Screw => ({
  id: `wood-${gauge}-${len}`,
  name: `#${gauge} x ${fmt(len)} wood screw`,
  kind: "wood",
  gauge,
  length: inches(len),
  pilotSoft: inches(soft),
  pilotHard: inches(hard),
  boxOf,
});

const pocket = (len: number): Screw => ({
  id: `pocket-8-${len}`,
  name: `#8 x ${fmt(len)} pocket screw (coarse)`,
  kind: "pocket",
  gauge: 8,
  length: inches(len),
  pilotSoft: 0,
  pilotHard: 0,
  boxOf: 100,
});

function fmt(n: number): string {
  const whole = Math.floor(n);
  const frac = Math.round((n - whole) * 8);
  if (!frac) return `${whole}"`;
  const g = frac % 4 === 0 ? 4 : frac % 2 === 0 ? 2 : 1;
  return `${whole}-${frac / g}/${8 / g}"`;
}

const dowel = (dia: number, label: string, len: number): Screw => ({
  id: `dowel-${dia * 64}-${len}`,
  name: `${label}" x ${fmt(len)} dowel pin`,
  kind: "dowel",
  gauge: 0,
  diameter: inches(dia),
  length: inches(len),
  pilotSoft: inches(dia),
  pilotHard: inches(dia),
  boxOf: 50,
});

/**
 * Hinges: `cup` ones sit in a 35 mm hole bored in the door (overlay doors and
 * drop fronts), `butt` ones in shallow mortises cut in both parts. They come
 * with their own screws.
 */
const hinge = (id: string, name: string, cup: boolean, len: number, boxOf: number): Screw => ({
  id: `hinge-${id}`,
  name,
  kind: "hinge",
  gauge: 6,
  ...(cup ? { diameter: inches(1.375) } : {}),
  length: inches(len),
  pilotSoft: inches(5 / 64),
  pilotHard: inches(3 / 32),
  boxOf,
});

export const SCREWS: Screw[] = [
  wood(8, 0.75, 3 / 32, 1 / 8),
  wood(8, 1, 3 / 32, 1 / 8),
  wood(8, 1.25, 3 / 32, 1 / 8),
  wood(8, 1.625, 3 / 32, 1 / 8),
  wood(8, 2, 3 / 32, 1 / 8),
  wood(8, 2.5, 3 / 32, 1 / 8, 50),
  wood(9, 3, 7 / 64, 9 / 64, 50),
  wood(10, 3.5, 1 / 8, 5 / 32, 50),
  pocket(1.25),
  pocket(2.5),
  dowel(1 / 4, "1/4", 1.5),
  dowel(5 / 16, "5/16", 1.5),
  dowel(3 / 8, "3/8", 2),
  dowel(1 / 2, "1/2", 2),
  hinge("cup-overlay", "35 mm full-overlay cup hinge, soft close", true, 1 / 2, 2),
  hinge("cup-flap", "35 mm drop-front (flap) hinge", true, 1 / 2, 2),
  hinge("butt-2", '2" brass butt hinge', false, 2, 2),
];

export const isCupHinge = (s: Screw) => s.kind === "hinge" && !!s.diameter;

const BY_ID = new Map(SCREWS.map((s) => [s.id, s]));

export function getScrew(id: string): Screw {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`Unknown screw: ${id}`);
  return s;
}

export function findScrew(id: string): Screw | undefined {
  return BY_ID.get(id);
}
