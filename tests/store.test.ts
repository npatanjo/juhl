import { beforeEach, describe, expect, it } from "vitest";
import { useStore } from "../src/store";
import { partBox, partSize } from "../src/core/model";
import { inches } from "../src/core/units";

const st = () => useStore.getState();

describe("editing", () => {
  beforeEach(() => st().newProject());

  it("adds, rotates in place, and undoes", () => {
    st().addPart("board-2x4", { length: inches(30) });
    const id = st().selection[0];
    st().rotateSelection(2); // stand it up
    const p = st().project.parts[0];
    expect(p.id).toBe(id);
    expect(partSize(p)).toEqual([inches(1.5), inches(30), inches(3.5)]);
    expect(p.pos).toEqual([0, 0, 0]);
    st().undo();
    expect(partSize(st().project.parts[0])).toEqual([inches(30), inches(1.5), inches(3.5)]);
    st().undo();
    expect(st().project.parts).toHaveLength(0);
    st().redo();
    expect(st().project.parts).toHaveLength(1);
  });

  it("places new parts beside existing ones", () => {
    st().addPart("board-2x4", { length: inches(30) });
    st().addPart("board-2x4", { length: inches(30) });
    const [a, b] = st().project.parts;
    expect(b.pos[0]).toBeGreaterThan(partBox(a).max[0]);
  });

  it("duplicates with joints and mirrors a group", () => {
    st().addPart("board-1x4", { length: inches(12), pos: [0, 0, 0] });
    const a = st().selection[0];
    st().addPart("board-1x4", { length: inches(12), pos: [0, inches(0.75), 0] });
    const b = st().selection[0];
    useStore.setState({ selection: [a, b] });
    expect(st().addJoint("screw")).not.toBeNull();
    st().duplicateSelection();
    expect(st().project.parts).toHaveLength(4);
    expect(st().project.joints).toHaveLength(2);
    useStore.setState({ selection: [a, b] });
    st().mirrorSelection(1);
    const pa = st().project.parts.find((p) => p.id === a)!;
    expect(pa.pos[1]).toBe(inches(0.75));
  });

  it("screws through the thinner part", () => {
    // a 2x4 standing up under a 1x6 lying flat
    st().addPart("board-1x6", { length: inches(12), pos: [0, inches(10), 0] });
    const top = st().selection[0];
    st().addPart("board-2x4", { length: inches(10), pos: [0, 0, 0] });
    const leg = st().selection[0];
    st().rotateSelection(2);
    useStore.setState({ selection: [leg, top] });
    st().addJoint("screw");
    const j = st().project.joints[0];
    expect(j.a).toBe(top);
    expect(j.b).toBe(leg);
  });

  it("deleting a part removes its joints", () => {
    st().addPart("board-1x4", { length: inches(12), pos: [0, 0, 0] });
    const a = st().selection[0];
    st().addPart("board-1x4", { length: inches(12), pos: [0, inches(0.75), 0] });
    const b = st().selection[0];
    useStore.setState({ selection: [a, b] });
    st().addJoint("screw");
    useStore.setState({ selection: [a] });
    st().deleteSelection();
    expect(st().project.joints).toHaveLength(0);
  });
});
