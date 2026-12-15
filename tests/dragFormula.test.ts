/** Dragging a size that follows a formula: it lets go of the formula and stays where you drag it. */
import { beforeEach, describe, expect, it } from "vitest";
import { resizePart } from "../src/core/reshape";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";

const st = () => useStore.getState();

describe("dragging a size driven by a formula", () => {
  beforeEach(() => st().newProject());

  it("follows the pointer on every move instead of jumping back to the formula", () => {
    st().addParam("TopL", inches(30));
    st().addPart("board-1x4", { length: inches(30) });
    const id = st().selection[0];
    expect(st().setPartExpr(id, "length", "TopL")).toBeNull();
    const start = st().project.parts.find((p) => p.id === id)!;
    expect(start.exprs?.length).toBe("TopL");
    st().beginDrag();
    for (const L of [31, 32, 33, 34]) {
      // Each move rebuilds the part from its starting copy, as the handles do.
      const next = resizePart(start, 0, true, inches(L));
      st().dragUpdate((p) => ({ ...p, parts: p.parts.map((x) => (x.id === id ? next : x)) }));
      const now = st().project.parts.find((p) => p.id === id)!;
      expect(now.length).toBe(inches(L));
      expect(now.exprs?.length).toBeUndefined();
    }
    st().endDrag();
    st().undo();
    const back = st().project.parts.find((p) => p.id === id)!;
    expect(back.length).toBe(inches(30));
    expect(back.exprs?.length).toBe("TopL");
  });
});
