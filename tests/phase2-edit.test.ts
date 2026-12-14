import { beforeEach, describe, expect, it } from "vitest";
import { useStore } from "../src/store";
import { jointCuts, jointGeometry, jointIssues, partContact, screwPlacements } from "../src/core/joints";
import { partBox, partWorldBox, type Part } from "../src/core/model";
import { qToAngles } from "../src/core/frame";
import { quarterTurn } from "../src/core/geometry";
import { inches } from "../src/core/units";

const st = () => useStore.getState();
const part = (id: string) => st().project.parts.find((p) => p.id === id)!;
const byId = () => new Map(st().project.parts.map((p) => [p.id, p] as [string, Part]));

function stacked() {
  st().addPart("board-1x4", { length: inches(12), pos: [0, 0, 0] });
  const a = st().selection[0];
  st().addPart("board-1x4", { length: inches(12), pos: [0, inches(0.75), 0] });
  const b = st().selection[0];
  return [a, b];
}

describe("free rotation", () => {
  beforeEach(() => st().newProject());

  it("turns a part to any angle and back", () => {
    st().addPart("board-2x4", { length: inches(30), pos: [0, 0, 0] });
    const id = st().selection[0];
    st().rotateSelectionBy(1, 30);
    expect(qToAngles(part(id).frame!)).toEqual({ turn: 30, tilt: 0, lean: 0 });
    expect(partWorldBox(part(id)).min[1]).toBeCloseTo(0, 6); // still on the floor
    st().rotateSelectionBy(1, -30);
    expect(part(id).frame).toBeUndefined();
  });

  it("three 30° turns make an exact quarter turn", () => {
    st().addPart("board-2x4", { length: inches(30), pos: [0, 0, 0] });
    const id = st().selection[0];
    st().rotateSelectionBy(1, 30);
    st().rotateSelectionBy(1, 30);
    st().rotateSelectionBy(1, 30);
    expect(part(id).frame).toBeUndefined();
    expect(Number.isInteger(part(id).pos[0])).toBe(true);
  });

  it("keeps a screwed group together at an angle", () => {
    const [a, b] = stacked();
    useStore.setState({ selection: [a, b] });
    st().addJoint("screw");
    st().rotateSelectionBy(1, 17);
    st().rotateSelectionBy(0, 8);
    const pa = part(a);
    const pb = part(b);
    expect(pa.frame).toEqual(pb.frame);
    // exact in their shared frame: still face to face
    expect(partBox(pb).min[1] - partBox(pa).max[1]).toBe(0);
    const j = st().project.joints[0];
    expect(jointIssues(j, byId())).toEqual([]);
    // screws are drawn in the world, at an angle
    const s = screwPlacements(j, part(j.a), part(j.b));
    expect(s.length).toBe(j.count);
    expect(Math.abs(s[0].dir[1])).toBeLessThan(1);
  });

  it("finds contact between parts at different angles", () => {
    // A flat board, and a board on top of it turned 30° about the vertical.
    st().addPart("board-1x6", { length: inches(24), pos: [0, 0, 0] });
    const a = st().selection[0];
    st().addPart("board-1x6", { length: inches(24), pos: [0, inches(0.75), 0] });
    const b = st().selection[0];
    st().rotateSelectionBy(1, 30);
    const c = partContact(part(a), part(b));
    expect(c).not.toBeNull();
    expect(c!.axis).toBe(1);
    expect(jointGeometry(part(a), part(b))!.biteDepth).toBe(inches(0.75));
  });

  it("sets typed angles about the part's center", () => {
    st().addPart("board-2x4", { length: inches(30), pos: [inches(10), 0, inches(10)] });
    const id = st().selection[0];
    const before = partWorldBox(part(id));
    st().setPartFrame(id, [0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)]); // 30° turn
    const after = partWorldBox(part(id));
    for (const i of [0, 2]) expect((after.min[i] + after.max[i]) / 2).toBeCloseTo((before.min[i] + before.max[i]) / 2, -1);
  });
});

describe("mirroring and cuts", () => {
  beforeEach(() => st().newProject());

  it("mirrors a part's cuts", () => {
    st().addPart("board-2x4", { length: inches(30), pos: [0, 0, 0] });
    const id = st().selection[0];
    st().addFeature(id, "taper");
    const before = part(id).features![0];
    expect(before.type === "taper" && before.side).toBe("edge2");
    st().mirrorSelection(2); // front to back
    const after = part(id).features![0];
    // A mirror is a flip plus a half turn: the taper's edge stays visually mirrored.
    expect(after.type).toBe("taper");
    expect(partWorldBox(part(id)).min).toEqual([0, 0, 0]);
    expect(part(id).rot).not.toEqual(quarterTurn(1)); // a half turn, not a quarter
  });

  it("adds, edits and removes cuts with undo", () => {
    st().addPart("board-1x6", { length: inches(30), pos: [0, 0, 0] });
    const id = st().selection[0];
    st().addFeature(id, "dado");
    const f = part(id).features![0];
    st().updateFeature(id, f.id, { width: inches(1) });
    expect((part(id).features![0] as { width: number }).width).toBe(inches(1));
    st().removeFeature(id, f.id);
    expect(part(id).features).toBeUndefined();
    st().undo();
    expect(part(id).features).toHaveLength(1);
  });

  it("starts a cut on the face that was clicked", () => {
    st().addPart("board-1x6", { length: inches(30), pos: [0, 0, 0] });
    const id = st().selection[0];
    st().setViewOption({ pickedFace: { partId: id, face: "edge1" } });
    st().addFeature(id, "hole");
    const h = part(id).features![0];
    expect(h.type === "hole" && h.face).toBe("edge1");
  });
});

describe("joints that cut", () => {
  beforeEach(() => st().newProject());

  it("houses a shelf in a dado in the side", () => {
    // A 1x10 side standing up, a 1x10 shelf sunk 1/4" into it.
    st().addPart("board-1x10", { name: "Side", length: inches(36), pos: [0, 0, 0], rot: quarterTurn(2) });
    const side = st().selection[0];
    st().addPart("board-1x10", { name: "Shelf", length: inches(20), pos: [inches(0.5), inches(12), 0] });
    const shelf = st().selection[0];
    useStore.setState({ selection: [shelf, side] });
    const jid = st().addJoint("housing");
    expect(jid).not.toBeNull();
    const j = st().project.joints[0];
    expect(j.b).toBe(side);
    const cuts = jointCuts(part(side), st().project.joints, byId());
    expect(cuts).toHaveLength(1);
    expect(cuts[0].type).toBe("dado");
    expect(jointIssues(j, byId())).toEqual([]);
    expect(jointCuts(part(shelf), st().project.joints, byId())).toHaveLength(0);
  });

  it("cuts a cross half-lap in both parts", () => {
    st().addPart("board-2x4", { length: inches(24), pos: [0, 0, inches(10)] });
    const a = st().selection[0];
    st().addPart("board-2x4", { length: inches(24), pos: [inches(10), 0, 0] });
    const b = st().selection[0];
    st().rotateSelection(1); // cross the first one
    useStore.setState({ selection: [a, b] });
    expect(st().addJoint("half-lap")).not.toBeNull();
    const ca = jointCuts(part(a), st().project.joints, byId());
    const cb = jointCuts(part(b), st().project.joints, byId());
    expect(ca).toHaveLength(1);
    expect(cb).toHaveLength(1);
    expect(ca[0].type).toBe("dado"); // a cross lap is a wide dado in each part
    expect(cb[0].type).toBe("dado");
  });

  it("refuses joint cuts for parts that only touch", () => {
    const [a, b] = stacked();
    useStore.setState({ selection: [a, b] });
    expect(st().addJoint("housing")).toBeNull();
    expect(st().addJoint("glue")).not.toBeNull();
  });
});
