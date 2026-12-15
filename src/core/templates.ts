/**
 * Templates: whole pieces of furniture built from a few numbers, like a
 * cabinet wizard. Every part is sized and placed by formulas on named sizes
 * (Width, Height, Depth...), so after inserting one you can change a size in
 * the Sizes panel and the whole piece follows.
 */
import type { SpeciesGroup } from "./catalog";
import type { Mat3, Vec3 } from "./geometry";
import { orient } from "./orient";
import { MADE_TEMPLATES } from "./madeTemplates";
import { translateParts } from "./transform";

export { orient };
import { defaultTenon, jointGeometry, recommendCount, recommendScrew } from "./joints";
import { emptyProject, makePart, newId, type Joint, type JointType, type Part, type Project } from "./model";
import { applyParams, type Param, type PartField } from "./params";
import { inches, TICKS_PER_INCH, type Ticks } from "./units";

export interface TemplateOption {
  key: string;
  label: string;
  kind: "length" | "count" | "wood";
  default: number | string;
  min?: number;
  max?: number;
  /** For "wood": which stock the species must suit. */
  group?: SpeciesGroup;
  hint?: string;
}

export interface TemplateResult {
  name: string;
  params: Param[];
  parts: Part[];
  joints: Joint[];
}

export interface TemplateDef {
  id: string;
  name: string;
  blurb: string;
  options: TemplateOption[];
  build: (o: Record<string, number | string>) => TemplateResult;
}

// ---------------------------------------------------------------------------
// Orientation: which way each of the part's own axes (length, thickness, width) points.

const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];

/** Lying flat: length left to right, width front to back. */
const FLAT = orient([
  [X, X],
  [Z, Z],
]);
/** A standing side: length up, width front to back. */
const SIDE = orient([
  [X, Y],
  [Z, Z],
]);
/** A panel facing you: length up, width left to right. */
const FACING = orient([
  [X, Y],
  [Z, X],
]);
/** On edge, running left to right: length across, width up. */
const ON_EDGE_X = orient([
  [X, X],
  [Z, Y],
]);
/** On edge, running front to back. */
const ON_EDGE_Z = orient([
  [X, Z],
  [Z, Y],
]);

// ---------------------------------------------------------------------------
// A small builder

type Exprs = Partial<Record<PartField, string>>;

function builder(name: string) {
  const params: Param[] = [];
  const parts: Part[] = [];
  const pairs: { a: Part; b: Part; type: JointType; glue?: boolean }[] = [];
  return {
    param(n: string, value: Ticks) {
      params.push({ id: newId("param"), name: n, value });
    },
    part(stockId: string, opts: Partial<Part>, exprs: Exprs): Part {
      const p = makePart(stockId, { ...opts, exprs });
      parts.push(p);
      return p;
    },
    join(a: Part, b: Part, type: JointType, glue = false) {
      pairs.push({ a, b, type, glue });
    },
    done(): TemplateResult {
      // Let the formulas size and place everything, then work out the joints from where the parts ended up.
      const solved = applyParams({ ...emptyProject(name), params, parts });
      const byId = new Map(solved.parts.map((p) => [p.id, p]));
      const joints: Joint[] = [];
      for (const { a: a0, b: b0, type, glue } of pairs) {
        const a = byId.get(a0.id)!;
        const b = byId.get(b0.id)!;
        const base = { id: newId("joint"), type, a: a.id, b: b.id, ...(glue ? { glue: true } : {}) };
        if (type === "housing" || type === "half-lap" || type === "miter") {
          joints.push({ ...base, screwId: "", count: 0, modifiesParts: true });
          continue;
        }
        const g = jointGeometry(a, b);
        if (!g) continue; // they don't touch at these sizes; leave it out rather than add a broken joint
        if (type === "mortise-tenon") {
          const tenon = defaultTenon(a, b);
          if (tenon) joints.push({ ...base, screwId: "", count: 0, modifiesParts: true, glue: true, tenon });
          continue;
        }
        joints.push({
          ...base,
          screwId: type === "glue" || type === "weld" ? "" : recommendScrew(g, type).id,
          count: type === "glue" || type === "weld" ? 0 : recommendCount(g, type),
          modifiesParts: false,
        });
      }
      return { name, params: solved.params ?? params, parts: solved.parts, joints };
    },
  };
}

const num = (o: Record<string, number | string>, k: string) => Number(o[k]);
const str = (o: Record<string, number | string>, k: string) => String(o[k]);

// ---------------------------------------------------------------------------
// The templates

const cabinet: TemplateDef = {
  id: "cabinet",
  name: "Cabinet",
  blurb: "A plywood box with a back, fixed shelves and overlay doors.",
  options: [
    { key: "Width", label: "Width", kind: "length", default: inches(24), min: inches(8), max: inches(48) },
    { key: "Height", label: "Height", kind: "length", default: inches(30), min: inches(8), max: inches(96) },
    { key: "Depth", label: "Depth", kind: "length", default: inches(16), min: inches(6), max: inches(30) },
    { key: "shelves", label: "Shelves", kind: "count", default: 1, min: 0, max: 8 },
    { key: "doors", label: "Doors", kind: "count", default: 2, min: 0, max: 2 },
    { key: "wood", label: "Plywood", kind: "wood", default: "birch-ply", group: "plywood" },
  ],
  build(o) {
    const b = builder("Cabinet");
    const wood = str(o, "wood");
    b.param("Width", num(o, "Width"));
    b.param("Height", num(o, "Height"));
    b.param("Depth", num(o, "Depth"));
    b.param("t", inches(23 / 32));
    const ply = "sheet-ply-3/4";
    const opt = (name: string, rot: Mat3): Partial<Part> => ({ name, rot, speciesId: wood });
    const left = b.part(ply, opt("Left side", SIDE), { length: "Height", width: "Depth - 7/32", x: "0", y: "0", z: "7/32" });
    const right = b.part(ply, opt("Right side", SIDE), { length: "Height", width: "Depth - 7/32", x: "Width - t", y: "0", z: "7/32" });
    const bottom = b.part(ply, opt("Bottom", FLAT), { length: "Width - 2*t", width: "Depth - 7/32", x: "t", y: "0", z: "7/32" });
    const top = b.part(ply, opt("Top", FLAT), { length: "Width - 2*t", width: "Depth - 7/32", x: "t", y: "Height - t", z: "7/32" });
    for (const s of [left, right]) {
      b.join(s, bottom, "screw", true);
      b.join(s, top, "screw", true);
    }
    const n = num(o, "shelves");
    const shelves: Part[] = [];
    for (let i = 1; i <= n; i++) {
      const shelf = b.part(ply, opt("Shelf", FLAT), {
        length: "Width - 2*t",
        width: "Depth - 7/32 - 1/4",
        x: "t",
        y: `t + ${i}*(Height - ${n + 2}*t)/${n + 1} + ${i - 1}*t`,
        z: "7/32",
      });
      b.join(left, shelf, "screw");
      b.join(right, shelf, "screw");
      shelves.push(shelf);
    }
    // The back is screwed to everything it touches: it keeps the case square.
    const back = b.part("sheet-ply-1/4", { name: "Back", rot: FACING, speciesId: wood }, { length: "Height", width: "Width", x: "0", y: "0", z: "0" });
    for (const s of [left, right, top, bottom, ...shelves]) b.join(back, s, "screw");
    // Overlay doors hang on cup hinges screwed to the sides.
    const doors = num(o, "doors");
    if (doors === 1) b.join(b.part(ply, opt("Door", FACING), { length: "Height - 1/8", width: "Width - 1/8", x: "1/16", y: "1/16", z: "Depth" }), left, "hinge");
    if (doors === 2) {
      b.join(b.part(ply, opt("Left door", FACING), { length: "Height - 1/8", width: "Width/2 - 1/8", x: "1/16", y: "1/16", z: "Depth" }), left, "hinge");
      b.join(b.part(ply, opt("Right door", FACING), { length: "Height - 1/8", width: "Width/2 - 1/8", x: "Width/2 + 1/16", y: "1/16", z: "Depth" }), right, "hinge");
    }
    return b.done();
  },
};

const bookcase: TemplateDef = {
  id: "bookcase",
  name: "Bookcase",
  blurb: "1x12 sides with the shelves let into dados, a kick board and a plywood back.",
  options: [
    { key: "Width", label: "Width", kind: "length", default: inches(30), min: inches(12), max: inches(48) },
    { key: "Height", label: "Height", kind: "length", default: inches(48), min: inches(18), max: inches(96) },
    { key: "shelves", label: "Shelves between top and bottom", kind: "count", default: 3, min: 0, max: 10 },
    { key: "wood", label: "Wood", kind: "wood", default: "pine", group: "board" },
  ],
  build(o) {
    const b = builder("Bookcase");
    const wood = str(o, "wood");
    b.param("Width", num(o, "Width"));
    b.param("Height", num(o, "Height"));
    b.param("t", inches(3 / 4));
    b.param("dado", inches(1 / 4));
    const opt = (name: string, rot: Mat3): Partial<Part> => ({ name, rot, speciesId: wood });
    const z = "7/32";
    const left = b.part("board-1x12", opt("Left side", SIDE), { length: "Height", x: "0", y: "0", z });
    const right = b.part("board-1x12", opt("Right side", SIDE), { length: "Height", x: "Width - t", y: "0", z });
    const across = { length: "Width - 2*t + 2*dado", x: "t - dado", z };
    const top = b.part("board-1x12", opt("Top", FLAT), { ...across, y: "Height - t" });
    const bottom = b.part("board-1x12", opt("Bottom shelf", FLAT), { ...across, y: "2-1/2" });
    const kick = b.part("board-1x3", opt("Kick board", ON_EDGE_X), { length: "Width - 2*t", x: "t", y: "0", z: "10-15/32" });
    const n = num(o, "shelves");
    const shelves = Array.from({ length: n }, (_, k) => {
      const i = k + 1;
      return b.part("board-1x12", opt("Shelf", FLAT), {
        ...across,
        y: `3-1/4 + ${i}*(Height - 3-1/4 - ${n + 1}*t)/${n + 1} + ${i - 1}*t`,
      });
    });
    for (const s of [top, bottom, ...shelves]) {
      b.join(s, left, "housing", true);
      b.join(s, right, "housing", true);
    }
    b.join(left, kick, "screw", true);
    b.join(right, kick, "screw", true);
    b.join(bottom, kick, "screw", true);
    // The back is screwed to the sides, top and every shelf: it keeps the case from racking.
    const back = b.part("sheet-ply-1/4", { name: "Back", rot: FACING, speciesId: "pine-ply" }, { length: "Height", width: "Width", x: "0", y: "0", z: "0" });
    for (const s of [left, right, top, bottom, ...shelves]) b.join(back, s, "screw");
    return b.done();
  },
};

const table: TemplateDef = {
  id: "table",
  name: "Table",
  blurb: "Hardwood legs and aprons joined with mortise and tenon, under a glued-up top.",
  options: [
    { key: "Width", label: "Length", kind: "length", default: inches(48), min: inches(16), max: inches(96) },
    { key: "Depth", label: "Depth", kind: "length", default: inches(28), min: inches(12), max: inches(44) },
    { key: "Height", label: "Height", kind: "length", default: inches(30), min: inches(14), max: inches(42) },
    { key: "Overhang", label: "Top overhang", kind: "length", default: inches(1), min: 0, max: inches(6) },
    { key: "wood", label: "Wood", kind: "wood", default: "white-oak", group: "hardwood" },
  ],
  build(o) {
    const b = builder("Table");
    const wood = str(o, "wood");
    b.param("Width", num(o, "Width"));
    b.param("Depth", num(o, "Depth"));
    b.param("Height", num(o, "Height"));
    b.param("Overhang", num(o, "Overhang"));
    const opt = (name: string, rot: Mat3): Partial<Part> => ({ name, rot, speciesId: wood });
    // Top: 5/4 boards glued edge to edge. How many depends on the depth you start with.
    const count = Math.max(1, Math.ceil(num(o, "Depth") / inches(5.5)));
    const boards = Array.from({ length: count }, (_, i) =>
      b.part("board-5/4x6", opt("Top board", FLAT), {
        length: "Width",
        width: `Depth/${count}`,
        x: "0",
        y: "Height - 1",
        z: i ? `${i}*Depth/${count}` : "0",
      }),
    );
    for (let i = 1; i < boards.length; i++) b.join(boards[i - 1], boards[i], "glue");
    // Legs: 8/4 stock ripped square.
    const legs: Part[] = [];
    for (const [x, zz] of [
      ["Overhang", "Overhang"],
      ["Width - Overhang - 1-3/4", "Overhang"],
      ["Overhang", "Depth - Overhang - 1-3/4"],
      ["Width - Overhang - 1-3/4", "Depth - Overhang - 1-3/4"],
    ])
      legs.push(b.part("board-8/4x4", { ...opt("Leg", SIDE), width: inches(1.75) }, { length: "Height - 1", width: "1-3/4", x, y: "0", z: zz }));
    // Aprons on edge between the legs, set in 1/2" from the leg faces.
    const y = "Height - 4-1/2";
    const front = b.part("board-1x4", opt("Front apron", ON_EDGE_X), { length: "Width - 2*Overhang - 3-1/2", x: "Overhang + 1-3/4", y, z: "Overhang + 1/2" });
    const back = b.part("board-1x4", opt("Back apron", ON_EDGE_X), { length: "Width - 2*Overhang - 3-1/2", x: "Overhang + 1-3/4", y, z: "Depth - Overhang - 1-1/4" });
    const leftA = b.part("board-1x4", opt("Side apron", ON_EDGE_Z), { length: "Depth - 2*Overhang - 3-1/2", x: "Overhang + 1/2", y, z: "Overhang + 1-3/4" });
    const rightA = b.part("board-1x4", opt("Side apron", ON_EDGE_Z), { length: "Depth - 2*Overhang - 3-1/2", x: "Width - Overhang - 1-1/4", y, z: "Overhang + 1-3/4" });
    const [lf, rf, lb, rb] = legs;
    b.join(front, lf, "mortise-tenon");
    b.join(front, rf, "mortise-tenon");
    b.join(back, lb, "mortise-tenon");
    b.join(back, rb, "mortise-tenon");
    b.join(leftA, lf, "mortise-tenon");
    b.join(leftA, lb, "mortise-tenon");
    b.join(rightA, rf, "mortise-tenon");
    b.join(rightA, rb, "mortise-tenon");
    for (const a of [front, back, leftA, rightA]) for (const t of boards) b.join(a, t, "pocket-screw");
    return b.done();
  },
};

const drawer: TemplateDef = {
  id: "drawer",
  name: "Drawer box",
  blurb: "1/2\" plywood sides, front and back, with the bottom in a groove all round.",
  options: [
    { key: "Width", label: "Width", kind: "length", default: inches(16), min: inches(4), max: inches(36) },
    { key: "Height", label: "Height", kind: "length", default: inches(5), min: inches(2), max: inches(12) },
    { key: "Depth", label: "Depth", kind: "length", default: inches(18), min: inches(6), max: inches(28) },
    { key: "wood", label: "Plywood", kind: "wood", default: "baltic-birch", group: "plywood" },
  ],
  build(o) {
    const b = builder("Drawer box");
    const wood = str(o, "wood");
    b.param("Width", num(o, "Width"));
    b.param("Height", num(o, "Height"));
    b.param("Depth", num(o, "Depth"));
    b.param("t", inches(15 / 32));
    const ply = "sheet-ply-1/2";
    const opt = (name: string, rot: Mat3): Partial<Part> => ({ name, rot, speciesId: wood });
    const left = b.part(ply, opt("Side", ON_EDGE_Z), { length: "Depth", width: "Height", x: "0", y: "0", z: "0" });
    const right = b.part(ply, opt("Side", ON_EDGE_Z), { length: "Depth", width: "Height", x: "Width - t", y: "0", z: "0" });
    const back = b.part(ply, opt("Back", ON_EDGE_X), { length: "Width - 2*t", width: "Height", x: "t", y: "0", z: "0" });
    const front = b.part(ply, opt("Front", ON_EDGE_X), { length: "Width - 2*t", width: "Height", x: "t", y: "0", z: "Depth - t" });
    const bottom = b.part(
      "sheet-ply-1/4",
      opt("Bottom", FLAT),
      { length: "Width - 2*t + 1/2", width: "Depth - 2*t + 1/2", x: "t - 1/4", y: "1/2", z: "t - 1/4" },
    );
    for (const s of [left, right]) {
      b.join(s, front, "screw", true);
      b.join(s, back, "screw", true);
    }
    for (const p of [left, right, front, back]) b.join(bottom, p, "housing");
    return b.done();
  },
};

export const TEMPLATES: TemplateDef[] = [cabinet, bookcase, table, drawer, ...MADE_TEMPLATES];

export function templateDefaults(t: TemplateDef): Record<string, number | string> {
  return Object.fromEntries(t.options.map((o) => [o.key, o.default]));
}

/**
 * Add a template's parts to a design at `origin`, as one assembly. Sizes whose
 * names are already taken get a number (Width2), and every formula is
 * rewritten to match.
 */
export function mergeTemplate(project: Project, res: TemplateResult, origin: Vec3): { project: Project; ids: string[]; assemblyId: string } {
  const taken = new Set((project.params ?? []).map((x) => x.name.toLowerCase()));
  const rename = new Map<string, string>();
  for (const prm of res.params) {
    let n = prm.name;
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${prm.name}${i}`;
    taken.add(n.toLowerCase());
    if (n !== prm.name) rename.set(prm.name.toLowerCase(), n);
  }
  const fix = (e: string) => (rename.size ? e.replace(/[A-Za-z][A-Za-z0-9_]*/g, (w) => rename.get(w.toLowerCase()) ?? w) : e);
  const shift = (e: string, d: Ticks) => (d > 0 ? `${fix(e)} + ${fmtInches(d)}` : d < 0 ? `${fix(e)} - ${fmtInches(-d)}` : fix(e));
  const assemblyId = newId("asm");
  const n = (project.assemblies ?? []).filter((a) => a.name === res.name || a.name.startsWith(`${res.name} `)).length;
  const parts = res.parts.map((p) => {
    const exprs = p.exprs
      ? (Object.fromEntries(
          Object.entries(p.exprs).map(([k, e]) => [k, e === undefined ? e : k === "x" ? shift(e, origin[0]) : k === "y" ? shift(e, origin[1]) : k === "z" ? shift(e, origin[2]) : fix(e)]),
        ) as Part["exprs"])
      : undefined;
    // Parts at an angle move within their own frame.
    const [moved] = translateParts([p], origin);
    return { ...moved, group: assemblyId, ...(exprs ? { exprs } : {}) };
  });
  const params = res.params.map((x) => ({ ...x, name: rename.get(x.name.toLowerCase()) ?? x.name, ...(x.expr ? { expr: fix(x.expr) } : {}) }));
  const next: Project = {
    ...project,
    parts: [...project.parts, ...parts],
    joints: [...project.joints, ...res.joints],
    params: [...(project.params ?? []), ...params],
    assemblies: [...(project.assemblies ?? []), { id: assemblyId, name: n ? `${res.name} ${n + 1}` : res.name }],
  };
  return { project: applyParams(next), ids: parts.map((p) => p.id), assemblyId };
}

/** Inches as a short exact decimal (ticks are 1/64", so six places is exact). */
function fmtInches(t: Ticks): string {
  return String(Number((t / TICKS_PER_INCH).toFixed(6)));
}
