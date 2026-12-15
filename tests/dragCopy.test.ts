/** Dragging a copy (Ctrl/⌘ while starting a drag) and aiming the view. */
import { beforeEach, describe, expect, it } from "vitest";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";

const st = () => useStore.getState();

describe("drag a copy", () => {
  beforeEach(() => st().newProject());

  it("puts copies on top of the selection and selects them, as one undo step", () => {
    st().addPart("board-1x4", { length: inches(10) });
    const orig = st().selection[0];
    const undoBefore = st().past.length;
    st().beginDrag();
    const ids = st().copySelectionInPlace();
    expect(ids).toHaveLength(1);
    expect(ids[0]).not.toBe(orig);
    expect(st().selection).toEqual(ids);
    const copy = st().project.parts.find((p) => p.id === ids[0])!;
    const o = st().project.parts.find((p) => p.id === orig)!;
    expect(copy.pos).toEqual(o.pos);
    st().endDrag();
    expect(st().project.parts).toHaveLength(2);
    expect(st().past.length).toBe(undoBefore + 1);
    st().undo();
    expect(st().project.parts).toHaveLength(1);
  });

  it("cancelling the drag takes the copies away again", () => {
    st().addPart("board-1x4", { length: inches(10) });
    st().beginDrag();
    st().copySelectionInPlace();
    st().cancelDrag();
    expect(st().project.parts).toHaveLength(1);
  });
});

describe("aiming the view", () => {
  beforeEach(() => st().newProject());

  it("a direction switches to the 3D view; zooming to parts keeps the view", () => {
    st().setView("top");
    expect(st().view).toBe("2d");
    expect(st().flat.id).toBe("top");
    st().aimView({ ids: ["x"] });
    expect(st().view).toBe("2d");
    expect(st().viewAim).toEqual({ ids: ["x"], keepDir: true });
    st().aimView({ dir: [0, 0, 1] });
    expect(st().view).toBe("3d");
    expect(st().viewAim?.dir).toEqual([0, 0, 1]);
  });

  it("looks straight at a part's face in 2D, named for the face, framing that part", () => {
    st().addPart("board-1x4", { length: inches(10) });
    const id = st().selection[0];
    const n = st().viewNonce;
    // The board lies along x, thickness up: its top face points up.
    st().lookAtFace(id, [0, 1, 0], [0, 1, 0]);
    expect(st().view).toBe("2d");
    expect(st().flat.id).toBe("face");
    expect(st().flat.partId).toBe(id);
    expect(st().flat.label).toMatch(/Face/);
    expect(st().flat.up).toEqual([0, 0, -1]);
    expect(st().viewAim).toEqual({ ids: [id], keepDir: true });
    expect(st().viewNonce).toBe(n + 1);
    // Turning keeps the zoom and place.
    st().setFlat(st().flat, true);
    expect(st().viewAim).toMatchObject({ keepFrame: true });
  });
});
