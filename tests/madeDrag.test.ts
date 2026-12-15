/**
 * Made parts while dragging (the cylinder that "shot up"), and flattened
 * (oval) turned pieces: their size, solid, plan and blank.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { cleanForm, formDims, nativeSize, ovalRatio, type TurnedForm } from "../src/core/forms";
import { kindOf } from "../src/core/made";
import { dragShapeDot, madePart } from "../src/core/madeEdit";
import { emptyProject, localSize, partWorldBox, type Part } from "../src/core/model";
import { buildPlan } from "../src/core/plan";
import { resizePart } from "../src/core/reshape";
import { initShapes, solidVolume } from "../src/core/shape";
import { defaultTools } from "../src/core/tools";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";

beforeAll(async () => {
  await initShapes();
});

function addCylinder(extra: Partial<Part> = {}): Part {
  const st = useStore.getState();
  st.newProject();
  st.addPart("made", { ...madePart("cylinder", "walnut"), ...extra });
  return useStore.getState().project.parts[0];
}
const cur = (id: string) => useStore.getState().project.parts.find((p) => p.id === id)!;
const replace = (next: Part) => (p: ReturnType<typeof useStore.getState>["project"]) => ({ ...p, parts: p.parts.map((x) => (x.id === next.id ? next : x)) });

describe("dragging a cylinder", () => {
  it("pulling its end keeps the new length when a move lands on the same size as the last", () => {
    const c = addCylinder();
    const st = useStore.getState();
    st.beginDrag();
    // Two pointer moves that snap to the same size, as the resize dot does: each built from the start.
    st.dragUpdate(replace(resizePart(c, 0, true, c.length + 48)));
    st.dragUpdate(replace(resizePart(c, 0, true, c.length + 48)));
    expect(cur(c.id).length).toBe(c.length + 48);
    st.dragUpdate(replace(resizePart(c, 0, true, c.length + 52)));
    st.dragUpdate(replace(resizePart(c, 0, true, c.length + 52)));
    useStore.getState().endDrag();
    expect(cur(c.id).length).toBe(c.length + 52);
    // The shape stretched with it.
    const f = cur(c.id).form as TurnedForm;
    expect(Math.max(...f.profile.map((q) => q.x))).toBe(c.length + 52);
  });

  it("dragging the bottom dot up shortens it from the bottom without the part flying up", () => {
    const c = addCylinder();
    const st = useStore.getState();
    st.beginDrag();
    const d = localSize(c);
    // Ten pointer moves, the dot a little higher each time.
    for (let k = 1; k <= 10; k++) st.dragUpdate(replace(dragShapeDot(c, 0, [k * 8, d[1] / 2 + inches(1), d[2] / 2], [1, 0], false)));
    useStore.getState().endDrag();
    const after = cur(c.id);
    expect(after.length).toBe(c.length - 80);
    // The top hasn't moved; the bottom came up 80 ticks, no more.
    expect(partWorldBox(after).max[1]).toBe(partWorldBox(c).max[1]);
    expect(partWorldBox(after).min[1]).toBe(partWorldBox(c).min[1] + 80);
  });
});

describe("flattened (oval) pieces", () => {
  const oval = (): TurnedForm => ({ kind: "turned", profile: [{ x: 0, r: inches(1) }, { x: inches(12), r: inches(1) }], flat: 500 });

  it("are half as thick as wide, and their solid is an elliptical cylinder", () => {
    const f = oval();
    expect(ovalRatio(f)).toBe(0.5);
    expect(nativeSize(f)).toEqual([inches(12), inches(1), inches(2)]);
    expect(formDims(f, inches(12), inches(2))).toEqual([inches(12), inches(1), inches(2)]);
    const v = solidVolume([inches(12), inches(1), inches(2)], [], [], f)!;
    // Within the faceting of the round.
    expect(Math.abs(v - Math.PI * 1 * 0.5 * 12) / (Math.PI * 6)).toBeLessThan(0.005);
  });

  it("keep their flattening through a file", () => {
    expect(cleanForm(oval())).toEqual(oval());
    expect((cleanForm({ ...oval(), flat: 1200 }) as TurnedForm).flat).toBeUndefined();
  });

  it("are shaped by hand from a board, not turned", () => {
    const st = useStore.getState();
    st.newProject();
    st.addPart("made", { ...madePart("cylinder", "walnut"), form: oval(), width: inches(2), length: inches(12) });
    const part = useStore.getState().project.parts[0];
    expect(kindOf(part as Part & { form: TurnedForm })).toBe("shaped-wood");
    const plan = buildPlan({ ...emptyProject(), parts: [part] }, defaultTools());
    const g = plan.made[0];
    expect(g.kind).toBe("shaped-wood");
    expect(g.blank!.mode).toBe("shaped");
    expect(g.blank!.thick).toBeGreaterThanOrEqual(inches(1));
    expect(g.blank!.stock.thickness).toBeGreaterThanOrEqual(inches(1));
    expect(g.ops.some((o) => /Shape the oval/.test(o.label))).toBe(true);
    expect(g.ops.every((o) => o.status === "ok")).toBe(true);
    // Its blank joins the lumber list.
    expect(plan.boards.some((b) => b.boards.some((x) => x.cuts.some((c) => c.name.includes("blank"))))).toBe(true);
  });
});
