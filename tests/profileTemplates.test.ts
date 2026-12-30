import { beforeAll, describe, expect, it } from "vitest";
import { defaultTurned } from "../src/core/forms";
import { printParts, profileTemplates, templatesSvg } from "../src/core/profileTemplates";
import { to3mf, toStl } from "../src/core/printFile";
import { scaleTurned } from "../src/core/made";
import { initShapes, manifoldLib } from "../src/core/shape";

beforeAll(async () => {
  await initShapes();
});

describe("throwing templates", () => {
  const wet = scaleTurned(defaultTurned("clay"), 1 / 0.88);
  const t = profileTemplates(wet);
  it("makes an outside rib, an inside rib and a gauge", () => {
    expect(t.pieces.map((p) => p.name)).toEqual(["Outside rib", "Inside rib", "Height and rim gauge"]);
    // the gauge arm's underside sits at the wet height
    const H = (10 / 0.88);
    expect(t.pieces[2].outline.some(([, v]) => Math.abs(v - H) < 0.02)).toBe(true);
    expect(t.pieces[0].ticks.length).toBe(Math.floor(H));
  });
  it("splits pieces too big for an A1 mini bed and exports STL and 3MF", () => {
    const parts = printParts(manifoldLib()!, t, [180, 180]);
    for (const p of parts) {
      expect(Math.min(p.size[0], p.size[1])).toBeLessThanOrEqual(176);
      expect(Math.max(p.size[0], p.size[1])).toBeLessThanOrEqual(176);
    }
    expect(parts.length).toBeGreaterThan(3);
    const stl = toStl(parts, [180, 180]);
    const tris = new DataView(stl.buffer).getUint32(80, true);
    expect(stl.length).toBe(84 + tris * 50);
    const zip = to3mf(parts, [180, 180]);
    expect(String.fromCharCode(zip[0], zip[1])).toBe("PK");
    expect(new TextDecoder().decode(zip)).toContain("3D/3dmodel.model");
  });
  it("draws a full-size SVG", () => {
    const svg = templatesSvg(t, "Vase");
    expect(svg).toMatch(/width="[\d.]+in"/);
    expect(svg).toContain("Outside rib");
  });
});
