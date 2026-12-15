/** "Can I build this?": overlaps, floating parts and missing tools, ranked worst first. */
import { beforeAll, describe, expect, it } from "vitest";
import { checkBuildability, floatingParts } from "../src/core/buildability";
import { cutToPart } from "../src/core/fitCut";
import { emptyProject, makePart, type Part } from "../src/core/model";
import { UPRIGHT } from "../src/core/madeEdit";
import { initShapes } from "../src/core/shape";
import { defaultTools } from "../src/core/tools";
import { inches } from "../src/core/units";

beforeAll(async () => {
  await initShapes();
});

const leg = (): Part => makePart("board-8/4x4", { name: "Leg", length: inches(29), width: inches(1.75), rot: UPRIGHT, pos: [0, 0, 0] });
const rail = (): Part => makePart("board-1x4", { name: "Rail", length: inches(20), pos: [inches(0.75), inches(20), 0] });

describe("buildability check", () => {
  it("a part pushed into another with no joint is not buildable, with a fix", () => {
    const p = { ...emptyProject(), parts: [leg(), rail()] };
    const issues = checkBuildability(p, defaultTools());
    const hit = issues.find((i) => i.text.includes("run into each other"));
    expect(hit?.level).toBe("impossible");
    expect(hit?.fix).toMatch(/Trim to meet|joint/);
    expect(issues[0].level).toBe("impossible");
  });

  it("cutting it to fit clears the overlap", () => {
    const l = leg();
    const r = rail();
    const p = { ...emptyProject(), parts: [l, cutToPart(r, l, "butt")] };
    expect(checkBuildability(p, defaultTools()).some((i) => i.text.includes("run into each other"))).toBe(false);
  });

  it("finds parts hanging in the air, but not ones resting on others", () => {
    const l = leg();
    const shelf = makePart("board-1x6", { name: "Shelf", pos: [0, inches(29), 0] });
    const ghost = makePart("board-1x6", { name: "Ghost", pos: [inches(60), inches(10), 0] });
    const p = { ...emptyProject(), parts: [l, shelf, ghost] };
    expect(floatingParts(p).map((x) => x.name)).toEqual(["Ghost"]);
    const f = checkBuildability(p, defaultTools()).find((i) => i.parts.includes(ghost.id));
    expect(f?.level).toBe("hard");
  });

  it("a cut your tools can't make says which tool to add", () => {
    const board = makePart("board-1x6", { name: "Top" });
    const p = { ...emptyProject(), parts: [board] };
    const none = defaultTools().map((t) => ({ ...t, owned: false }));
    const issues = checkBuildability(p, none);
    expect(issues.some((i) => i.level === "tool")).toBe(true);
  });

  it("a plain board on the floor with your tools is fine", () => {
    const p = { ...emptyProject(), parts: [makePart("board-1x6", { name: "Top", length: inches(30) })] };
    expect(checkBuildability(p, defaultTools())).toEqual([]);
  });
});
