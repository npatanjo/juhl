/**
 * Flattened (oval) pieces in the plan: arms, legs and rails with an oval
 * section, like mid-century chairs. A lathe only makes round things, so these
 * are shaped by hand from a board: cut the blank, saw the side outline, then
 * take the corners off and round between them to a section gauge.
 */
import { STOCK, type Stock } from "../catalog";
import { isStraightProfile, ovalRatio, type TurnedForm } from "../forms";
import type { Species } from "../species";
import type { OpPlan } from "../steps";
import type { Tool } from "../tools";
import { inches, type Ticks } from "../units";
import { fl, own, step } from "./shop";
import { stations } from "./turned";
import type { MadeGroup, MadeKindDef, TurningBlank } from "./types";

/**
 * The board to shape it from: the thinnest stock in the wood that's at least
 * as thick as the piece (or layers of the thickest glued up) and wide enough,
 * cut 1/8" oversize each way and 1" long. Prefers the board the part was
 * made from, while it's still big enough.
 */
export function shapingBlank(species: Species, length: Ticks, width: Ticks, thick: Ticks, from?: string): TurningBlank {
  const wantW = width + inches(1 / 8);
  const wantT = thick + inches(1 / 16);
  const len = length + inches(1);
  const own = STOCK.find((s) => s.id === from && s.kind === "board");
  const boards = STOCK.filter((s) => s.kind === "board" && species.groups.includes(s.speciesGroup));
  const pool = boards.length ? boards : STOCK.filter((s) => s.kind === "board" && s.speciesGroup === "hardwood");
  const fits = (s: Stock) => s.thickness >= wantT && s.width >= wantW;
  const pick =
    (own && fits(own) ? own : null) ??
    pool.filter(fits).sort((a, b) => a.thickness - b.thickness || a.width - b.width)[0] ??
    null;
  if (pick) return { stock: pick, species, mode: "shaped", square: wantW, thick: wantT, length: len, layers: 1, pieces: [{ length: len, width: Math.min(wantW, pick.width), count: 1 }] };
  // Too thick for any one board: glue up layers of the thickest that's wide enough.
  const thickest = Math.max(...pool.map((s) => s.thickness));
  const wide = pool.filter((s) => s.thickness === thickest).sort((a, b) => a.width - b.width);
  const stock = wide.find((s) => s.width >= wantW) ?? wide[wide.length - 1];
  const layers = Math.ceil(wantT / stock.thickness);
  const perLayer = Math.ceil(wantW / stock.width);
  return { stock, species, mode: "shaped", square: wantW, thick: wantT, length: len, layers, pieces: [{ length: len, width: Math.min(wantW, stock.width), count: layers * perLayer }] };
}

function shapedGroup(g: MadeGroup, f: TurnedForm, sp: Species, tools: Tool[]) {
  const [L, T, W] = g.dims;
  const blank = shapingBlank(sp, L, W, T, f.blank);
  g.blank = blank;
  g.stations = stations(f);
  const ops: OpPlan[] = [];
  if (blank.pieces[0].count > 1)
    ops.push({
      label: `Glue up the blank: ${blank.pieces[0].count} pieces of ${blank.stock.name} ${sp.name.toLowerCase()} at ${fl(blank.pieces[0].length)} long, to make ${fl(blank.square)} × ${fl(blank.thick ?? blank.square)}`,
      status: own(tools, "clamps") ? "ok" : "workaround",
      tools: own(tools, "clamps") ? ["clamps"] : [],
      ...(own(tools, "clamps") ? {} : { how: "Without clamps, weight the stack overnight." }),
    });
  ops.push(
    step(tools, "rip", `Cut the blank ${fl(blank.square)} wide × ${fl(blank.length)} long${blank.pieces[0].count > 1 ? "" : ` from ${blank.stock.name}`}`, {
      size: blank.stock.thickness,
      fallback: "Have the yard rip it to width, or use the pull saw along a marked line.",
    }),
  );
  if (!isStraightProfile(f))
    ops.push(
      step(tools, "curve-cut", "Print the side outline full size, stick it on the wide face, and saw just outside the line", {
        size: blank.thick ?? blank.square,
        fallback: "Saw straight kerfs down to the line every 1/2\", knock out the waste, and rasp to the line.",
      }),
    );
  ops.push(
    step(tools, "shape", `Shape the oval: draw a centerline all round and the oval on each end (${fl(W)} × ${fl(T)} at its widest, ${Math.round(ovalRatio(f) * 100)}% as thick as wide all along), plane or spokeshave the four corners off to 45°, then rasp round between the flats, checking with the section gauge at each mark in the chart`, {
      extra: ["block-plane"],
      fallback: "No rasp checked: take the corners off with the plane, then sand round with coarse paper on a block. Slow but it works.",
      fallbackStatus: own(tools, "block-plane") || own(tools, "sandpaper") ? "workaround" : "rough",
    }),
  );
  ops.push({ label: "Sand through 220 grit along the grain", status: "ok", tools: own(tools, "sandpaper") ? ["sandpaper"] : [] });
  g.ops = ops;
}

export const shapedWood: MadeKindDef = {
  kind: "shaped-wood",
  title: "Shaped (oval)",
  plan: (g, c) => shapedGroup(g, c.form as TurnedForm, c.species, c.tools),
  // The blank's boards join the lumber list (see plan.ts).
  shop: () => {},
};
