/**
 * Templates for lamps, chairs and wall shelving: pieces that mix turned,
 * thrown, spun, bent, tube, upholstered and bought parts with boards. Sizes
 * come from the options when you insert one; after that every part can be
 * reshaped on its own.
 */
import { getStock, MADE_STOCK } from "./catalog";
import { qFromAxisAngle } from "./frame";
import {
  baseProfile,
  BENT_PRESETS,
  defaultCushion,
  flareProfile,
  nativeSize,
  type BentForm,
  type CushionForm,
  type Form,
  type ProfilePoint,
  type TubeForm,
} from "./forms";
import type { Mat3, Vec3 } from "./geometry";
import { defaultTenon, jointGeometry, recommendCount, recommendScrew } from "./joints";
import { BRACKET, UPRIGHT } from "./madeEdit";
import { makePart, newId, partSize, partWorldBox, type Joint, type JointType, type Part } from "./model";
import { speciesForStock } from "./shapes";
import { getSpecies } from "./species";
import { orient } from "./orient";
import type { TemplateDef, TemplateResult } from "./templates";
import { rotateParts, translateParts } from "./transform";
import { inches, type Ticks } from "./units";

const X: Vec3 = [1, 0, 0];
const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];
/** Length runs front to back (toward you), thickness up: seats, cushions, slings. */
const DEPTHWISE = orient([
  [X, Z],
  [Y, Y],
]);
/** Length up, thickness toward you: backs and back cushions. */
const STANDING = orient([
  [X, Y],
  [Y, Z],
]);
/** Length up, width front to back: legs and side boards. */
const SIDE = orient([
  [X, Y],
  [Z, Z],
]);
/** Length left to right, width front to back. */
const FLAT = orient([
  [X, X],
  [Z, Z],
]);
/** Length left to right, width up. */
const ON_EDGE_X = orient([
  [X, X],
  [Z, Y],
]);
/** Length front to back, width up. */
const ON_EDGE_Z = orient([
  [X, Z],
  [Z, Y],
]);
const FACING = orient([
  [X, Y],
  [Z, X],
]);

const I = inches;
const num = (o: Record<string, number | string>, k: string) => Number(o[k]);
const str = (o: Record<string, number | string>, k: string) => String(o[k]);

/** Collects parts placed by their center (and tilted about it), and joints between ones that touch. */
function kit(name: string) {
  const parts: Part[] = [];
  const pairs: { a: Part; b: Part; type: JointType; glue?: boolean }[] = [];
  return {
    /** Add a part whose box is centered on `c` (ticks), then tilted `deg` about `axis` through `c`. */
    add(stockId: string, opts: Partial<Part>, c: Vec3, tilt?: { axis: Vec3; deg: number }): Part {
      let p = makePart(stockId, opts);
      const s = partSize(p);
      p = { ...p, pos: [0, 1, 2].map((i) => Math.round(c[i] - s[i] / 2)) as Vec3 };
      if (tilt && tilt.deg) p = rotateParts([p], qFromAxisAngle(tilt.axis, tilt.deg), c)[0];
      parts.push(p);
      return p;
    },
    /** A made part (see forms.ts), sized from its form unless length/width are given. */
    made(form: Form, opts: Partial<Part>, c: Vec3, tilt?: { axis: Vec3; deg: number }): Part {
      const n = nativeSize(form);
      return this.add(MADE_STOCK, { form, length: n[0] || opts.length, width: n[2] || opts.width, ...opts }, c, tilt);
    },
    join(a: Part, b: Part, type: JointType, glue = false) {
      pairs.push({ a, b, type, glue });
    },
    done(): TemplateResult {
      const joints: Joint[] = [];
      for (const { a, b, type, glue } of pairs) {
        const g = jointGeometry(a, b);
        if (!g) continue;
        const base = { id: newId("joint"), type, a: a.id, b: b.id, ...(glue ? { glue: true } : {}) };
        if (type === "mortise-tenon") {
          const tenon = defaultTenon(a, b);
          if (tenon) joints.push({ ...base, screwId: "", count: 0, modifiesParts: true, glue: true, tenon });
          continue;
        }
        joints.push({ ...base, screwId: type === "glue" ? "" : recommendScrew(g, type).id, count: type === "glue" ? 0 : recommendCount(g, type), modifiesParts: false });
      }
      return { name, params: [], parts: toOrigin(parts), joints };
    },
  };
}

/** Move parts so the group's box starts at the origin corner, sitting on the floor. */
function toOrigin(parts: Part[]): Part[] {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  for (const p of parts) {
    const b = partWorldBox(p);
    for (let i = 0; i < 3; i++) lo[i] = Math.min(lo[i], b.min[i]);
  }
  return translateParts(parts, [-lo[0], -lo[1], -lo[2]]);
}

const turned = (profile: ProfilePoint[], extra: Partial<Extract<Form, { kind: "turned" }>> = {}): Form => ({ kind: "turned", profile, ...extra });
const pp = (x: number, r: number, sharp?: boolean): ProfilePoint => ({ x: I(x), r: I(r), ...(sharp ? { sharp: true } : {}) });
const bent = (id: string, thick?: number): BentForm => {
  const p = BENT_PRESETS.find((b) => b.id === id)!;
  return { kind: "bent", curve: p.curve.map((c) => ({ ...c })), thick: I(thick ?? p.thick), ...(p.dish ? { dish: I(p.dish) } : {}) };
};
const cushion = (thick: number, extra: Partial<CushionForm> = {}): CushionForm => ({ ...defaultCushion(), thick: I(thick), ...extra });
/** Center of an upright turned piece of height h whose bottom is at y. */
const up = (x: number, y: number, z: number, h: Ticks): Vec3 => [x, y + h / 2, z];

// ---------------------------------------------------------------------------
// Lamps

const lampWood: TemplateDef = {
  id: "lamp-turned",
  name: "Table lamp, turned",
  blurb: "A turned wood base and stem with a spun aluminum flare, a lamp kit and a drum shade.",
  options: [
    { key: "height", label: "Height to shade top", kind: "length", default: I(27), min: I(18), max: I(36) },
    { key: "shade", label: "Shade diameter", kind: "length", default: I(15), min: I(10), max: I(22) },
    { key: "wood", label: "Wood", kind: "wood", default: "cherry", group: "hardwood" },
  ],
  build(o) {
    const k = kit("Table lamp");
    const H = num(o, "height");
    const D = num(o, "shade");
    const wood = str(o, "wood");
    const bore = I(3 / 8);
    const shadeH = Math.round(D * 0.62);
    const harp = I(9);
    const stemTop = H - I(0.6) - harp;
    k.made(turned(baseProfile(), { bore }), { name: "Base", speciesId: wood, rot: UPRIGHT, finishId: "danish-oil" }, up(0, 0, 0, I(2.4)));
    k.made(turned(flareProfile(), { wall: I(1 / 16), openBottom: true }), { name: "Flare", materialId: "aluminum-spun", rot: UPRIGHT }, up(0, I(2.4), 0, I(6)));
    const stemBottom = I(2.4 + 5.6);
    const stemH = Math.max(I(4), stemTop - stemBottom);
    const stemX = stemH / 64;
    k.made(turned([pp(0, 0.7, true), pp(stemX * 0.15, 0.68), pp(stemX, 0.42, true)], { bore }), { name: "Stem", speciesId: wood, rot: UPRIGHT, finishId: "danish-oil" }, up(0, stemBottom, 0, stemH));
    k.made({ kind: "hardware", model: "lamp-kit" }, { name: "Lamp kit", materialId: "brass", rot: UPRIGHT, length: harp, width: I(5) }, up(0, stemTop, 0, harp));
    k.made(turned([pp(0, D / 128, true), pp(shadeH / 64, D / 128, true)], { wall: I(1 / 16), openBottom: true }), { name: "Shade", materialId: "shade-linen", rot: UPRIGHT }, up(0, H - shadeH, 0, shadeH));
    return k.done();
  },
};

const lampClay: TemplateDef = {
  id: "lamp-thrown",
  name: "Table lamp, thrown",
  blurb: "A thrown stoneware base with a lamp kit and a drum shade. The plan gives the throwing template.",
  options: [
    { key: "height", label: "Height to shade top", kind: "length", default: I(26), min: I(18), max: I(34) },
    { key: "shade", label: "Shade diameter", kind: "length", default: I(15), min: I(10), max: I(22) },
  ],
  build(o) {
    const k = kit("Table lamp");
    const H = num(o, "height");
    const D = num(o, "shade");
    const shadeH = Math.round(D * 0.62);
    const harp = I(9);
    const baseH = H - I(0.6) - harp - I(0.5);
    const s = baseH / 64 / 12;
    const profile = [pp(0, 2.6, true), pp(0.5 * s, 3.6), pp(3.6 * s, 4.2), pp(8 * s, 2.4), pp(10.6 * s, 0.95), pp(12 * s, 0.9, true)];
    k.made(turned(profile, { wall: I(5 / 16), base: I(3 / 8), glaze: "celadon" }), { name: "Thrown base", materialId: "speckled-stoneware", rot: UPRIGHT }, up(0, 0, 0, baseH));
    k.made({ kind: "hardware", model: "lamp-kit" }, { name: "Lamp kit", materialId: "brass", rot: UPRIGHT, length: harp, width: I(5) }, up(0, baseH - I(0.5), 0, harp));
    k.made(turned([pp(0, D / 128, true), pp(shadeH / 64, D / 128, true)], { wall: I(1 / 16), openBottom: true }), { name: "Shade", materialId: "shade-linen", rot: UPRIGHT }, up(0, H - shadeH, 0, shadeH));
    return k.done();
  },
};

// ---------------------------------------------------------------------------
// Chairs

const loungeWood: TemplateDef = {
  id: "lounge-wood",
  name: "Lounge chair, wood frame",
  blurb: "Angled hardwood side frames joined with mortise and tenon, with loose seat and back cushions.",
  options: [
    { key: "width", label: "Width", kind: "length", default: I(29), min: I(22), max: I(36) },
    { key: "wood", label: "Wood", kind: "wood", default: "walnut", group: "hardwood" },
  ],
  build(o) {
    const k = kit("Lounge chair");
    const W = num(o, "width");
    const wood = str(o, "wood");
    const leg = "board-8/4x4";
    const sideOpt = (name: string, length: number, width: number, rot: Mat3 = SIDE): Partial<Part> => ({ name, rot, speciesId: wood, length: I(length), width: I(width), finishId: "danish-oil" });
    const parts: Record<string, Part[]> = { front: [], back: [], arm: [], rail: [] };
    for (const x of [I(0.875), W - I(0.875)]) {
      // Front leg leans forward at the foot; back leg rakes back.
      parts.front.push(k.add(leg, sideOpt("Front leg", 22, 1.75), [x, I(11), I(25)], { axis: X, deg: 6 }));
      parts.back.push(k.add(leg, sideOpt("Back leg", 18, 1.75), [x, I(8.5), I(5)], { axis: X, deg: -14 }));
      parts.arm.push(k.add(leg, { ...sideOpt("Arm", 31, 2.5, ON_EDGE_Z) }, [x, I(22.5), I(14)], { axis: X, deg: 3 }));
      parts.rail.push(k.add(leg, { ...sideOpt("Side rail", 20, 2.25, ON_EDGE_Z) }, [x, I(7), I(15)]));
    }
    for (let i = 0; i < 2; i++) {
      k.join(parts.rail[i], parts.front[i], "mortise-tenon");
      k.join(parts.rail[i], parts.back[i], "mortise-tenon");
      k.join(parts.front[i], parts.arm[i], "mortise-tenon");
    }
    // Stretchers between the sides, and the seat and back frames.
    const across = W - I(3.5);
    const stretch = (name: string, c: Vec3, w = 2.25, deg = 0) => k.add("board-5/4x4", { name, rot: ON_EDGE_X, speciesId: wood, length: across, width: I(w), finishId: "danish-oil" }, c, deg ? { axis: X, deg } : undefined);
    const front = stretch("Front stretcher", [W / 2, I(7), I(23)]);
    const back = stretch("Back stretcher", [W / 2, I(7), I(7)]);
    k.join(front, parts.rail[0], "dowel");
    k.join(back, parts.rail[0], "dowel");
    k.join(front, parts.rail[1], "dowel");
    k.join(back, parts.rail[1], "dowel");
    stretch("Seat front rail", [W / 2, I(12.25), I(24)], 2.5);
    stretch("Seat back rail", [W / 2, I(10.25), I(6)], 2.5);
    // Back stiles rake back from the seat.
    for (const x of [I(3), W - I(3)]) k.add("board-5/4x4", { name: "Back stile", rot: SIDE, speciesId: wood, length: I(24), width: I(2), finishId: "danish-oil" }, [x, I(22), I(1.5)], { axis: X, deg: -24 });
    stretch("Back top rail", [W / 2, I(32.5), I(-3.2)], 2.25, -24);
    const fabric = "tweed-green";
    k.made(cushion(4.5, { crown: I(1 / 2), style: "boxed", piping: true }), { name: "Seat cushion", materialId: fabric, rot: DEPTHWISE, length: I(22), width: across - I(0.5) }, [W / 2, I(15.25), I(15)], { axis: X, deg: -5 });
    k.made(cushion(4, { crown: I(1 / 2), style: "boxed", piping: true, foam: "lux" }), { name: "Back cushion", materialId: fabric, rot: STANDING, length: I(20), width: across - I(1.5) }, [W / 2, I(26), I(3.2)], { axis: X, deg: -24 });
    return k.done();
  },
};

const slingTube: TemplateDef = {
  id: "sling-tube",
  name: "Sling chair, tube frame",
  blurb: "Bent steel tube side frames and cross tubes, with leather slings for the seat, back and arms.",
  options: [{ key: "width", label: "Width", kind: "length", default: I(28), min: I(22), max: I(34) }],
  build(o) {
    const k = kit("Sling chair");
    const W = num(o, "width");
    const od = I(7 / 8);
    const D = I(28);
    const tube = (path: number[][], closed = false): TubeForm => ({ kind: "tube", od, wall: I(1 / 16), bend: I(1.75), path: path.map((p) => p.map((v) => I(v)) as Vec3), ...(closed ? { closed: true } : {}) });
    const metal = { materialId: "chrome" };
    const sideAt = (x: Ticks, name: string) => {
      // A loop in the side plane: floor runner, front post up to the arm, arm back, down to the floor.
      const f = tube([[0, 0.5, 1], [0, 0.5, 27], [0, 22, 27], [0, 22, 3]], true);
      const n = nativeSize(f);
      return k.made(f, { name, ...metal, length: n[0], width: n[2] }, [x, n[1] / 2, D / 2]);
    };
    sideAt(I(0.4375), "Side frame");
    sideAt(W - I(0.4375), "Side frame");
    // Back posts: up from the floor runner at the back, raking back.
    for (const x of [I(2.2), W - I(2.2)]) {
      const f = tube([[0, 0, 4], [0, 13, 6], [0, 30, 0]]);
      const n = nativeSize(f);
      k.made(f, { name: "Back post", ...metal, length: n[0], width: n[2] }, [x, I(15.5), I(3.5)]);
    }
    const cross = (name: string, y: number, z: number, len = W - I(3.5)) => k.made(tube([[0, 0, 0], [len / 64, 0, 0]]), { name, ...metal }, [W / 2, I(y), I(z)]);
    cross("Seat front tube", 15.5, 25);
    cross("Seat back tube", 12.5, 6);
    cross("Back top tube", 29.5, 1, W - I(4.4));
    // Leather slings.
    const leather = "leather-saddle";
    const seat: BentForm = { kind: "bent", curve: [{ x: 0, y: I(3) }, { x: I(8), y: I(0.4) }, { x: I(16), y: 0 }, { x: I(19), y: I(1) }], thick: I(3 / 16) };
    k.made(seat, { name: "Seat sling", materialId: leather, rot: DEPTHWISE, width: W - I(5) }, [W / 2, I(13), I(15.5)], { axis: X, deg: 0 });
    const backSling: BentForm = { kind: "bent", curve: [{ x: 0, y: 0 }, { x: I(8), y: I(0.8) }, { x: I(16), y: 0 }], thick: I(3 / 16) };
    k.made(backSling, { name: "Back sling", materialId: leather, rot: STANDING, width: W - I(5.4) }, [W / 2, I(21), I(3.6)], { axis: X, deg: -17 });
    for (const x of [I(0.5), W - I(0.5)]) {
      const arm: BentForm = { kind: "bent", curve: [{ x: 0, y: 0 }, { x: I(10), y: I(-1.2) }, { x: I(21), y: 0 }], thick: I(3 / 16) };
      k.made(arm, { name: "Arm strap", materialId: leather, rot: STANDING_SIDE, width: I(4) }, [x, I(20.5), I(15)]);
    }
    return k.done();
  },
};

/** Arm straps hang between front and back: length front to back, thickness across, width up. */
const STANDING_SIDE = orient([
  [X, Z],
  [Z, Y],
]);

const shellLounge: TemplateDef = {
  id: "shell-lounge",
  name: "Shell lounge chair and ottoman",
  blurb: "Molded plywood shells with tufted leather cushions on chrome swivel bases.",
  options: [{ key: "wood", label: "Shell veneer", kind: "wood", default: "cherry", group: "hardwood" }],
  build(o) {
    const k = kit("Lounge chair and ottoman");
    const wood = str(o, "wood");
    const W = I(32);
    const leather = "leather-cognac";
    const cx = W / 2;
    k.made({ kind: "hardware", model: "swivel-base", arms: 5 }, { name: "Swivel base", materialId: "chrome", rot: UPRIGHT, length: I(9), width: I(27) }, up(cx, 0, I(16), I(9)));
    const seatShell = bent("seat", 5 / 8);
    k.made(seatShell, { name: "Seat shell", speciesId: wood, rot: DEPTHWISE, width: I(26), finishId: "danish-oil" }, [cx, I(11), I(17)], { axis: X, deg: -6 });
    k.made(cushion(4, { tufts: [2, 2], crown: I(3 / 4), piping: false }), { name: "Seat cushion", materialId: leather, rot: DEPTHWISE, length: I(21), width: I(25) }, [cx, I(14.5), I(17.5)], { axis: X, deg: -6 });
    const backShell = bent("back", 5 / 8);
    k.made(backShell, { name: "Back shell", speciesId: wood, rot: STANDING, width: I(26), finishId: "danish-oil" }, [cx, I(24), I(5.5)], { axis: X, deg: -22 });
    k.made(cushion(4, { tufts: [2, 2], crown: I(3 / 4), piping: false, foam: "lux" }), { name: "Back cushion", materialId: leather, rot: STANDING, length: I(20), width: I(25) }, [cx, I(24.5), I(8.5)], { axis: X, deg: -22 });
    k.made(bent("arc", 5 / 8), { name: "Head shell", speciesId: wood, rot: STANDING, length: I(11), width: I(22), finishId: "danish-oil" }, [cx, I(40), I(0.5)], { axis: X, deg: -16 });
    k.made(cushion(3.5, { tufts: [1, 2], crown: I(1 / 2), piping: false, foam: "lux" }), { name: "Head cushion", materialId: leather, rot: STANDING, length: I(10), width: I(21) }, [cx, I(40), I(3.6)], { axis: X, deg: -16 });
    for (const x of [I(1.5), W - I(1.5)]) k.made(cushion(3, { style: "bun", crown: 0, piping: false }), { name: "Arm pad", materialId: leather, rot: DEPTHWISE, length: I(14), width: I(3.5) }, [x, I(20), I(18)], { axis: X, deg: -3 });
    // Ottoman in front.
    const oz = I(46);
    k.made({ kind: "hardware", model: "swivel-base", arms: 4 }, { name: "Ottoman base", materialId: "chrome", rot: UPRIGHT, length: I(9), width: I(22) }, up(cx, 0, oz, I(9)));
    k.made(bent("arc", 5 / 8), { name: "Ottoman shell", speciesId: wood, rot: DEPTHWISE, length: I(20), width: I(24), finishId: "danish-oil" }, [cx, I(10), oz]);
    k.made(cushion(4, { tufts: [2, 2], crown: I(3 / 4), piping: false }), { name: "Ottoman cushion", materialId: leather, rot: DEPTHWISE, length: I(19), width: I(23) }, [cx, I(13.5), oz]);
    return k.done();
  },
};

// ---------------------------------------------------------------------------
// Wall shelving

type Kit = ReturnType<typeof kit>;

/**
 * A plywood case that hangs on two brackets: sides, top, bottom and back, with
 * either a drop-front lid or a stack of drawers. `x0, y0, z0` is its back
 * bottom left corner.
 */
function hangingCase(k: Kit, kind: "drop-front" | "drawers", x0: Ticks, y0: Ticks, z0: Ticks, w: Ticks, h: Ticks, d: Ticks, plyId: string, bracketXs: Ticks[]) {
  const t = getStock("sheet-ply-3/4").thickness;
  const thin = getStock("sheet-ply-1/4").thickness;
  const half = getStock("sheet-ply-1/2").thickness;
  const label = kind === "drawers" ? "Drawer case" : "Cabinet";
  const opt = (name: string, rot: Mat3, length: Ticks, width: Ticks): Partial<Part> => ({ name, rot, speciesId: plyId, length, width, finishId: "danish-oil" });
  const cz = z0 + thin + (d - thin) / 2;
  const sideL = k.add("sheet-ply-3/4", opt(`${label} side`, SIDE, h, d - thin), [x0 + t / 2, y0 + h / 2, cz]);
  const sideR = k.add("sheet-ply-3/4", opt(`${label} side`, SIDE, h, d - thin), [x0 + w - t / 2, y0 + h / 2, cz]);
  const top = k.add("sheet-ply-3/4", opt(`${label} top`, FLAT, w - 2 * t, d - thin), [x0 + w / 2, y0 + h - t / 2, cz]);
  const bot = k.add("sheet-ply-3/4", opt(`${label} bottom`, FLAT, w - 2 * t, d - thin), [x0 + w / 2, y0 + t / 2, cz]);
  k.add("sheet-ply-1/4", opt(`${label} back`, FACING, h, w), [x0 + w / 2, y0 + h / 2, z0 + thin / 2]);
  for (const s of [sideL, sideR]) {
    k.join(s, top, "screw", true);
    k.join(s, bot, "screw", true);
  }
  const front = z0 + d;
  if (kind === "drop-front") {
    k.add("sheet-ply-3/4", opt("Drop front", FACING, h - I(1 / 8), w - I(1 / 8)), [x0 + w / 2, y0 + h / 2, front + t / 2]);
  } else {
    // Two drawers: a 1/2" plywood box behind a 3/4" front, 1/2" side clearance for slides.
    const n = 2;
    const fh = Math.floor((h - I(1 / 8) * (n - 1)) / n);
    const bw = w - 2 * t - I(1);
    const bd = d - thin - I(1);
    const bh = fh - I(1.5);
    for (let i = 0; i < n; i++) {
      const fy = y0 + i * (fh + I(1 / 8));
      k.add("sheet-ply-3/4", opt("Drawer front", FACING, fh, w - I(1 / 8)), [x0 + w / 2, fy + fh / 2, front + t / 2]);
      const by = fy + I(1) + bh / 2;
      const bz = front - bd / 2;
      const ds = [x0 + t + I(1 / 2) + half / 2, x0 + w - t - I(1 / 2) - half / 2].map((x) => k.add("sheet-ply-1/2", opt("Drawer side", SIDE, bh, bd), [x, by, bz]));
      for (const z of [front - half / 2, front - bd + half / 2]) {
        const e = k.add("sheet-ply-1/2", opt("Drawer end", ON_EDGE_X, bw - 2 * half, bh), [x0 + w / 2, by, z]);
        for (const sd of ds) k.join(sd, e, "screw", true);
      }
      k.add("sheet-ply-1/4", opt("Drawer bottom", FLAT, bw - 2 * half, bd - 2 * half), [x0 + w / 2, by - bh / 2 + I(1 / 2) + thin / 2, bz]);
    }
  }
  for (const x of bracketXs)
    k.made({ kind: "hardware", model: "shelf-bracket" }, { name: `${label} bracket`, materialId: "steel-black", rot: BRACKET, length: d - I(1), width: I(2) }, [x, y0 - I(1), z0 + (d - I(1)) / 2]);
}

const wallUnit: TemplateDef = {
  id: "wall-unit",
  name: "Wall shelving",
  blurb: "Shelves on brackets in slotted wall standards, with angled bookends, a hanging drop-front cabinet and a drawer case.",
  options: [
    { key: "bays", label: "Bays", kind: "count", default: 3, min: 1, max: 6 },
    { key: "bay", label: "Bay width", kind: "length", default: I(32), min: I(20), max: I(40) },
    { key: "height", label: "Standard height", kind: "length", default: I(72), min: I(36), max: I(96) },
    { key: "shelves", label: "Shelves per bay", kind: "count", default: 4, min: 2, max: 8 },
    { key: "wood", label: "Wood", kind: "wood", default: "teak", group: "hardwood" },
  ],
  build(o) {
    const k = kit("Wall shelving");
    const bays = num(o, "bays");
    const bay = num(o, "bay");
    const H = num(o, "height");
    const n = num(o, "shelves");
    const wood = str(o, "wood");
    const bottom = I(8);
    const depth = I(11);
    const t = getStock("board-1x12").thickness;
    const wallGap = I(5 / 8); // standards stand this far off the wall
    for (let i = 0; i <= bays; i++)
      k.made({ kind: "hardware", model: "wall-standard" }, { name: "Wall standard", materialId: "steel-black", rot: UPRIGHT, length: H, width: I(1) }, [i * bay, bottom + H / 2, wallGap / 2]);
    const top = bottom + H - I(4);
    // Shelf spacing lands on whole inches so brackets drop into slots.
    const gap = Math.floor((top - bottom - I(14)) / Math.max(1, n - 1) / 64) * 64;
    const plyId = speciesForStock(getStock("sheet-ply-3/4"), getSpecies(wood)) ?? "birch-ply";
    const inner = (b: number): [Ticks, Ticks] => [b * bay + I(0.5), (b + 1) * bay - I(0.5)];
    for (let b = 0; b < bays; b++) {
      // The last bay holds a drop-front cabinet, the first (when there are two or more) a drawer case.
      const caseKind = b === bays - 1 && n >= 3 ? "drop-front" : b === 0 && bays >= 2 && n >= 3 ? "drawers" : null;
      for (let s = 0; s < n; s++) {
        if (caseKind && s >= n - 2) continue;
        const y = top - s * gap;
        for (const x of inner(b))
          k.made({ kind: "hardware", model: "shelf-bracket" }, { name: "Shelf bracket", materialId: "steel-black", rot: BRACKET, length: I(10), width: I(2) }, [x, y - I(1), wallGap + I(5)]);
        k.add("board-1x12", { name: "Shelf", rot: FLAT, speciesId: wood, length: bay - I(1 / 4), width: depth, finishId: "danish-oil" }, [b * bay + bay / 2, y + t / 2, wallGap + depth / 2]);
        if (s === 1 && b === Math.min(1, bays - 1)) {
          // Angled bookends at both ends of one shelf: tapered toward the front.
          for (const x of [b * bay + I(1.5), b * bay + bay - I(1.5)])
            k.add(
              "board-1x12",
              { name: "Bookend", rot: SIDE, speciesId: wood, length: I(9), width: I(10), finishId: "danish-oil", features: [{ id: newId("cut"), type: "taper", side: "edge2", from: I(3), to: I(9), depthFrom: 0, depthTo: I(4) }] },
              [x, y + t + I(4.5), wallGap + I(5.25)],
            );
        }
      }
      if (caseKind) {
        const cy = top - (n - 1) * gap;
        hangingCase(k, caseKind, b * bay + I(1 / 8), cy, wallGap, bay - I(1 / 4), gap + I(2), I(13), plyId, inner(b));
      }
    }
    return k.done();
  },
};

export const MADE_TEMPLATES: TemplateDef[] = [lampWood, lampClay, loungeWood, slingTube, shellLounge, wallUnit];
