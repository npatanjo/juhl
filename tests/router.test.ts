import { describe, expect, it } from "vitest";
import { featureOps } from "../src/core/steps";
import { getStock } from "../src/core/catalog";
import { defaultTools, hasRouterBit, mergeTools, routerBitSizes, upgradeDefaults } from "../src/core/tools";
import { inches } from "../src/core/units";
import type { EdgeProfile } from "../src/core/features";

const round = (size: number): EdgeProfile => ({ id: "r", type: "edge-profile", profile: "round", size, edges: ["face1-edge1"] });
const dims: [number, number, number] = [inches(24), inches(0.75), inches(5.5)];

describe("router and router bits", () => {
  it("is on by default with its bit sets", () => {
    const tools = defaultTools();
    const router = tools.find((t) => t.id === "router")!;
    expect(router.owned).toBe(true);
    expect(router.kind).toBe("router");
    expect(routerBitSizes(tools, "round")).toEqual([1 / 8, 3 / 16, 1 / 4, 3 / 8, 1 / 2].map(inches));
    expect(hasRouterBit(tools, "chamfer", inches(3 / 8))).toBe(true);
    expect(hasRouterBit(tools, "round", inches(5 / 16))).toBe(false);
  });

  it("no router, no bits", () => {
    const tools = defaultTools().map((t) => (t.id === "router" ? { ...t, owned: false } : t));
    expect(routerBitSizes(tools, "round")).toEqual([]);
  });

  it("routs a round-over with the matching bit", () => {
    const ops = featureOps(round(inches(1 / 4)), dims, getStock("board-1x6"), defaultTools());
    expect(ops[0].status).toBe("ok");
    expect(ops[0].tools).toContain("router-bits-roundover");
  });

  it("an odd size suggests buying the bit or the nearest size you have", () => {
    const tools = defaultTools().filter((t) => !["rasp", "sandpaper"].includes(t.id));
    const ops = featureOps(round(inches(5 / 16)), dims, getStock("board-1x6"), tools);
    expect(ops[0].status).toBe("workaround");
    expect(ops[0].how).toMatch(/buy one, or change the size to (1\/4|3\/8)"/);
  });

  it("older tool lists get the router moved to its section and the bits turned on once", () => {
    const old = defaultTools()
      .filter((t) => !t.id.startsWith("router-bits"))
      .map((t) => (t.id === "router" ? { ...t, kind: "saw" as const, name: "Router with straight, chamfer and round-over bits", owned: false } : t));
    const merged = upgradeDefaults(mergeTools(old), 2);
    const router = merged.find((t) => t.id === "router")!;
    expect(router.kind).toBe("router");
    expect(router.owned).toBe(true);
    expect(merged.filter((t) => t.id.startsWith("router-bits")).every((t) => t.owned)).toBe(true);
  });
});
