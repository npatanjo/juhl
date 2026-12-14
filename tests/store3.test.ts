import { beforeEach, describe, expect, it } from "vitest";
import { partWorldBox } from "../src/core/model";
import { TEMPLATES, templateDefaults } from "../src/core/templates";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";

const st = () => useStore.getState();
const part = (id: string) => st().project.parts.find((p) => p.id === id)!;

describe("named sizes and formulas", () => {
  beforeEach(() => st().newProject());

  it("a part follows a named size, and stops when edited directly", () => {
    st().addParam("Span", inches(20));
    st().addPart("board-1x4", { length: inches(10) });
    const id = st().selection[0];
    expect(st().setPartExpr(id, "length", "Span - 1/2")).toBeNull();
    expect(part(id).length).toBe(inches(19.5));
    const span = st().project.params![0];
    st().updateParam(span.id, { value: inches(30) });
    expect(part(id).length).toBe(inches(29.5));
    // Typing a plain number unlinks it.
    st().setPartExpr(id, "length", "12");
    expect(part(id).length).toBe(inches(12));
    expect(part(id).exprs).toBeUndefined();
  });

  it("dragging a size drops that field's formula", () => {
    st().addParam("Span", inches(20));
    st().addPart("board-1x4", { length: inches(10) });
    const id = st().selection[0];
    st().setPartExpr(id, "length", "Span");
    st().beginDrag();
    st().dragUpdate((p) => ({ ...p, parts: p.parts.map((x) => (x.id === id ? { ...x, length: inches(15) } : x)) }));
    st().endDrag();
    expect(part(id).length).toBe(inches(15));
    expect(part(id).exprs?.length).toBeUndefined();
  });

  it("rejects bad formulas and renames everywhere", () => {
    st().addParam("Height", inches(30));
    st().addPart("board-1x4", { length: inches(10) });
    const id = st().selection[0];
    expect(st().setPartExpr(id, "length", "Height +")).not.toBeNull();
    expect(st().setPartExpr(id, "length", "Nope * 2")).not.toBeNull();
    st().setPartExpr(id, "length", "Height/2");
    const h = st().project.params![0];
    expect(st().updateParam(h.id, { name: "Tall" })).toBeNull();
    expect(part(id).exprs?.length).toBe("Tall/2");
    // Removing a size that's in use freezes the part at its value.
    st().removeParam(h.id);
    expect(part(id).length).toBe(inches(15));
    expect(part(id).exprs).toBeUndefined();
  });
});

describe("sketches", () => {
  beforeEach(() => st().newProject());

  it("opens the sketch editor for a new sketch, and cancelling leaves no trace", () => {
    st().addPart("board-1x8", { length: inches(20) });
    const id = st().selection[0];
    const before = st().past.length;
    st().addFeature(id, "profile");
    const d = st().dialog;
    expect(d?.kind).toBe("sketch");
    if (d?.kind !== "sketch") return;
    expect(d.isNew).toBe(true);
    st().discardNewFeature(d.partId, d.featureId);
    expect(part(id).features ?? []).toHaveLength(0);
    expect(st().past.length).toBe(before);
  });
});

describe("assemblies, arrays and templates", () => {
  beforeEach(() => st().newProject());

  it("groups parts; clicking one selects the group; ungroup undoes it", () => {
    st().addPart("board-1x4", { length: inches(10) });
    const a = st().selection[0];
    st().addPart("board-1x4", { length: inches(10) });
    const b = st().selection[0];
    st().selectMany([a, b]);
    const g = st().makeAssembly("Box")!;
    expect(st().project.assemblies).toEqual([{ id: g, name: "Box" }]);
    st().select(null);
    st().select(a);
    expect(new Set(st().selection)).toEqual(new Set([a, b]));
    // Inside an open assembly, a click picks one part.
    st().setViewOption({ openGroup: g });
    st().select(a);
    expect(st().selection).toEqual([a]);
    st().selectAssembly(g);
    st().ungroupSelection();
    expect(st().project.assemblies ?? []).toHaveLength(0);
    expect(part(a).group).toBeUndefined();
  });

  it("makes a row of copies with the spacing asked for", () => {
    st().addPart("board-1x4", { length: inches(10), pos: [0, 0, 0] });
    st().arraySelection(0, 4, inches(12));
    const xs = st().project.parts.map((p) => partWorldBox(p).min[0]).sort((x, y) => x - y);
    expect(xs).toEqual([0, 12, 24, 36].map(inches));
    expect(st().selection).toHaveLength(4);
    st().alignSelection(2, "max");
    st().distributeSelection(0);
    expect(st().project.parts.map((p) => partWorldBox(p).min[0]).sort((x, y) => x - y)).toEqual([0, 12, 24, 36].map(inches));
  });

  it("inserts a template beside the design as one assembly, in one undo step", () => {
    st().addPart("board-1x4", { length: inches(10) });
    const t = TEMPLATES.find((x) => x.id === "bookcase")!;
    const before = st().past.length;
    st().insertTemplate(t.build(templateDefaults(t)));
    expect(st().past.length).toBe(before + 1);
    const added = st().project.parts.filter((p) => p.group);
    expect(added.length).toBeGreaterThan(5);
    expect(new Set(st().selection)).toEqual(new Set(added.map((p) => p.id)));
    // It sits to the right of the board that was there.
    expect(Math.min(...added.map((p) => partWorldBox(p).min[0]))).toBeGreaterThan(inches(10));
    // Its sizes drive it: widen the bookcase.
    const w = st().project.params!.find((x) => x.name === "Width")!;
    const right = added.find((p) => p.name === "Right side")!;
    const x0 = partWorldBox(right).min[0];
    st().updateParam(w.id, { value: w.value + inches(6) });
    expect(partWorldBox(part(right.id)).min[0]).toBe(x0 + inches(6));
    st().undo();
    st().undo();
    expect(st().project.parts).toHaveLength(1);
  });
});
