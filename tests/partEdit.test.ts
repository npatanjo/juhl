/** The part editor: sketches on a face become cuts, and cuts copy to matching parts mirrored to fit. */
import { beforeAll, describe, expect, it } from "vitest";
import { faceFrame, type Taper } from "../src/core/features";
import type { Vec3 } from "../src/core/geometry";
import { localSize, makePart, partWorldBox, type Part } from "../src/core/model";
import { area, copyCuts, matchingParts, mirrorAxesFor, placeCut, placeNames, sketchCut, snapOnFace } from "../src/core/partEdit";
import { initShapes } from "../src/core/shape";
import { overlapVolume, worldSolid } from "../src/core/snapping";
import { TEMPLATES, templateDefaults } from "../src/core/templates";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";

beforeAll(async () => {
  await initShapes();
});

let n = 0;
const nid = () => `t${++n}`;

describe("sketching on a face", () => {
  const board = makePart("board-1x6", { length: inches(24) });
  const d = localSize(board);
  const fr = faceFrame("face1", d);

  it("a rectangle inside the face is a pocket (mortise)", () => {
    const f = sketchCut("rect", "face1", [{ u: 256, v: 64 }, { u: 128, v: 160 }], inches(1 / 2), false, d, "x");
    expect(f).toMatchObject({ type: "mortise", face: "face1", u: 128, v: 64, du: 128, dv: 96, depth: 32 });
  });

  it("a rectangle running off an edge is a sketch cut that reaches past the edge", () => {
    const f = sketchCut("rect", "face1", [{ u: 0, v: 0 }, { u: 128, v: 96 }], 0, true, d, "x");
    expect(f?.type).toBe("profile");
    if (f?.type !== "profile") return;
    expect(f.through).toBe(true);
    expect(f.depth).toBe(fr.maxDepth);
    expect(Math.min(...f.points.map((p) => p.u))).toBeLessThan(0);
    expect(Math.min(...f.points.map((p) => p.v))).toBeLessThan(0);
    // The side inside the face stays where it was drawn.
    expect(Math.max(...f.points.map((p) => p.u))).toBe(128);
  });

  it("a circle is a drilled hole, its size from the radius drawn", () => {
    const f = sketchCut("circle", "face1", [{ u: 640, v: 160 }, { u: 652, v: 160 }], 0, true, d, "x");
    expect(f).toMatchObject({ type: "hole", u: 640, v: 160, diameter: 24, through: true });
  });

  it("lines make a sketch cut; a curve rounds every point", () => {
    const tri = [{ u: 0, v: 0 }, { u: 200, v: 0 }, { u: 0, v: 200 }];
    const line = sketchCut("line", "face1", tri, inches(1 / 4), false, d, "x");
    expect(line).toMatchObject({ type: "profile", depth: 16, through: false });
    const curve = sketchCut("curve", "face1", tri, inches(1 / 4), false, d, "x");
    expect(curve?.type === "profile" && curve.points.every((p) => p.round)).toBe(true);
  });

  it("too small or too few points makes no cut", () => {
    expect(sketchCut("rect", "face1", [{ u: 10, v: 10 }, { u: 12, v: 40 }], 16, false, d, "x")).toBeNull();
    expect(sketchCut("line", "face1", [{ u: 0, v: 0 }, { u: 100, v: 0 }], 16, false, d, "x")).toBeNull();
    expect(sketchCut("line", "face1", [{ u: 0, v: 0 }, { u: 100, v: 0 }, { u: 200, v: 0 }], 16, false, d, "x")).toBeNull();
    expect(area([{ u: 0, v: 0 }, { u: 10, v: 0 }, { u: 0, v: 10 }])).toBe(50);
  });

  it("depth never goes past the far side", () => {
    const f = sketchCut("rect", "face1", [{ u: 64, v: 64 }, { u: 128, v: 128 }], inches(5), false, d, "x");
    expect(f?.type === "mortise" && f.depth).toBe(fr.maxDepth);
  });

  it("points snap to edges, the middle and points drawn, else to the grid", () => {
    expect(snapOnFace({ u: 3, v: 101 }, fr, 4, 6)).toEqual({ at: { u: 0, v: 100 }, label: "Edge" });
    expect(snapOnFace({ u: fr.su / 2 + 2, v: 51 }, fr, 4, 6)).toEqual({ at: { u: fr.su / 2, v: 52 }, label: "Middle" });
    expect(snapOnFace({ u: 301, v: 77 }, fr, 4, 6, [{ u: 299, v: 10 }])).toEqual({ at: { u: 299, v: 76 }, label: "In line" });
    expect(snapOnFace({ u: 301, v: 77 }, fr, 4, 1)).toEqual({ at: { u: 300, v: 76 } });
  });
});

describe("placing a cut where you click", () => {
  const board = makePart("board-1x6", { length: inches(24) });
  const d = localSize(board);

  it("a hole goes right where you click, through", () => {
    const f = placeCut("hole", "face1", { u: 333, v: 101 }, d, "x");
    expect(f).toMatchObject({ type: "hole", face: "face1", u: 332, v: 100, depth: d[1] });
  });

  it("a dado is centered on the click; an angled end goes on the nearer end", () => {
    const dado = placeCut("dado", "face1", { u: inches(6), v: 50 }, d, "x");
    expect(dado.type === "dado" && dado.at + dado.width / 2).toBe(inches(6));
    expect(placeCut("end-cut", "face1", { u: inches(2), v: 50 }, d, "x")).toMatchObject({ end: "end1" });
    expect(placeCut("end-cut", "face1", { u: inches(20), v: 50 }, d, "x")).toMatchObject({ end: "end2" });
    expect(placeCut("end-cut", "end1", { u: 10, v: 10 }, d, "x")).toMatchObject({ end: "end1" });
  });

  it("a notch on a wide face goes on the nearest side, centered on the click, and stays on the part", () => {
    const n1 = placeCut("notch", "face1", { u: inches(12), v: d[2] - 8 }, d, "x");
    expect(n1).toMatchObject({ side: "edge2", face: "face1" });
    expect(n1.type === "notch" && n1.at + n1.length / 2).toBe(inches(12));
    const n2 = placeCut("notch", "face1", { u: 4, v: 4 }, d, "x");
    expect(n2.type === "notch" && n2.at).toBe(0);
  });

  it("a taper is thinnest at the end nearer the click", () => {
    const low = placeCut("taper", "edge2", { u: inches(2), v: 10 }, d, "x");
    expect(low).toMatchObject({ side: "edge2", from: 0, depthTo: 0 });
    expect(low.type === "taper" && low.depthFrom).toBeGreaterThan(0);
    const high = placeCut("taper", "face1", { u: inches(22), v: 10 }, d, "x");
    expect(high).toMatchObject({ side: "face1", to: d[0], depthFrom: 0 });
  });

  it("a groove runs along the clicked spot; a curved cut stays inside the side", () => {
    const g = placeCut("groove", "face2", { u: 10, v: 120 }, d, "x");
    expect(g.type === "groove" && g.face === "face2" && g.at + g.width / 2).toBe(120);
    const a = placeCut("arc", "edge1", { u: 8, v: 10 }, d, "x");
    expect(a.type === "arc" && a.side === "edge1" && a.from).toBe(0);
  });
});

describe("copying cuts to matching parts", () => {
  /** The table template's four legs, all cut from the same stock at the same size. */
  const table = () => {
    const t = TEMPLATES.find((x) => x.id === "table")!;
    useStore.getState().newProject();
    useStore.getState().insertTemplate(t.build(templateDefaults(t)));
    const project = useStore.getState().project;
    const legs = project.parts.filter((p) => p.name.startsWith("Leg"));
    return { project, legs };
  };

  it("finds the other legs and nothing else", () => {
    const { project, legs } = table();
    expect(legs).toHaveLength(4);
    const m = matchingParts(project, legs[0].id).map((p) => p.id);
    expect(m.sort()).toEqual(legs.slice(1).map((p) => p.id).sort());
  });

  it("tells the legs apart by where they stand", () => {
    const { legs } = table();
    const names = [...placeNames(legs).values()].sort();
    expect(names).toEqual(["back left", "back right", "front left", "front right"]);
  });

  it("mirrors a taper so each leg is the mirror image of the first, seen from the middle", () => {
    const { project, legs } = table();
    const [first] = legs;
    // Taper the two faces of the first leg that face the middle of the table.
    const others = legs.slice(1);
    const tapers: Taper[] = ["edge1", "edge2", "face1", "face2"].map((side, i) => ({
      id: `tp${i}`,
      type: "taper",
      side: side as Taper["side"],
      from: inches(8),
      to: first.length,
      depthFrom: 0,
      depthTo: inches(1 / 2),
    }));
    // Pick the two sides facing in by trying each and keeping the ones whose cut is near the middle.
    const mid = center(legs);
    const inward = tapers.filter((t) => {
      const cut = worldSolid({ ...first, features: [t] }, [t])!;
      const whole = worldSolid({ ...first, features: [] }, [])!;
      const gone = whole.subtract(cut);
      const b = gone.boundingBox();
      const c = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
      const fc = boxCenter(first);
      const toward = [0, 2].every((i) => Math.abs(c[i] - mid[i] / 64) <= Math.abs(fc[i] / 64 - mid[i] / 64) + 1e-6);
      [cut, whole, gone].forEach((s) => s.delete());
      return toward;
    });
    expect(inward).toHaveLength(2);
    const src: Part = { ...first, features: inward };
    const start = { ...project, parts: project.parts.map((p) => (p.id === first.id ? src : p)) };
    const { project: out, asIs } = copyCuts(start, first.id, others.map((p) => p.id), "match", nid);
    expect(asIs).toEqual([]);
    const midIn = center([src, ...others]).map((x) => x / 64) as Vec3;
    for (const o of others) {
      const got = out.parts.find((p) => p.id === o.id)!;
      expect(got.features).toHaveLength(2);
      // The copy must be the source mirrored across the middle on the sides where they differ.
      const a = worldSolid(src, src.features!)!;
      const flip = [0, 2].filter((i) => Math.sign(boxCenter(src)[i] / 64 - midIn[i]) !== Math.sign(boxCenter(o)[i] / 64 - midIn[i]));
      let m = a.translate([-midIn[0], -midIn[1], -midIn[2]]);
      for (const i of flip) {
        const nrm: Vec3 = [0, 0, 0];
        nrm[i] = 1;
        m = m.mirror(nrm);
      }
      m = m.translate(midIn);
      const b = worldSolid(got, got.features!)!;
      const common = overlapVolume(m, b);
      expect(Math.abs(m.volume() - common)).toBeLessThan(1e-3);
      expect(Math.abs(b.volume() - common)).toBeLessThan(1e-3);
      [a, m, b].forEach((s) => s.delete());
    }
  });

  it("'same' copies the cuts as they are; fitted cuts on the target stay", () => {
    const { project, legs } = table();
    const [a, b] = legs;
    const hole = { id: "h", type: "hole" as const, face: "face1" as const, u: 64, v: 56, diameter: 24, depth: 32, through: false };
    const fit = { id: "pc", type: "part-cut" as const, mode: "butt" as const, to: "x", toName: "X", normal: [1, 0, 0] as Vec3, offset: 0 };
    const start = {
      ...project,
      parts: project.parts.map((p) => (p.id === a.id ? { ...p, features: [hole] } : p.id === b.id ? { ...p, features: [fit] } : p)),
    };
    const { project: out } = copyCuts(start, a.id, [b.id], "same", nid);
    const got = out.parts.find((p) => p.id === b.id)!;
    expect(got.features?.map((f) => f.type)).toEqual(["hole", "part-cut"]);
    expect(got.features?.[0]).toMatchObject({ face: "face1", u: 64, v: 56 });
    expect(got.features?.[0].id).not.toBe("h");
  });

  it("a part turned a quarter turn differently can't be mirrored to match, and says so", () => {
    const a = makePart("board-1x4", { length: inches(10), pos: [0, 0, 0] });
    const b = makePart("board-1x4", { length: inches(10), pos: [inches(20), 0, 0], rot: [0, 0, -1, 0, 1, 0, 1, 0, 0] });
    expect(mirrorAxesFor(a, b, [inches(15), 0, 0])).toBeNull();
  });
});

function boxCenter(p: Part): Vec3 {
  const b = partWorldBox(p);
  return [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2) as Vec3;
}

function center(parts: Part[]): Vec3 {
  const cs = parts.map(boxCenter);
  return [0, 1, 2].map((i) => (Math.min(...cs.map((c) => c[i])) + Math.max(...cs.map((c) => c[i]))) / 2) as Vec3;
}

describe("the part editor in the store", () => {
  const st = () => useStore.getState();
  const table = () => {
    const t = TEMPLATES.find((x) => x.id === "table")!;
    st().newProject();
    st().insertTemplate(t.build(templateDefaults(t)));
    return st().project.parts.find((p) => p.name.startsWith("Leg"))!;
  };

  it("shows only the part, picks it alone inside its assembly, and puts the view back after", () => {
    const leg = table();
    st().editPart(leg.id);
    expect(st().editing?.partId).toBe(leg.id);
    expect(st().isolated).toEqual([leg.id]);
    expect(st().selection).toEqual([leg.id]);
    expect(st().openGroup).toBe(leg.group);
    st().setEditTool("chamfer");
    expect(st().edgeRound).toBe(true);
    expect(st().edgeShape).toBe("chamfer");
    st().setEditTool("rect");
    expect(st().edgeRound).toBe(false);
    st().leaveEditor();
    expect(st().editing).toBeNull();
    expect(st().isolated).toBeNull();
    expect(st().openGroup).toBeNull();
  });

  it("opening or starting another design closes the editor", () => {
    const leg = table();
    st().editPart(leg.id);
    st().newProject();
    expect(st().editing).toBeNull();
    expect(st().edgeRound).toBe(false);
  });

  it("placing a cut is one undo step and picks the new cut", () => {
    const leg = table();
    st().editPart(leg.id);
    const before = st().past.length;
    st().placeCutAt(leg.id, "hole", "face1", { u: 300, v: 50 });
    expect(st().past.length).toBe(before + 1);
    const f = st().project.parts.find((p) => p.id === leg.id)!.features!.at(-1)!;
    expect(st().selectedFeature).toEqual({ partId: leg.id, featureId: f.id });
    st().undo();
    expect(st().project.parts.find((p) => p.id === leg.id)!.features ?? []).toHaveLength(0);
  });
});
