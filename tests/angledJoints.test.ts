/**
 * Joints between parts at an angle to each other, and with turned or oval
 * parts: contact from the real shapes (contact.ts), mortises at an angle,
 * and tenons on a board whose end is cut to meet a raked part.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { solidContact } from "../src/core/contact";
import { cutToPart } from "../src/core/fitCut";
import { qFromAxisAngle } from "../src/core/frame";
import type { Mat3 } from "../src/core/geometry";
import { cutSpec, jointGeometry, jointIssues, partContact, partFeatures, tenonGeometry } from "../src/core/joints";
import { SCREWS } from "../src/core/hardware";
import { madePart, UPRIGHT } from "../src/core/madeEdit";
import { localSize, makePart, partMatrix, type Joint, type Part } from "../src/core/model";
import { buildPlan } from "../src/core/plan";
import { buildSolid, initShapes } from "../src/core/shape";
import { defaultTools } from "../src/core/tools";
import { rotateParts } from "../src/core/transform";
import { inches } from "../src/core/units";
import { emptyProject } from "../src/core/model";

beforeAll(async () => {
  await initShapes();
});

/** Length along X, width up (Y), thickness along Z: a rail on edge. */
const ON_EDGE: Mat3 = [1, 0, 0, 0, 0, -1, 0, 1, 0];

const joint = (type: Joint["type"], a: Part, b: Part, extra: Partial<Joint> = {}): Joint => ({
  id: "j",
  type,
  a: a.id,
  b: b.id,
  screwId: type === "dowel" ? SCREWS.find((x) => x.kind === "dowel" && x.diameter === inches(1 / 4))!.id : "",
  count: type === "dowel" ? 2 : 0,
  modifiesParts: true,
  ...extra,
});

/** A 2x2 leg standing up at the origin, and a 1x4 rail on edge running off its +X face, raked `deg` and cut to meet it. */
function rakedRail(deg: number) {
  const leg = makePart("board-2x2", { name: "Leg", length: inches(20), rot: UPRIGHT, pos: [0, 0, 0] });
  // The rail starts inside the leg, so it can be trimmed back to its face after turning.
  let rail = makePart("board-1x4", { name: "Rail", length: inches(20), rot: ON_EDGE, pos: [inches(1), inches(8), inches(0.375)] });
  rail = rotateParts([rail], qFromAxisAngle([0, 0, 1], deg), [inches(1.5), inches(9.75), inches(0.75)])[0];
  rail = cutToPart(rail, leg, "butt");
  return { leg, rail };
}

/** World solids of the parts with their joint cuts (and tenons, for parts that carry them). */
function solids(parts: Part[], joints: Joint[]) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  return parts.map((p) => {
    const spec = cutSpec(p, joints, byId);
    const s = buildSolid(spec.dims, spec.features, [], p.form)!;
    // A tenon at End 1 makes the part start before its own box.
    let add1 = 0;
    for (const j of joints) {
      const t = j.type === "mortise-tenon" && j.a === p.id ? tenonGeometry(p, byId.get(j.b)!, j) : null;
      if (t?.end === "end1") add1 = Math.max(add1, t.spec.length);
    }
    const local = add1 ? s.translate([-add1 / 64, 0, 0]) : s;
    const out = local.transform(partMatrix(p) as any);
    if (local !== s) local.delete();
    s.delete();
    return out;
  });
}

describe("parts at an angle", () => {
  it("finds where a raked rail's cut end meets an upright leg", () => {
    const { leg, rail } = rakedRail(6);
    const s = solidContact(rail, leg);
    expect(s).toBeTruthy();
    // On the rail's end, both ways round.
    expect(partContact(rail, leg)).toBeTruthy();
    expect(jointGeometry(leg, rail)).toBeTruthy();
    const g = jointGeometry(rail, leg)!;
    expect(g.contact.area).toBeGreaterThan(inches(0.7) * inches(3));
    // The leg is 1-1/2" deep past the joint line, give or take the slope.
    expect(g.biteDepth).toBeGreaterThan(inches(1.4));
    expect(g.biteDepth).toBeLessThan(inches(1.7));
  });

  it("doesn't join parts that only come near each other", () => {
    const { leg, rail } = rakedRail(6);
    const away = { ...rail, pos: [rail.pos[0] + inches(0.5), rail.pos[1], rail.pos[2]] as Part["pos"] };
    expect(jointGeometry(away, leg)).toBeNull();
    expect(jointGeometry(leg, away)).toBeNull();
  });

  it("cuts a mortise at an angle for a tenon on the raked rail", () => {
    const { leg, rail } = rakedRail(6);
    const j = joint("mortise-tenon", rail, leg);
    const t = tenonGeometry(rail, leg, j)!;
    expect(t).toBeTruthy();
    expect(t.toB).toBeTruthy();
    const byId = new Map([leg, rail].map((p) => [p.id, p]));
    expect(jointIssues(j, byId)).toEqual([]);
    const cuts = partFeatures(leg, [j], byId).filter((f) => f.id === "joint:j");
    expect(cuts).toHaveLength(1);
    const m = cuts[0];
    expect(m.type).toBe("part-cut");
    if (m.type !== "part-cut") return;
    expect(m.tenon?.angle).toBe(6);
    // The mortise comes out of the leg; the rail's tenon fills it without running into the leg.
    const [sLeg, sRail] = solids([leg, rail], [j]);
    const plain = buildSolid(localSize(leg))!;
    expect(sLeg.volume()).toBeLessThan(plain.volume() - 0.5);
    const both = sLeg.intersect(sRail);
    expect(both.volume()).toBeLessThan(0.01);
    // The tenon is part of the rail, joined along its whole root.
    expect(sRail.decompose().length).toBe(1);
    for (const x of [sLeg, sRail, plain, both]) x.delete();
  });

  it("keeps the shoulder's angle and the tenon when a trimmed rail gets one", () => {
    const { leg, rail } = rakedRail(6);
    const j = joint("mortise-tenon", rail, leg);
    const byId = new Map([leg, rail].map((p) => [p.id, p]));
    const spec = cutSpec(rail, [j], byId);
    const t = tenonGeometry(rail, leg, j)!;
    expect(spec.dims[0]).toBe(localSize(rail)[0] + t.spec.length);
    const body = buildSolid(localSize(rail), rail.features)!.volume();
    const withTenon = buildSolid(spec.dims, spec.features)!.volume();
    const [, T, W] = localSize(rail);
    const tenon = (t.spec.length * t.spec.thickness * (W - 2 * t.spec.shoulder)) / 64 ** 3;
    // The body keeps its angled end; the tenon (and a sliver of root) is added.
    expect(withTenon).toBeGreaterThan(body + tenon * 0.99);
    const root = (t.root * t.spec.thickness * (W - 2 * t.spec.shoulder)) / 64 ** 3;
    expect(withTenon).toBeLessThan(body + tenon + root);
    expect(T).toBeGreaterThan(0);
  });

  it("plans the angled mortise and the tenon", () => {
    const { leg, rail } = rakedRail(6);
    const j = joint("mortise-tenon", rail, leg);
    const plan = buildPlan({ ...emptyProject(), parts: [leg, rail], joints: [j] }, defaultTools());
    const legOps = plan.cutList.find((g) => g.parts[0].id === leg.id)!.ops.map((o) => o.label);
    expect(legOps.some((l) => /Mortise for the tenon on Rail.*6° off square/.test(l))).toBe(true);
    expect(plan.warnings.filter((w) => w.startsWith("Joint"))).toEqual([]);
  });
});

describe("oval and turned parts", () => {
  /** An oval leg standing up, and a board rail square to it touching its widest side. */
  function ovalLeg() {
    const o = madePart("oval", "walnut");
    const leg = makePart("board-1x4", { ...o, name: "Oval leg", pos: [0, 0, 0] } as Partial<Part>);
    const [L, T, W] = localSize(leg);
    expect([L, T, W]).toEqual([inches(12), inches(1), inches(2)]);
    // Upright: length up, thickness along X, width along Z.
    // It starts 1/4" into the leg, to be trimmed back to it.
    const rail = makePart("board-1x4", { name: "Rail", length: inches(10), rot: ON_EDGE, pos: [T - inches(0.25), inches(4), inches(0.625)] });
    return { leg, rail };
  }

  /** The rail raked 5° about the middle of its end, and trimmed back to the leg. */
  const raked = (rail: Part, leg: Part) => cutToPart(rotateParts([rail], qFromAxisAngle([0, 0, 1], 5), [inches(1), inches(5.75), inches(1)])[0], leg, "butt");

  it("joins a board to an oval leg it touches, even raked", () => {
    const { leg, rail } = ovalLeg();
    // Square to each other: box contact (the leg's widest point touches the rail's end).
    const square = cutToPart(rail, leg, "butt");
    expect(jointGeometry(square, leg)).toBeTruthy();
    const r = raked(rail, leg);
    const g = jointGeometry(r, leg)!;
    expect(g).toBeTruthy();
    // The oval is about 1" deep where the rail meets it.
    expect(g.biteDepth).toBeGreaterThan(inches(0.9));
    expect(g.biteDepth).toBeLessThan(inches(1.1));
    const byId = new Map([leg, r].map((p) => [p.id, p]));
    expect(jointIssues(joint("dowel", r, leg), byId)).toEqual([]);
  });

  it("puts a mortise in an oval leg, and the plan says how to cut it", () => {
    const { leg, rail } = ovalLeg();
    const r = raked(rail, leg);
    const j = joint("mortise-tenon", r, leg, { tenon: { length: inches(0.5), thickness: inches(0.25), shoulder: inches(0.5) } });
    const byId = new Map([leg, r].map((p) => [p.id, p]));
    expect(tenonGeometry(r, leg, j)).toBeTruthy();
    expect(jointIssues(j, byId)).toEqual([]);
    // Too long a tenon comes out the far side.
    const long = { ...j, tenon: { length: inches(1.25), thickness: inches(0.25), shoulder: inches(0.5) } };
    expect(jointIssues(long, byId).join(" ")).toMatch(/far side|runs off/);
    // The oval leg can't carry the tenon itself.
    expect(jointIssues(joint("mortise-tenon", leg, r), byId)[0]).toMatch(/can't take a cut tenon/);
    const plan = buildPlan({ ...emptyProject(), parts: [leg, r], joints: [j] }, defaultTools());
    const made = plan.made.find((g) => g.parts[0].id === leg.id)!;
    expect(made.ops.some((o) => /Mortise for the tenon on Rail/.test(o.label))).toBe(true);
  });

  it("copes a rail to an oval leg's curve, and its tenon survives the cope", () => {
    const { leg, rail } = ovalLeg();
    const coped = cutToPart(rail, leg, "notch");
    const f = coped.features!.find((x) => x.type === "part-cut")!;
    expect(f.type === "part-cut" && f.form).toBeTruthy();
    // It fits the oval: no wood left inside the leg, and more kept than a square notch around its box.
    const [sLeg, sRail] = solids([leg, coped], []);
    const both = sLeg.intersect(sRail);
    expect(both.volume()).toBeLessThan(0.002);
    const boxy = buildSolid(localSize(rail), [{ ...f, form: undefined } as typeof f])!;
    expect(sRail.volume()).toBeGreaterThan(boxy.volume() + 0.02);
    // A tenon on the coped end: the cope shapes the shoulders, not the tenon.
    const j = joint("mortise-tenon", coped, leg, { tenon: { length: inches(0.5), thickness: inches(0.25), shoulder: inches(0.5) } });
    const byId = new Map([leg, coped].map((p) => [p.id, p]));
    expect(jointIssues(j, byId)).toEqual([]);
    const spec = cutSpec(coped, [j], byId);
    const withTenon = buildSolid(spec.dims, spec.features)!;
    expect(withTenon.volume()).toBeGreaterThan(sRail.volume() + 0.25 * 0.5 * 2.5 * 0.99);
    const [sLeg2, sRail2] = solids([leg, coped], [j]);
    const both2 = sLeg2.intersect(sRail2);
    expect(both2.volume()).toBeLessThan(0.01);
    // One piece: the tenon's root reaches back to the coped shoulder.
    expect(sRail2.decompose().length).toBe(1);
    for (const x of [sLeg, sRail, both, boxy, withTenon, sLeg2, sRail2, both2]) x.delete();
  });
});

describe("mirroring parts at an angle", () => {
  it("mirrors a raked, tapered oval leg and its coped rail as true mirror images", async () => {
    const { mirrorParts } = await import("../src/store");
    const o = madePart("oval", "walnut");
    // Taper the oval: narrow at the foot, wide at the top.
    const form = { ...(o.form as any), profile: [{ x: 0, r: inches(0.625) }, { x: inches(12), r: inches(1) }] };
    let leg = makePart("board-1x4", { ...o, form, name: "Leg", pos: [0, 0, 0] } as Partial<Part>);
    leg = rotateParts([leg], qFromAxisAngle([1, 0, 0], 8), [inches(0.5), inches(6), inches(1)])[0];
    let rail = makePart("board-1x4", { name: "Rail", length: inches(10), rot: ON_EDGE, pos: [inches(0.75), inches(4), inches(0.625)] });
    rail = rotateParts([rail], qFromAxisAngle([0, 0, 1], 5), [inches(1), inches(5.75), inches(1)])[0];
    rail = cutToPart(rail, leg, "notch");
    const [ml, mr] = mirrorParts([leg, rail], 0, [inches(14), 0, 0]);
    const world = (p: Part) => buildSolid(localSize(p), p.features ?? [], [], p.form)!.transform(partMatrix(p) as any);
    // The mirrored leg is the original reflected across X = 14".
    const reflect = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 28, 0, 0, 1];
    const a = world(leg).transform(reflect as any);
    const b = world(ml);
    const diff = a.subtract(b).volume() + b.subtract(a).volume();
    expect(diff).toBeLessThan(0.2);
    // The rail still fits the leg as it did.
    const before = world(rail).intersect(world(leg)).volume();
    const after = world(mr).intersect(world(ml)).volume();
    expect(after).toBeLessThan(before + 0.01);
    const ra = world(rail).transform(reflect as any);
    const rb = world(mr);
    expect(ra.subtract(rb).volume() + rb.subtract(ra).volume()).toBeLessThan(0.2);
  });
});
