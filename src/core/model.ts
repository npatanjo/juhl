/**
 * The design: parts cut from stock, and joints that fasten pairs of parts.
 */
import { findStock, getStock, maxLength, type Stock } from "./catalog";
import { findScrew } from "./hardware";
import { findSpecies, defaultSpecies } from "./species";
import { IDENTITY, isOrientation, rotatedSize, type Box, type Mat3, type Vec3 } from "./geometry";
import { DEFAULT_SNAP, inches, type Ticks } from "./units";

export interface Part {
  id: string;
  name: string;
  stockId: string;
  speciesId: string;
  /** Finished length (along the grain). */
  length: Ticks;
  /** Finished width. Boards default to the stock width; narrower means a rip. */
  width: Ticks;
  /** World position of the part's bounding-box corner with the smallest x, y, z. */
  pos: Vec3;
  /** Orientation (90° steps). */
  rot: Mat3;
}

export type JointType = "screw" | "pocket-screw";

export interface Joint {
  id: string;
  type: JointType;
  /** The part the screws go through. */
  a: string;
  /** The part the screws bite into. */
  b: string;
  screwId: string;
  count: number;
  /** "Cut into parts" switch from the plan. Phase one joints never modify parts. */
  modifiesParts: false;
}

export interface ProjectSettings {
  snap: Ticks;
  /** Saw blade kerf used when fitting parts onto boards and sheets. */
  kerf: Ticks;
}

export interface Project {
  name: string;
  parts: Part[];
  joints: Joint[];
  settings: ProjectSettings;
}

export const DEFAULT_SETTINGS: ProjectSettings = { snap: DEFAULT_SNAP, kerf: inches(1 / 8) };

export function emptyProject(name = "Untitled"): Project {
  return { name, parts: [], joints: [], settings: { ...DEFAULT_SETTINGS } };
}

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Local size of a part: [length, thickness, width]. */
export function localSize(p: Part, stock: Stock = getStock(p.stockId)): Vec3 {
  return [p.length, stock.thickness, p.width];
}

export function partSize(p: Part): Vec3 {
  return rotatedSize(p.rot, localSize(p));
}

export function partBox(p: Part): Box {
  const s = partSize(p);
  return { min: [...p.pos], max: [p.pos[0] + s[0], p.pos[1] + s[1], p.pos[2] + s[2]] };
}

export function makePart(stockId: string, opts: Partial<Part> = {}): Part {
  const stock = getStock(stockId);
  const defaultLength = stock.kind === "sheet" ? inches(24) : Math.min(inches(24), maxLength(stock));
  return {
    id: newId("part"),
    name: opts.name ?? stock.name,
    stockId,
    speciesId: opts.speciesId ?? defaultSpecies(stock.speciesGroup),
    length: opts.length ?? defaultLength,
    width: opts.width ?? (stock.kind === "sheet" ? inches(12) : stock.width),
    pos: opts.pos ?? [0, 0, 0],
    rot: opts.rot ?? IDENTITY,
  };
}

/** Upper limits for a part's length and width given its stock. */
export function sizeLimits(stock: Stock): { length: Ticks; width: Ticks } {
  return { length: maxLength(stock), width: stock.width };
}

/** Problems with a single part, for the properties panel and plan warnings. */
export function partIssues(p: Part): string[] {
  const issues: string[] = [];
  const stock = findStock(p.stockId);
  if (!stock) return [`Unknown stock "${p.stockId}"`];
  const lim = sizeLimits(stock);
  if (p.length > lim.length)
    issues.push(`Longer than the longest ${stock.name} sold. Split it into two parts or use other stock.`);
  if (p.width > lim.width) issues.push(`Wider than a ${stock.name}.`);
  if (p.length <= 0 || p.width <= 0) issues.push("Length and width must be greater than zero.");
  const sp = findSpecies(p.speciesId);
  if (!sp) issues.push(`Unknown species "${p.speciesId}"`);
  else if (!sp.groups.includes(stock.speciesGroup)) issues.push(`${stock.name} isn't usually sold in ${sp.name}.`);
  return issues;
}

// ---------------------------------------------------------------------------
// .furn files

export const FILE_FORMAT = "furnature";
export const FILE_VERSION = 1;

export function serializeProject(p: Project): string {
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, project: p }, null, 2);
}

/** Parse and check a .furn file. Throws an Error with a readable message. */
export function parseProject(text: string): Project {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file isn't a Furnature project (not valid JSON).");
  }
  if (data?.format !== FILE_FORMAT) throw new Error("This file isn't a Furnature project.");
  if (typeof data.version !== "number" || data.version > FILE_VERSION)
    throw new Error("This project was saved by a newer version of Furnature.");
  const p = data.project;
  if (!p || !Array.isArray(p.parts) || !Array.isArray(p.joints)) throw new Error("The project file is damaged.");
  const isInt = (n: unknown) => Number.isInteger(n);
  const isVec = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(isInt);
  for (const part of p.parts) {
    if (
      typeof part?.id !== "string" ||
      !findStock(part.stockId) ||
      !isInt(part.length) ||
      !isInt(part.width) ||
      !isVec(part.pos) ||
      !isOrientation(part.rot)
    )
      throw new Error(`The project file has a damaged part${part?.name ? ` ("${part.name}")` : ""}.`);
    if (!findSpecies(part.speciesId)) part.speciesId = defaultSpecies(getStock(part.stockId).speciesGroup);
    if (typeof part.name !== "string") part.name = getStock(part.stockId).name;
  }
  const ids = new Set(p.parts.map((x: Part) => x.id));
  p.joints = p.joints.filter(
    (j: Joint) => ids.has(j.a) && ids.has(j.b) && findScrew(j.screwId) && isInt(j.count) && j.count > 0,
  );
  for (const j of p.joints) j.modifiesParts = false;
  return {
    name: typeof p.name === "string" ? p.name : "Untitled",
    parts: p.parts,
    joints: p.joints,
    settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) },
  };
}
