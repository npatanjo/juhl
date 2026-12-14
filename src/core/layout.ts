/**
 * Fitting parts onto the boards and sheets you buy.
 *
 * Boards: lengths packed along each board (first-fit decreasing), then each
 * board swapped for the shortest length sold that still holds its cuts.
 *
 * Sheets: strip packing, which suits a circular saw because every cut runs
 * all the way across: rip the sheet into strips along the grain, then
 * crosscut each strip into parts. Grain runs along the sheet's long side;
 * parts only turn sideways when the material has no grain (MDF).
 */
import type { Ticks } from "./units";

export interface BoardCut {
  length: Ticks;
  width: Ticks;
  name: string;
  label?: string;
}

export function packBoards(
  cuts: BoardCut[],
  lengths: Ticks[],
  kerf: Ticks,
): { length: Ticks; cuts: BoardCut[]; used: Ticks }[] {
  const sorted = [...cuts].sort((a, b) => b.length - a.length);
  const longest = Math.max(...lengths);
  const bins: { cuts: BoardCut[]; used: Ticks }[] = [];
  for (const c of sorted) {
    const bin = bins.find((b) => b.used + kerf + c.length <= longest);
    if (bin) {
      bin.used += kerf + c.length;
      bin.cuts.push(c);
    } else bins.push({ cuts: [c], used: c.length });
  }
  const asc = [...lengths].sort((a, b) => a - b);
  return bins.map((b) => ({ ...b, length: asc.find((l) => l >= b.used) ?? longest }));
}

export interface SheetPiece {
  length: Ticks;
  width: Ticks;
  name?: string;
  label?: string;
}

export interface Placed extends SheetPiece {
  /** Position on the sheet: x along the long side, y across. */
  x: Ticks;
  y: Ticks;
  /** Turned 90° (only for grainless sheets). */
  turned: boolean;
}

export interface SheetLayout {
  placed: Placed[];
  /** Widths of the strips ripped from the sheet, in order. */
  strips: Ticks[];
  usedArea: number;
}

/**
 * Lay pieces out on sheets. Returns one layout per sheet; pieces that are
 * bigger than a sheet are left out (the plan warns about them separately).
 */
export function layoutSheets(
  pieces: SheetPiece[],
  sheetLen: Ticks,
  sheetWidth: Ticks,
  kerf: Ticks,
  canTurn = false,
): SheetLayout[] {
  // Orient each piece: along the grain if it fits, else turned if allowed.
  const items = pieces
    .map((p) => {
      const fits = p.length <= sheetLen && p.width <= sheetWidth;
      const fitsTurned = canTurn && p.width <= sheetLen && p.length <= sheetWidth;
      // For grainless sheets, lay long pieces the long way anyway.
      if (fits) return { ...p, turned: false, L: p.length, Wd: p.width };
      if (fitsTurned) return { ...p, turned: true, L: p.width, Wd: p.length };
      return null;
    })
    .filter(Boolean) as (SheetPiece & { turned: boolean; L: Ticks; Wd: Ticks })[];
  items.sort((a, b) => b.Wd - a.Wd || b.L - a.L);

  interface Strip {
    y: Ticks;
    width: Ticks;
    used: Ticks;
  }
  interface Sheet {
    strips: Strip[];
    usedWidth: Ticks;
    placed: Placed[];
  }
  const sheets: Sheet[] = [];
  for (const it of items) {
    let best: { s: Sheet; strip: Strip; waste: number } | null = null;
    for (const s of sheets)
      for (const strip of s.strips)
        if (it.Wd <= strip.width && strip.used + (strip.used ? kerf : 0) + it.L <= sheetLen) {
          const waste = strip.width - it.Wd;
          if (!best || waste < best.waste) best = { s, strip, waste };
        }
    const place = (s: Sheet, strip: Strip) => {
      const x = strip.used ? strip.used + kerf : 0;
      s.placed.push({ ...it, x, y: strip.y, turned: it.turned, length: it.L, width: it.Wd });
      strip.used = x + it.L;
    };
    if (best) {
      place(best.s, best.strip);
      continue;
    }
    // New strip on a sheet with room across, else a new sheet.
    let target = sheets.find((s) => s.usedWidth + (s.strips.length ? kerf : 0) + it.Wd <= sheetWidth);
    if (!target) {
      target = { strips: [], usedWidth: 0, placed: [] };
      sheets.push(target);
    }
    const y = target.strips.length ? target.usedWidth + kerf : 0;
    const strip: Strip = { y, width: it.Wd, used: 0 };
    target.strips.push(strip);
    target.usedWidth = y + it.Wd;
    place(target, strip);
  }
  return sheets.map((s) => ({
    placed: s.placed,
    strips: s.strips.map((x) => x.width),
    usedArea: s.placed.reduce((a, p) => a + p.length * p.width, 0) / (sheetLen * sheetWidth),
  }));
}

/** Number of sheets needed (kept for callers that only need a count). */
export function packSheets(pieces: { length: Ticks; width: Ticks }[], sheetLen: Ticks, sheetWidth: Ticks, kerf: Ticks): number {
  return layoutSheets(pieces, sheetLen, sheetWidth, kerf).length;
}
