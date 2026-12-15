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
import { cutToPart, type FitMode } from "./fitCut";
import { flatFor } from "./forms/turned";
import { defaultTenon, jointGeometry, jointIssues, recommendCount, recommendScrew } from "./joints";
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
  const pairs: { a: string; b: string; type: JointType; glue?: boolean; screwId?: string }[] = [];
  const at = (id: string) => parts.findIndex((p) => p.id === id);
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
    /** Cut `a` to fit `b` (Trim to meet, or Notch around: a coped end on a turned or oval part). */
    fit(a: Part, b: Part, mode: FitMode): Part {
      const i = at(a.id);
      const cut = cutToPart(parts[i], parts[at(b.id)], mode);
      parts[i] = cut;
      return cut;
    },
    /** Join two parts. `screwId` picks the fastener (a hinge, say) instead of the usual one. */
    join(a: Part, b: Part, type: JointType, glue = false, screwId?: string) {
      pairs.push({ a: a.id, b: b.id, type, glue, screwId });
    },
    done(): TemplateResult {
      const joints: Joint[] = [];
      const byId = new Map(parts.map((p) => [p.id, p]));
      for (const { a: ai, b: bi, type, glue, screwId } of pairs) {
        const a = byId.get(ai)!;
        const b = byId.get(bi)!;
        if (type === "mortise-tenon") {
          const tenon = jointGeometry(a, b) && defaultTenon(a, b);
          if (tenon) joints.push({ id: newId("joint"), type, a: a.id, b: b.id, screwId: "", count: 0, modifiesParts: true, glue: true, tenon });
          continue;
        }
        // Fasten from A's side if that works, else from B's (at an angle the contact may only show one way).
        const none = type === "glue" || type === "weld";
        const tries = ([[a, b], [b, a]] as const).flatMap(([x, y]) => {
          const g = jointGeometry(x, y);
          if (!g) return [];
          const j: Joint = { id: newId("joint"), type, a: x.id, b: y.id, ...(glue ? { glue: true } : {}), screwId: none ? "" : (screwId ?? recommendScrew(g, type).id), count: none ? 0 : recommendCount(g, type), modifiesParts: false };
          return [j];
        });
        const ok = tries.find((j) => !jointIssues(j, byId).length) ?? tries[0];
        if (ok) joints.push(ok);
      }
      return { name, params: [], parts: toOrigin(parts), joints };
    },
  };
}

/**
 * A straight member from `p0` to `p1` in a side (y, z) plane at `x`: its
 * center, length and tilt about X. `along` is the part's length direction
 * before tilting: "up" (Y) or "front" (Z).
 */
function member(x: number, p0: [number, number], p1: [number, number], along: "up" | "front") {
  const dy = p1[0] - p0[0];
  const dz = p1[1] - p0[1];
  const length = Math.hypot(dy, dz);
  // A tilt of +deg about X swings +Y toward +Z and +Z toward -Y.
  const deg = along === "up" ? (Math.atan2(dz, dy) * 180) / Math.PI : (-Math.atan2(dy, dz) * 180) / Math.PI;
  return { center: [I(x), I((p0[0] + p1[0]) / 2), I((p0[1] + p1[1]) / 2)] as Vec3, length: I(length), tilt: { axis: X, deg } };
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
    // The stem stands on the flare's neck; the lamp kit's threaded pipe runs down through all three.
    const stemBottom = I(2.4 + 6);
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
  blurb: "Oval-section legs and arms, raked side rails coped round the legs with mortise and tenon, a slatted seat and back, and loose cushions.",
  options: [
    { key: "width", label: "Width", kind: "length", default: I(29), min: I(24), max: I(36) },
    { key: "wood", label: "Wood", kind: "wood", default: "walnut", group: "hardwood" },
  ],
  build(o) {
    const k = kit("Lounge chair");
    const W = num(o, "width") / 64;
    const wood = str(o, "wood");
    const fin = { speciesId: wood, finishId: "danish-oil" };
    // Side frames: (y, z) in inches, front toward +z. Legs and arms are oval, rails are boards.
    const backLeg = { foot: [0, 1] as [number, number], top: [24.2, 6.6] as [number, number] };
    const frontLeg = { foot: [0, 28.5] as [number, number], top: [22.6, 27.7] as [number, number] };
    const arm = { back: [24.55, 4.6] as [number, number], front: [22.75, 29.4] as [number, number] };
    const rail = { back: [8.2, 2.9] as [number, number], front: [10.6, 28.2] as [number, number] };
    // Legs and rails are 1-1/4" across, centered on the same line.
    const legX = 0.625;
    const oval = (len: number, ends: number, mid: number, thick: number) =>
      turned([pp(0, ends, true), pp(len * 0.55, mid), pp(len, mid * 0.98, true)], { flat: flatFor(I(thick), I(mid * 2)) });
    const armForm = (len: number) =>
      turned([pp(0, 0.8, true), pp(len * 0.2, 1.125), pp(len * 0.75, 1.0), pp(len, 0.92, true)], { flat: flatFor(I(1.25), I(2.25)) });
    const sides = [legX, W - legX].map((x) => {
      const bl = member(x, backLeg.foot, backLeg.top, "up");
      const fl = member(x, frontLeg.foot, frontLeg.top, "up");
      const am = member(x, arm.back, arm.front, "front");
      const rm = member(x, rail.back, rail.front, "front");
      const back = k.made(oval(bl.length / 64, 0.62, 0.875, 1.25), { name: "Back leg", rot: SIDE, ...fin }, bl.center, bl.tilt);
      const front = k.made(oval(fl.length / 64, 0.65, 0.875, 1.25), { name: "Front leg", rot: SIDE, ...fin }, fl.center, fl.tilt);
      const a = k.made(armForm(am.length / 64), { name: "Arm", rot: DEPTHWISE, ...fin }, am.center, am.tilt);
      const r = k.add("board-6/4x4", { name: "Side rail", rot: ON_EDGE_Z, length: rm.length, ...fin }, rm.center, rm.tilt);
      // Leg tops coped to the arm's underside, the rail's ends coped round the legs.
      const b2 = k.fit(back, a, "notch");
      const f2 = k.fit(front, a, "notch");
      let r2 = k.fit(r, b2, "notch");
      r2 = k.fit(r2, f2, "notch");
      k.join(r2, b2, "mortise-tenon");
      k.join(r2, f2, "mortise-tenon");
      k.join(b2, a, "dowel");
      k.join(f2, a, "dowel");
      return r2;
    });
    // Seat: two cross rails between the side rails, sloped like the seat, with slats screwed on top.
    // The seat line runs along the rails' tops, rising 2" over 22" toward the front.
    const inner = W - 2 * 1.25;
    const rise = Math.atan2(2, 22);
    const slope = (-rise * 180) / Math.PI;
    const seat = (z: number, d: number): Vec3 => {
      const y = 11.25 + (z - 26.4) * Math.tan(rise);
      return [0, I(y + d * Math.cos(rise)), I(z - d * Math.sin(rise))];
    };
    const crossRail = (name: string, z: number) => {
      const c = seat(z, -1.25);
      const p = k.add("board-5/4x4", { name, rot: ON_EDGE_X, length: I(inner), width: I(2.5), ...fin }, [I(W / 2), c[1], c[2]], { axis: X, deg: slope });
      for (const s of sides) k.join(p, s, "dowel");
      return p;
    };
    const seatFront = crossRail("Seat front rail", 26.4);
    const seatBack = crossRail("Seat back rail", 5.9);
    const n = 5;
    const gap = (inner - n * 2.5) / (n + 1);
    for (let i = 0; i < n; i++) {
      const x = 1.25 + gap + i * (2.5 + gap) + 1.25;
      const c = seat(16.15, 0.375);
      const slat = k.add("board-1x3", { name: "Seat slat", rot: DEPTHWISE, length: I(22.2), width: I(2.5), ...fin }, [I(x), c[1], c[2]], { axis: X, deg: slope });
      k.join(slat, seatFront, "screw");
      k.join(slat, seatBack, "screw");
    }
    // Back: stiles against the side rails, raked 16 degrees, with two rails and three slats between them.
    const rake = 16;
    const up = (s: number): [number, number] => [6.75 + s * Math.cos((rake * Math.PI) / 180), 4.0 - s * Math.sin((rake * Math.PI) / 180)];
    const out = (s: number, d: number): Vec3 => {
      const [y, z] = up(s);
      return [0, I(y + d * Math.sin((rake * Math.PI) / 180)), I(z + d * Math.cos((rake * Math.PI) / 180))];
    };
    const tiltBack = { axis: X, deg: -rake };
    const stileL = 24;
    const stiles = [1.75, W - 1.75].map((x, i) => {
      const c = out(stileL / 2, 0);
      const st = k.add("board-5/4x4", { name: "Back stile", rot: SIDE, length: I(stileL), width: I(2.25), ...fin }, [I(x), c[1], c[2]], tiltBack);
      k.join(sides[i], st, "dowel");
      return st;
    });
    const between = W - 2 * 2.25;
    const backRail = (name: string, s: number, w: number) => {
      const c = out(s, 0);
      const p = k.add("board-5/4x4", { name, rot: ON_EDGE_X, length: I(between), width: I(w), ...fin }, [I(W / 2), c[1], c[2]], tiltBack);
      for (const st of stiles) k.join(p, st, "dowel");
      return p;
    };
    const lower = backRail("Back lower rail", 7.25, 2.5);
    const upper = backRail("Back top rail", 21.5, 3);
    const slatFrom = 7.25 + 1.25;
    const slatTo = 21.5 - 1.5;
    for (const dx of [-6.5, 0, 6.5]) {
      const c = out((slatFrom + slatTo) / 2, 0);
      const sl = k.add("board-1x2", { name: "Back slat", rot: FACING, length: I(slatTo - slatFrom), ...fin }, [I(W / 2 + dx), c[1], c[2]], tiltBack);
      k.join(sl, lower, "dowel");
      k.join(sl, upper, "dowel");
    }
    // Cushions rest on the slats and lean on the back.
    const fabric = "tweed-chartreuse";
    const sc = seat(16.9, 0.75 + 2.25);
    k.made(cushion(4.5, { crown: I(1 / 2), style: "boxed", piping: true }), { name: "Seat cushion", materialId: fabric, rot: DEPTHWISE, length: I(21), width: I(inner - 0.25) }, [I(W / 2), sc[1], sc[2]], { axis: X, deg: slope });
    const bc = out(17, 0.5 + 2);
    k.made(cushion(4, { crown: I(1 / 2), style: "boxed", piping: true, foam: "lux" }), { name: "Back cushion", materialId: fabric, rot: STANDING, length: I(20), width: I(between - 0.25) }, [I(W / 2), bc[1], bc[2]], tiltBack);
    return k.done();
  },
};

const slingTube: TemplateDef = {
  id: "sling-tube",
  name: "Sling chair, tube frame",
  blurb: "Two bent steel tube sides welded to three cross tubes, with leather slings for the seat and back and leather sleeves on the arms.",
  options: [{ key: "width", label: "Width", kind: "length", default: I(28), min: I(22), max: I(34) }],
  build(o) {
    const k = kit("Sling chair");
    const W = num(o, "width") / 64;
    const od = 7 / 8;
    const r = od / 2;
    const tube = (path: number[][], closed = false): TubeForm => ({ kind: "tube", od: I(od), wall: I(1 / 16), bend: I(1.75), path: path.map((p) => p.map((v) => I(v)) as Vec3), ...(closed ? { closed: true } : {}) });
    const metal = { materialId: "chrome" };
    // Each side is one tube, (y, z) along its centerline: from the top of the back down its rake,
    // straight down to the floor, forward along the floor, up the front post and back along the
    // arm, ending against the back post (welded there).
    const rake = [5.5 / 20, 1] as const; // the back leans 5-1/2" over 20"
    const backAt = (y: number) => 4 + ((y - 12) * -rake[0]) / rake[1];
    const side = [
      [32, backAt(32)],
      [12, 4],
      [r, 4],
      [r, 27],
      [22, 27],
      [22, backAt(22) + r],
    ];
    const sides = [r, W - r].map((x) => {
      const f = tube(side.map(([y, z]) => [0, y, z]));
      const n = nativeSize(f);
      // The tube's box: centered across, and from its lowest to highest point.
      const ys = side.map((p) => p[0]);
      const zs = side.map((p) => p[1]);
      const c: Vec3 = [I(x), I((Math.min(...ys) + Math.max(...ys)) / 2), I((Math.min(...zs) + Math.max(...zs)) / 2)];
      return k.made(f, { name: "Side frame", ...metal, length: n[0], width: n[2] }, c);
    });
    // Cross tubes run between the sides' centerlines, so their ends sit in the side tubes (coped and welded).
    const cross = (name: string, y: number, z: number) => {
      const t = k.made(tube([[0, 0, 0], [W - 2 * r, 0, 0]]), { name, ...metal }, [I(W / 2), I(y), I(z)]);
      for (const s of sides) k.join(t, s, "weld");
      return t;
    };
    const seatFront = 15.5;
    const seatBack = 11.5;
    cross("Seat front tube", seatFront, 27);
    cross("Seat back tube", seatBack, 4);
    cross("Back top tube", 30.5, backAt(30.5));
    // Leather slings wrap round the cross tubes; sleeves wrap the arms.
    const leather = "leather-saddle";
    const t = 3 / 16;
    const slingW = W - 2 * od - 0.5;
    // Seat: over the front and back tubes, sagging between them.
    const y0 = seatBack + r + t / 2;
    const y1 = seatFront + r + t / 2;
    const sag = 1.5;
    const seatCurve = [
      [0, 0],
      [11.5, (y1 - y0) / 2 - sag],
      [23, y1 - y0],
    ];
    const cys = seatCurve.map((p) => p[1]);
    const seatSling: BentForm = { kind: "bent", curve: seatCurve.map(([x, y]) => ({ x: I(x), y: I(y) })), thick: I(t) };
    k.made(seatSling, { name: "Seat sling", materialId: leather, rot: DEPTHWISE, width: I(slingW) }, [I(W / 2), I(y0 + (Math.min(...cys) + Math.max(...cys)) / 2), I(15.5)]);
    // Back: in front of the back posts, from the seat's back tube to the top tube, sagging back.
    const a = Math.atan2(5.5, 20);
    const top: [number, number] = [30.5, backAt(30.5)];
    const L = Math.hypot(top[0] - seatBack, top[1] - 4);
    const backSling: BentForm = { kind: "bent", curve: [{ x: 0, y: 0 }, { x: I(L / 2), y: I(-1.2) }, { x: I(L), y: 0 }], thick: I(t) };
    const off = r + t / 2 - 0.6; // out from the tubes' centers to the box's middle
    const bc: Vec3 = [I(W / 2), I((seatBack + top[0]) / 2 + off * Math.sin(a)), I((4 + top[1]) / 2 + off * Math.cos(a))];
    k.made(backSling, { name: "Back sling", materialId: leather, rot: STANDING, width: I(slingW) }, bc, { axis: X, deg: (-a * 180) / Math.PI });
    for (const x of [r, W - r]) {
      const sleeve: BentForm = { kind: "bent", curve: [{ x: 0, y: 0 }, { x: I(22), y: 0 }], thick: I(t) };
      k.made(sleeve, { name: "Arm sleeve", materialId: leather, rot: DEPTHWISE, width: I(2.5) }, [I(x), I(22 + r + t / 2), I(15.25)]);
    }
    return k.done();
  },
};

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
    // 3/4" shells: thick enough for the base's screws and the dowels between shells.
    const base = k.made({ kind: "hardware", model: "swivel-base", arms: 5 }, { name: "Swivel base", materialId: "chrome", rot: UPRIGHT, length: I(9), width: I(27) }, up(cx, 0, I(16), I(9)));
    const seatShell = k.made(bent("seat", 3 / 4), { name: "Seat shell", speciesId: wood, rot: DEPTHWISE, width: I(26), finishId: "danish-oil" }, [cx, I(11), I(17)], { axis: X, deg: -6 });
    k.join(base, seatShell, "screw");
    k.made(cushion(4, { tufts: [2, 2], crown: I(3 / 4), piping: false }), { name: "Seat cushion", materialId: leather, rot: DEPTHWISE, length: I(21), width: I(25) }, [cx, I(14.5), I(17.5)], { axis: X, deg: -6 });
    const backShell = k.made(bent("back", 3 / 4), { name: "Back shell", speciesId: wood, rot: STANDING, width: I(26), finishId: "danish-oil" }, [cx, I(24), I(5.5)], { axis: X, deg: -22 });
    // Shell to shell: glued dowels into the edges, hidden under the cushions.
    k.join(backShell, seatShell, "dowel");
    k.made(cushion(4, { tufts: [2, 2], crown: I(3 / 4), piping: false, foam: "lux" }), { name: "Back cushion", materialId: leather, rot: STANDING, length: I(20), width: I(25) }, [cx, I(24.5), I(8.5)], { axis: X, deg: -22 });
    const head = k.made(bent("arc", 3 / 4), { name: "Head shell", speciesId: wood, rot: STANDING, length: I(11), width: I(22), finishId: "danish-oil" }, [cx, I(40), I(0.5)], { axis: X, deg: -16 });
    k.join(head, backShell, "dowel");
    k.made(cushion(3.5, { tufts: [1, 2], crown: I(1 / 2), piping: false, foam: "lux" }), { name: "Head cushion", materialId: leather, rot: STANDING, length: I(10), width: I(21) }, [cx, I(40), I(3.6)], { axis: X, deg: -16 });
    for (const x of [I(1.5), W - I(1.5)]) k.made(cushion(3, { style: "bun", crown: 0, piping: false }), { name: "Arm pad", materialId: leather, rot: DEPTHWISE, length: I(14), width: I(3.5) }, [x, I(20), I(18)], { axis: X, deg: -3 });
    // Ottoman in front.
    const oz = I(46);
    const ob = k.made({ kind: "hardware", model: "swivel-base", arms: 4 }, { name: "Ottoman base", materialId: "chrome", rot: UPRIGHT, length: I(9), width: I(22) }, up(cx, 0, oz, I(9)));
    const os = k.made(bent("arc", 3 / 4), { name: "Ottoman shell", speciesId: wood, rot: DEPTHWISE, length: I(20), width: I(24), finishId: "danish-oil" }, [cx, I(10), oz]);
    k.join(ob, os, "screw");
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
  const back = k.add("sheet-ply-1/4", opt(`${label} back`, FACING, h, w), [x0 + w / 2, y0 + h / 2, z0 + thin / 2]);
  for (const s of [sideL, sideR]) {
    k.join(s, top, "screw", true);
    k.join(s, bot, "screw", true);
  }
  for (const s of [sideL, sideR, top, bot]) k.join(back, s, "screw");
  const front = z0 + d;
  if (kind === "drop-front") {
    // Hinged along its bottom edge on flap hinges, so it opens down into a desk.
    const lid = k.add("sheet-ply-3/4", opt("Drop front", FACING, h - I(1 / 8), w - I(1 / 8)), [x0 + w / 2, y0 + h / 2, front + t / 2]);
    k.join(lid, bot, "hinge", false, "hinge-cup-flap");
  } else {
    // Two drawers: a 1/2" plywood box on a 1/4" bottom, behind a 3/4" front, with 1/2" each side for slides.
    const n = 2;
    const fh = Math.floor((h - I(1 / 8) * (n - 1)) / n);
    const bw = w - 2 * t - I(1);
    const bd = d - thin - I(1);
    // Each box gets an equal share of the opening, 1/4" clear above and below.
    const slot = Math.floor((h - 2 * t) / n);
    const bh = slot - I(1 / 2) - thin;
    for (let i = 0; i < n; i++) {
      const fy = y0 + i * (fh + I(1 / 8));
      const df = k.add("sheet-ply-3/4", opt("Drawer front", FACING, fh, w - I(1 / 8)), [x0 + w / 2, fy + fh / 2, front + t / 2]);
      const by = y0 + t + i * slot + I(1 / 4) + thin + bh / 2;
      const bz = front - bd / 2;
      const ds = [x0 + t + I(1 / 2) + half / 2, x0 + w - t - I(1 / 2) - half / 2].map((x) => k.add("sheet-ply-1/2", opt("Drawer side", SIDE, bh, bd), [x, by, bz]));
      const ends = [front - half / 2, front - bd + half / 2].map((z) => {
        const e = k.add("sheet-ply-1/2", opt("Drawer end", ON_EDGE_X, bw - 2 * half, bh), [x0 + w / 2, by, z]);
        for (const sd of ds) k.join(sd, e, "screw", true);
        return e;
      });
      // The bottom is glued and screwed up into the sides and ends; the front is screwed on from inside.
      const bottom = k.add("sheet-ply-1/4", opt("Drawer bottom", FLAT, bw, bd), [x0 + w / 2, by - bh / 2 - thin / 2, bz]);
      for (const p of [...ds, ...ends]) k.join(bottom, p, "screw", true);
      k.join(ends[0], df, "screw");
    }
  }
  for (const x of bracketXs) {
    const br = k.made({ kind: "hardware", model: "shelf-bracket" }, { name: `${label} bracket`, materialId: "steel-black", rot: BRACKET, length: d - I(1), width: I(2) }, [x, y0 - I(1), z0 + (d - I(1)) / 2]);
    k.join(br, bot, "screw");
  }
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
        const brackets = inner(b).map((x) =>
          k.made({ kind: "hardware", model: "shelf-bracket" }, { name: "Shelf bracket", materialId: "steel-black", rot: BRACKET, length: I(10), width: I(2) }, [x, y - I(1), wallGap + I(5)]),
        );
        const shelf = k.add("board-1x12", { name: "Shelf", rot: FLAT, speciesId: wood, length: bay - I(1 / 4), width: depth, finishId: "danish-oil" }, [b * bay + bay / 2, y + t / 2, wallGap + depth / 2]);
        // Short screws up through each bracket keep the shelf from sliding off.
        for (const br of brackets) k.join(br, shelf, "screw");
        if (s === 1 && b === Math.min(1, bays - 1)) {
          // Angled bookends at both ends of one shelf: tapered toward the front.
          for (const x of [b * bay + I(1.5), b * bay + bay - I(1.5)]) {
            const end = k.add(
              "board-1x12",
              { name: "Bookend", rot: SIDE, speciesId: wood, length: I(9), width: I(10), finishId: "danish-oil", features: [{ id: newId("cut"), type: "taper", side: "edge2", from: I(3), to: I(9), depthFrom: 0, depthTo: I(4) }] },
              [x, y + t + I(4.5), wallGap + I(5.25)],
            );
            k.join(shelf, end, "screw");
          }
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
