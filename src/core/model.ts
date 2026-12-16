/**
 * The design: parts cut from stock, and joints that fasten pairs of parts.
 */
import { findStock, getStock, MADE_STOCK, maxLength, type Stock } from "./catalog";
import { findScrew } from "./hardware";
import { findSpecies, defaultSpecies } from "./species";
import { featureIssues, featuresKey, type Dims, type Feature } from "./features";
import { cleanForm, fitForm, formDims, formIssues, formKey, isStraightProfile, type Form, type MadeOf } from "./forms";
import { findMaterial } from "./materials";
import { isIdentity, qconj, qnormalize, qrot, quarterTurnOf, type Quat } from "./frame";
import { apply, IDENTITY, isOrientation, mul, rotatedSize, type Box, type Mat3, type Vec3 } from "./geometry";
import type { Param, PartField } from "./params";
import { DEFAULT_SNAP, inches, type Ticks } from "./units";

/** What every part has. A part is a board or sheet part (`BoardPart`) or a made part (`MadePart`). */
interface PartBase {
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
  /**
   * Any other angle: a rotation about the world origin applied on top (see
   * frame.ts). Missing means square to the world. `pos` and `rot` are measured
   * inside this frame.
   */
  frame?: Quat;
  /** Cuts and shaping, in the part's own coordinates (see features.ts). */
  features?: Feature[];
  /** Finish shown in the 3D view and listed in the plan (see finishes.ts). */
  finishId?: string;
  /** Hidden in the 3D view (still in the plan). */
  hidden?: boolean;
  /** The assembly this part belongs to (see Project.assemblies). */
  group?: string;
  /** Formulas that drive this part's size or position (see params.ts). */
  exprs?: Partial<Record<PartField, string>>;
}

/** A part cut from a board or sheet: its thickness and limits come from its stock. */
export interface BoardPart extends PartBase {
  form?: undefined;
  materialId?: undefined;
}

/**
 * A made part: turned, thrown, bent, upholstered or bought (see forms/). Its
 * shape (`form`) sets its thickness; `stockId` is always MADE_STOCK and its
 * stock entry means nothing. Use `isMade`, `localSize` and `partLimits`
 * rather than reading its stock.
 */
export interface MadePart extends PartBase {
  form: Form;
  /** What it's made of when it isn't wood (see materials.ts). Wood uses speciesId. */
  materialId?: string;
}

export type Part = BoardPart | MadePart;

export const isMade = (p: Part): p is MadePart => p.form !== undefined;

export type { MadeOf };

export function madeOf(p: Pick<Part, "materialId">): MadeOf {
  return findMaterial(p.materialId)?.kind ?? "wood";
}

/** A named group of parts that moves and copies as one: a carcass, a drawer, a door. */
export interface Assembly {
  id: string;
  name: string;
}

export type JointType = "screw" | "pocket-screw" | "glue" | "dowel" | "housing" | "half-lap" | "mortise-tenon" | "miter" | "hinge" | "weld";

/** Mortise-and-tenon sizes. The tenon grows out of part A's end into part B. */
export interface TenonSpec {
  /** How far the tenon goes into B. */
  length: Ticks;
  /** Thickness of the tenon (along A's thickness). */
  thickness: Ticks;
  /** Shoulder on each edge (along A's width). */
  shoulder: Ticks;
}

export interface Joint {
  id: string;
  type: JointType;
  /** The part the screws go through. */
  a: string;
  /** The part the screws bite into. */
  b: string;
  /** Screw for screw joints; dowel size for dowel joints. Unused for glue-only joints. */
  screwId: string;
  count: number;
  /** True for joints that cut into the parts (housings and half-laps). */
  modifiesParts: boolean;
  /** Also glue this joint. */
  glue?: boolean;
  /** Half-laps: swap which part is cut from below. */
  flip?: boolean;
  /** Mortise and tenon sizes. */
  tenon?: TenonSpec;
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
  /** Named sizes used by formulas. */
  params?: Param[];
  assemblies?: Assembly[];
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
export function localSize(p: Part, stock?: Stock): Vec3 {
  if (isMade(p)) return formDims(p.form, p.length, p.width);
  return [p.length, (stock ?? getStock(p.stockId)).thickness, p.width];
}

export function partSize(p: Part): Vec3 {
  return rotatedSize(p.rot, localSize(p));
}

export function partBox(p: Part): Box {
  const s = partSize(p);
  return { min: [...p.pos], max: [p.pos[0] + s[0], p.pos[1] + s[1], p.pos[2] + s[2]] };
}

/** The part's own size as [length, thickness, width] (features don't change it). */
export const partDims = (p: Part): Dims => localSize(p);

/** Frame of a part (identity when missing). */
export const partFrame = (p: Part): Quat => p.frame ?? [0, 0, 0, 1];

/**
 * Where a point in the part's own coordinates (ticks, 0..length etc.) ends up
 * in the world (ticks, floats when the part is at an angle).
 */
export function localToWorld(p: Part, v: Vec3): Vec3 {
  const d = localSize(p);
  const c: Vec3 = [v[0] - d[0] / 2, v[1] - d[1] / 2, v[2] - d[2] / 2];
  const r = apply(p.rot, c);
  const s = partSize(p);
  const inFrame: Vec3 = [r[0] + p.pos[0] + s[0] / 2, r[1] + p.pos[1] + s[1] / 2, r[2] + p.pos[2] + s[2] / 2];
  return p.frame ? qrot(p.frame, inFrame) : inFrame;
}

/** Inverse of localToWorld. */
export function worldToLocal(p: Part, w: Vec3): Vec3 {
  const inFrame = p.frame ? qrot(qconj(p.frame), w) : w;
  const s = partSize(p);
  const d = localSize(p);
  const c: Vec3 = [inFrame[0] - p.pos[0] - s[0] / 2, inFrame[1] - p.pos[1] - s[1] / 2, inFrame[2] - p.pos[2] - s[2] / 2];
  // rot is orthogonal, so its inverse is its transpose.
  const m = p.rot;
  const t: Mat3 = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
  const r = apply(t, c);
  return [r[0] + d[0] / 2, r[1] + d[1] / 2, r[2] + d[2] / 2];
}

/** Column-major 4x4 matrix (inches) from the part's own coordinates to the world. */
export function partMatrix(p: Part): number[] {
  const o = localToWorld(p, [0, 0, 0]);
  const ex = localToWorld(p, [64, 0, 0]);
  const ey = localToWorld(p, [0, 64, 0]);
  const ez = localToWorld(p, [0, 0, 64]);
  const col = (e: Vec3) => [(e[0] - o[0]) / 64, (e[1] - o[1]) / 64, (e[2] - o[2]) / 64, 0];
  return [...col(ex), ...col(ey), ...col(ez), o[0] / 64, o[1] / 64, o[2] / 64, 1];
}

/** The eight corners of the part's box in world ticks. */
export function partCorners(p: Part): Vec3[] {
  const d = localSize(p);
  const out: Vec3[] = [];
  for (const x of [0, d[0]]) for (const y of [0, d[1]]) for (const z of [0, d[2]]) out.push(localToWorld(p, [x, y, z]));
  return out;
}

/** World-aligned bounding box (ticks; floats for parts at an angle). */
export function partWorldBox(p: Part): Box {
  if (!p.frame) return partBox(p);
  const cs = partCorners(p);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const c of cs)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], c[i]);
      max[i] = Math.max(max[i], c[i]);
    }
  return { min, max };
}

/**
 * Tidy a part's frame: a frame that is a whole number of quarter turns is
 * folded into the exact orientation, so the part is square again.
 */
export function normalizePart(p: Part): Part {
  if (!p.frame) return p;
  const f = qnormalize(p.frame);
  if (isIdentity(f)) {
    const { frame: _f, ...rest } = p;
    return rest;
  }
  const q = quarterTurnOf(f);
  if (!q) return { ...p, frame: f };
  const corners = partCorners(p).map((c) => c.map((x) => Math.round(x)) as Vec3);
  const min: Vec3 = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]))) as Vec3;
  const { frame: _f, ...rest } = p;
  return { ...rest, rot: mul(q, p.rot), pos: min };
}

/** Cache key for a solid's triangles (shared by the 3D view, snapping and drawings). */
export function meshKey(d: Dims, features: Feature[], form?: Form): string {
  return `${d.join(",")}|${featuresKey(features)}|${formKey(form)}`;
}

/** Text key for everything that decides a part's cut shape (for grouping and caching). */
export function shapeKey(p: Part): string {
  return `${p.stockId}|${p.length}|${p.width}|${featuresKey(p.features)}|${formKey(p.form)}`;
}

export function makePart(stockId: string, opts: Partial<BoardPart> | Partial<MadePart> = {}): Part {
  const stock = getStock(stockId);
  const defaultLength = stock.kind === "sheet" ? inches(24) : Math.min(inches(24), maxLength(stock));
  // Whole ticks: a made part's size often comes from its shape's measured size.
  const length = Math.round(opts.length ?? defaultLength);
  const width = Math.round(opts.width ?? (stock.kind === "sheet" ? inches(12) : stock.width));
  const base: BoardPart = {
    id: newId("part"),
    name: opts.name ?? stock.name,
    stockId,
    speciesId: opts.speciesId ?? defaultSpecies(stock.speciesGroup),
    length,
    width,
    pos: opts.pos ?? [0, 0, 0],
    rot: opts.rot ?? IDENTITY,
    ...(opts.frame ? { frame: opts.frame } : {}),
    ...(opts.features?.length ? { features: opts.features } : {}),
    ...(opts.finishId ? { finishId: opts.finishId } : {}),
    ...(opts.hidden ? { hidden: true } : {}),
    ...(opts.group ? { group: opts.group } : {}),
    ...(opts.exprs && Object.keys(opts.exprs).length ? { exprs: opts.exprs } : {}),
  };
  if (!opts.form) return base;
  // A made part's shape is stored at the part's size (see fitForm).
  return { ...base, stockId: MADE_STOCK, form: fitForm(opts.form, length, width), ...(opts.materialId ? { materialId: opts.materialId } : {}) };
}

/** Upper limits for a part's length and width given its stock. */
export function sizeLimits(stock: Stock): { length: Ticks; width: Ticks } {
  return { length: maxLength(stock), width: stock.width };
}

/** Problems with a single part, for the properties panel and plan warnings. */
export function partIssues(p: Part): string[] {
  const issues: string[] = [];
  if (p.length <= 0 || p.width <= 0) issues.push("Length and width must be greater than zero.");
  if (isMade(p)) {
    issues.push(...formIssues(p.form, p.length, p.width));
    if (p.form.kind === "turned" && madeOf(p) === "shade" && !isStraightProfile(p.form))
      issues.push("The plan's flat pattern only fits a straight drum or cone shade. Curved (bell) shades need a pattern made on a form.");
    const d = localSize(p);
    for (const f of p.features ?? []) for (const i of featureIssues(f, d)) issues.push(i);
    return issues;
  }
  const stock = findStock(p.stockId);
  if (!stock) return [`Unknown stock "${p.stockId}"`];
  const lim = sizeLimits(stock);
  if (p.length > lim.length) issues.push(`Longer than the longest ${stock.name} sold. Split it into two parts or use other stock.`);
  if (p.width > lim.width) issues.push(`Wider than a ${stock.name}.`);
  const sp = findSpecies(p.speciesId);
  if (!sp) issues.push(`Unknown species "${p.speciesId}"`);
  else if (!sp.groups.includes(stock.speciesGroup)) issues.push(`${stock.name} isn't usually sold in ${sp.name}.`);
  const d = localSize(p, stock);
  for (const f of p.features ?? []) for (const i of featureIssues(f, d)) issues.push(i);
  return issues;
}

// ---------------------------------------------------------------------------
// .furn files

export const FILE_FORMAT = "furniture";
/** Files saved before the app was renamed from "Furnature" carry this tag. */
const LEGACY_FILE_FORMAT = "furnature";
/**
 * 2 added features, frames, finishes and more joint types. 3 added
 * parameters, formulas, assemblies, mortise-and-tenon and miter joints.
 * 4 added made parts (forms and materials). Older files open unchanged.
 */
export const FILE_VERSION = 4;

export function serializeProject(p: Project): string {
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, project: p }, null, 2);
}

/** Parse and check a .furn file. Throws an Error with a readable message. */
export function parseProject(text: string): Project {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file isn't a Furniture project (not valid JSON).");
  }
  if (data?.format !== FILE_FORMAT && data?.format !== LEGACY_FILE_FORMAT) throw new Error("This file isn't a Furniture project.");
  if (typeof data.version !== "number" || data.version > FILE_VERSION)
    throw new Error("This project was saved by a newer version of Furniture.");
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
    if (part.frame !== undefined) {
      const f = part.frame;
      if (!Array.isArray(f) || f.length !== 4 || !f.every((x: unknown) => typeof x === "number" && Number.isFinite(x)))
        delete part.frame;
    }
    if (part.features !== undefined) {
      if (!Array.isArray(part.features)) delete part.features;
      else part.features = part.features.filter((f: Feature) => f && typeof f.id === "string" && typeof f.type === "string");
    }
    if (part.exprs !== undefined) {
      if (typeof part.exprs !== "object" || !part.exprs) delete part.exprs;
      else
        for (const k of Object.keys(part.exprs))
          if (!["length", "width", "x", "y", "z"].includes(k) || typeof part.exprs[k] !== "string") delete part.exprs[k];
    }
    if (part.group !== undefined && typeof part.group !== "string") delete part.group;
    if (part.form !== undefined) {
      const f = cleanForm(part.form);
      if (f) part.form = isInt(part.length) && isInt(part.width) ? fitForm(f, part.length, part.width) : f;
      else delete part.form;
    }
    if (part.materialId !== undefined && !findMaterial(part.materialId)) delete part.materialId;
  }
  const params: Param[] = Array.isArray(p.params)
    ? p.params.filter((x: Param) => x && typeof x.id === "string" && typeof x.name === "string" && isInt(x.value))
    : [];
  const assemblies: Assembly[] = Array.isArray(p.assemblies)
    ? p.assemblies.filter((x: Assembly) => x && typeof x.id === "string" && typeof x.name === "string")
    : [];
  const groupIds = new Set(assemblies.map((a) => a.id));
  for (const part of p.parts) if (part.group && !groupIds.has(part.group)) delete part.group;
  const ids = new Set(p.parts.map((x: Part) => x.id));
  const JOINT_TYPES = ["screw", "pocket-screw", "glue", "dowel", "housing", "half-lap", "mortise-tenon", "miter", "hinge", "weld"];
  p.joints = p.joints.filter(
    (j: Joint) =>
      ids.has(j.a) &&
      ids.has(j.b) &&
      JOINT_TYPES.includes(j.type) &&
      (!["screw", "pocket-screw", "dowel", "hinge"].includes(j.type) || findScrew(j.screwId)) &&
      isInt(j.count) &&
      j.count >= 0,
  );
  for (const j of p.joints) {
    j.modifiesParts = ["housing", "half-lap", "mortise-tenon", "miter"].includes(j.type);
    if (j.type === "mortise-tenon") {
      const t = j.tenon;
      if (!t || !isInt(t.length) || !isInt(t.thickness) || !isInt(t.shoulder)) delete j.tenon;
    }
  }
  const out: Project = {
    name: typeof p.name === "string" ? p.name : "Untitled",
    parts: p.parts.map(normalizePart),
    joints: p.joints,
    settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) },
  };
  if (params.length) out.params = params;
  if (assemblies.length) out.assemblies = assemblies;
  return out;
}
