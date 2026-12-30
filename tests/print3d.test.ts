import { beforeAll, describe, expect, it } from "vitest";
import { defaultTurned } from "../src/core/forms";
import { emptyProject, makePart, type Joint, type Part, type Project } from "../src/core/model";
import { buildPrintJob, printerRoom, tidyRatio, type PrintJob, type PrintOptions } from "../src/core/print3d";
import { packPlates, to3mf, toStl, type PrintPart } from "../src/core/printFile";
import { initShapes, manifoldLib } from "../src/core/shape";
import { mergeTemplate, TEMPLATES, templateDefaults } from "../src/core/templates";
import { defaultTools } from "../src/core/tools";
import { inches } from "../src/core/units";
import { EXAMPLES } from "../src/examples";

beforeAll(async () => {
  await initShapes();
});

const A1_MINI: [number, number, number] = [180, 180, 180];
const run = (p: Project, o: Partial<PrintOptions> = {}, ids = p.parts.map((x) => x.id)) => buildPrintJob(p, ids, { mode: "one", scale: "fit", printer: A1_MINI, ...o })!;
const design = (parts: Part[], joints: Joint[] = []): Project => ({ ...emptyProject("Test"), parts, joints });

/** Read back as a solid: throws or reports an error when the surface isn't closed. */
function solidOf(p: PrintPart) {
  const m = manifoldLib()!;
  return new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: p.verts, triVerts: p.tris }));
}
const volume = (j: PrintJob) => j.pieces.filter((p) => !p.peg).reduce((s, p) => s + solidOf(p).volume(), 0);

/** Edges that don't have exactly two triangles once corners in the same place are joined, the way slicers read it. */
function openEdges(p: PrintPart): number {
  const at = new Map<string, number>();
  const id = Array.from({ length: p.verts.length / 3 }, (_, i) => {
    const k = [0, 1, 2].map((j) => p.verts[i * 3 + j].toFixed(4)).join();
    if (!at.has(k)) at.set(k, i);
    return at.get(k)!;
  });
  const edges = new Map<string, number>();
  for (let t = 0; t < p.tris.length; t += 3) {
    const v = [0, 1, 2].map((k) => id[p.tris[t + k]]);
    expect(new Set(v).size, p.name).toBe(3);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [v[k], v[(k + 1) % 3]].sort((x, y) => x - y);
      edges.set(`${a}_${b}`, (edges.get(`${a}_${b}`) ?? 0) + 1);
    }
  }
  return [...edges.values()].filter((n) => n !== 2).length;
}

/** Every piece is closed, on the bed, inside the printer, and clear of the others on its plate. */
function check(job: PrintJob) {
  const boxes: number[][] = [];
  job.pieces.forEach((p, i) => {
    const s = solidOf(p);
    expect(s.status(), p.name).toBe("NoError");
    expect(s.volume(), p.name).toBeGreaterThan(0);
    expect(openEdges(p), p.name).toBe(0);
    const bb = s.boundingBox();
    for (const x of bb.min) expect(Math.abs(x)).toBeLessThan(1e-3);
    const at = job.places[i];
    const [w, d] = at.turned ? [p.size[1], p.size[0]] : p.size;
    expect(at.x + w, p.name).toBeLessThanOrEqual(A1_MINI[0]);
    expect(at.y + d, p.name).toBeLessThanOrEqual(A1_MINI[1]);
    expect(p.size[2], p.name).toBeLessThanOrEqual(A1_MINI[2]);
    for (const b of boxes) if (b[0] === at.plate) expect(at.x >= b[2] || at.x + w <= b[1] || at.y >= b[4] || at.y + d <= b[3], p.name).toBe(true);
    boxes.push([at.plate, at.x, at.x + w, at.y, at.y + d]);
    s.delete();
  });
}

describe("printing a design", () => {
  const designs: [string, () => Project][] = [
    ...EXAMPLES.map((e) => [e.name, e.make] as [string, () => Project]),
    ...TEMPLATES.map((t) => [t.name, () => mergeTemplate(emptyProject(t.name), t.build(templateDefaults(t)), [0, 0, 0]).project] as [string, () => Project]),
  ];
  it.each(designs)("%s prints as one model and as pieces", (_n, make) => {
    const p = make();
    const one = run(p);
    expect(one.failed).toEqual([]);
    expect(one.sections).toBe(0);
    check(one);
    const kit = run(p, { mode: "pieces" });
    expect(kit.pieces).toHaveLength(p.parts.length);
    check(kit);
  });

  it("fuses parts that only touch, and says when some don't", () => {
    const a = makePart("board-2x4", { length: inches(20), pos: [0, 0, 0] });
    const b = makePart("board-2x4", { length: inches(20), pos: [0, inches(1.5), 0] });
    expect(run(design([a, b])).bodies).toBe(1);
    const c = makePart("board-2x4", { length: inches(20), pos: [0, inches(10), 0] });
    expect(run(design([a, b, c])).bodies).toBe(2);
  });

  it("keeps a small part full size, exactly", () => {
    const p = design([makePart("board-2x4", { length: inches(4) })]);
    const job = run(p, { mode: "pieces" });
    expect(job.ratio).toBe(1);
    expect(job.pieces[0].size.map((x) => +x.toFixed(2))).toEqual([101.6, 88.9, 38.1]);
  });

  it("cuts a full-size part into sections with pegs, losing nothing but the peg holes", () => {
    const p = design([makePart("board-2x4", { length: inches(20) })]);
    const job = run(p, { mode: "pieces", scale: 1 });
    expect(job.sections).toBe(3);
    expect(job.pegs).toBe(4);
    check(job);
    const pegHoles = 4 * Math.PI * 9 * 16;
    const whole = 20 * 1.5 * 3.5 * 25.4 ** 3;
    expect(volume(job)).toBeGreaterThan(whole - pegHoles - 1);
    expect(volume(job)).toBeLessThan(whole - pegHoles * 0.97);
  });

  it("cuts a wide panel both ways", () => {
    const p = design([makePart("sheet-ply-3/4", { length: inches(24), width: inches(12) })]);
    const job = run(p, { mode: "pieces", scale: 1 });
    expect(job.sections).toBe(8);
    expect(job.pegs).toBeGreaterThanOrEqual(10);
    check(job);
  });

  it("stands a vase up and sections it full size", () => {
    const form = defaultTurned("clay");
    const p = design([makePart("made", { form, materialId: "stoneware", length: inches(10), width: inches(7) } as Partial<Part>)]);
    const small = run(p, { mode: "pieces", scale: 2 });
    expect(small.pieces[0].size[2]).toBeCloseTo(127, 0);
    check(run(p, { mode: "pieces", scale: 1 }));
  });

  it("flips a table onto its top", () => {
    const p = EXAMPLES[2].make();
    const one = run(p, { scale: 8 });
    const m = solidOf(one.pieces[0]).slice(0.5);
    const b = one.pieces[0].size;
    expect(m.area()).toBeGreaterThan(b[0] * b[1] * 0.8);
  });

  it("prints tenons, and leaves room round them", () => {
    const table = TEMPLATES.find((t) => t.name === "Table")!;
    const p = mergeTemplate(emptyProject("T"), table.build(templateDefaults(table)), [0, 0, 0]).project;
    const j = p.joints.find((x) => x.type === "mortise-tenon")!;
    const [a, b] = [j.a, j.b].map((id) => p.parts.find((x) => x.id === id)!);
    const kit = { ...p, parts: [a, b], joints: [j] };
    const [rail, leg] = run(kit, { mode: "pieces", scale: 10 }).pieces;
    // The rail is longer than its body by the tenon.
    expect(Math.max(...rail.size)).toBeGreaterThan(((a.length / 64) * 25.4) / 10 + 1);
    // The mortise holds more than the tenon that goes in it.
    const plain = run({ ...kit, joints: [] }, { mode: "pieces", scale: 10 }).pieces;
    const tenon = solidOf(rail).volume() - solidOf(plain[0]).volume();
    const mortise = solidOf(plain[1]).volume() - solidOf(leg).volume();
    expect(tenon).toBeGreaterThan(0);
    expect(mortise).toBeGreaterThan(tenon * 1.02);
  });

  it("warns about thin parts and refuses a silly number of sections", () => {
    const p = design([makePart("sheet-ply-1/4", { length: inches(24), width: inches(12) })]);
    expect(run(p, { scale: 12 }).thin).toHaveLength(1);
    expect(run(p, { scale: 2 }).thin).toHaveLength(0);
    expect(run(p, { scale: 0.05 }).tooMany).toBeGreaterThan(400);
  });

  it("prints only the parts asked for", () => {
    const p = EXAMPLES[0].make();
    const job = run(p, { mode: "pieces", scale: 10 }, [p.parts[0].id]);
    expect(job.pieces.map((x) => x.name)).toEqual([p.parts[0].name]);
  });
});

describe("print files", () => {
  it("writes the same model to STL and 3MF without overlaps", () => {
    const job = run(EXAMPLES[1].make(), { mode: "pieces" });
    const stl = toStl(job.pieces, [180, 180]);
    const tris = job.pieces.reduce((s, p) => s + p.tris.length / 3, 0);
    expect(new DataView(stl.buffer).getUint32(80, true)).toBe(tris);
    expect(stl.length).toBe(84 + tris * 50);
    const text = new TextDecoder().decode(to3mf(job.pieces, [180, 180]));
    expect(text.match(/<object /g)).toHaveLength(job.pieces.length);
    expect(text.match(/<triangle /g)).toHaveLength(tris);
    // STL volume (signed, from the triangles) matches the pieces: a quarter turn didn't mirror anything.
    const v = new DataView(stl.buffer);
    let vol = 0;
    for (let t = 0; t < tris; t++) {
      const f = Array.from({ length: 9 }, (_, k) => v.getFloat32(84 + t * 50 + 12 + k * 4, true));
      vol += (f[0] * (f[4] * f[8] - f[5] * f[7]) - f[1] * (f[3] * f[8] - f[5] * f[6]) + f[2] * (f[3] * f[7] - f[4] * f[6])) / 6;
    }
    expect(vol / volume(job)).toBeCloseTo(1, 3);
  });
  it("packs plates and tidies scales", () => {
    expect(packPlates([[170, 170], [20, 20], [100, 10]], [180, 180]).plates).toBe(2);
    expect(packPlates([[50, 170], [50, 170], [50, 170]], [180, 180]).plates).toBe(1);
    expect([0.4, 1.01, 3.21, 8.2, 9].map(tidyRatio)).toEqual([1, 1.1, 3.3, 9, 9]);
    expect(printerRoom(defaultTools()).room.map(Math.round)).toEqual([180, 180, 180]);
  });
});
