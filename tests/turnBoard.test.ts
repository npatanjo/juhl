import { beforeEach, describe, expect, it } from "vitest";
import { isMade, partWorldBox, type BoardPart } from "../src/core/model";
import { turnBoard } from "../src/core/madeEdit";
import { buildPlan } from "../src/core/plan";
import { defaultTools } from "../src/core/tools";
import { UPRIGHT } from "../src/core/madeEdit";
import { inches } from "../src/core/units";
import { useStore } from "../src/store";
import type { TurnedForm } from "../src/core/forms";

const st = () => useStore.getState();
const center = (b: { min: number[]; max: number[] }) => b.min.map((v, i) => (v + b.max[i]) / 2);

describe("make a board round", () => {
  beforeEach(() => st().newProject());

  it("turns a 2x2 into a cylinder in the same place, length and wood", () => {
    st().addPart("board-2x2", { length: inches(28), pos: [inches(3), 0, inches(5)], rot: UPRIGHT, speciesId: "maple" });
    const id = st().selection[0];
    const before = st().project.parts[0];
    st().turnBoardRound(id);
    const after = st().project.parts[0];
    expect(isMade(after)).toBe(true);
    expect(after.id).toBe(id);
    expect(after.length).toBe(inches(28));
    expect(after.width).toBe(inches(1.5));
    expect(after.speciesId).toBe("maple");
    expect(partWorldBox(after)).toEqual(partWorldBox(before));
    const f = after.form as TurnedForm;
    expect(f.kind).toBe("turned");
    expect(f.blank).toBe("board-2x2");
    expect(f.profile.every((p) => p.r === inches(0.75))).toBe(true);
    // Undo brings the board back.
    st().undo();
    expect(isMade(st().project.parts[0])).toBe(false);
  });

  it("a wide board becomes a cylinder as thick as the board, centered on it", () => {
    st().addPart("board-2x4", { length: inches(20), pos: [0, 0, 0] });
    const board = st().project.parts[0] as BoardPart;
    const round = turnBoard(board);
    expect(round.width).toBe(inches(1.5));
    expect(center(partWorldBox(round))).toEqual(center(partWorldBox(board)));
  });

  it("the plan turns it from the board it came from", () => {
    st().addPart("board-2x2", { length: inches(16), speciesId: "maple" });
    st().turnBoardRound(st().selection[0]);
    const plan = buildPlan(st().project, defaultTools());
    const g = plan.made[0];
    expect(g.blank!.stock.id).toBe("board-2x2");
    expect(g.blank!.pieces).toEqual([{ length: inches(17), width: inches(1.5), count: 1 }]);
    expect(plan.boards.some((b) => b.stock.id === "board-2x2")).toBe(true);
  });

  it("falls back to a glued or thicker blank once it's wider than the board", () => {
    st().addPart("board-2x2", { length: inches(16) });
    const id = st().selection[0];
    st().turnBoardRound(id);
    st().updatePart(id, { width: inches(3) });
    const g = buildPlan(st().project, defaultTools()).made[0];
    expect(g.blank!.stock.id).not.toBe("board-2x2");
  });

  it("can be saved to the library and used again", () => {
    st().addPart("board-2x2", { length: inches(16) });
    st().turnBoardRound(st().selection[0]);
    st().saveSelectionToLibrary("Round leg");
    const item = st().library[0];
    st().insertFromLibrary(item.id);
    const copy = st().project.parts[1];
    expect(isMade(copy)).toBe(true);
    expect((copy.form as TurnedForm).blank).toBe("board-2x2");
  });
});

describe("naming", () => {
  it("a board still named for its lumber is renamed for what it is now", () => {
    st().newProject();
    st().addPart("board-2x2", { length: inches(16) });
    const id = st().selection[0];
    st().turnBoardRound(id);
    expect(st().project.parts[0].name).toBe("Turned 2x2");
    st().addPart("board-2x2", { length: inches(16), name: "Leg" });
    st().turnBoardRound(st().selection[0]);
    expect(st().project.parts[1].name).toBe("Leg");
  });
});
