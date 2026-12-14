/** Shared helpers for planning made parts: tool steps, rounding, and the shopping list. */
import type { OpPlan, OpStatus } from "../steps";
import { findTool, type Operation, type Tool } from "../tools";
import { formatLength, type Ticks } from "../units";
import type { MadeGroup } from "./types";

export const fl = (t: Ticks) => formatLength(Math.round(t));
export const round32 = (t: number) => Math.round(t / 2) * 2;
export const round16 = (t: number) => Math.round(t / 4) * 4;

/** A machine or hand step: ok with an owned tool that can do it, else a fallback. */
export function step(
  tools: Tool[],
  op: Operation,
  label: string,
  opts: { size?: Ticks; length?: Ticks; fallback: string; fallbackStatus?: OpStatus; extra?: string[] },
): OpPlan {
  const fits = (t: Tool) =>
    t.caps.some((c) => c.op === op && (opts.size === undefined || c.maxDepth === undefined || opts.size <= c.maxDepth) && (opts.length === undefined || c.maxLength === undefined || opts.length <= c.maxLength));
  const needsOk = (t: Tool) => t.caps.filter((c) => c.op === op).every((c) => (c.needs ?? []).every((id) => findTool(tools, id)?.owned));
  const acc = (t: Tool) => Math.max(...t.caps.filter((c) => c.op === op).map((c) => c.accuracy));
  const owned = tools.filter((t) => t.owned && fits(t) && needsOk(t)).sort((a, b) => acc(b) - acc(a));
  const extra = (opts.extra ?? []).filter((id) => findTool(tools, id)?.owned);
  if (owned.length) return { label, status: "ok", tools: [owned[0].id, ...extra] };
  const candidates = tools.filter((t) => fits(t));
  const better = candidates.length
    ? [{ add: [candidates[0].id, ...(candidates[0].caps.find((c) => c.op === op)?.needs ?? []).filter((id) => !findTool(tools, id)?.owned)], status: "ok" as OpStatus }]
    : undefined;
  const short = (t: Tool) => t.name.replace(/\s*\(.*\)$/, "").replace(/:.*$/, "").toLowerCase();
  // Why an owned machine can't do it: it's too small, or something it works with isn't checked.
  const tooSmall = tools.find((t) => t.owned && t.caps.some((c) => c.op === op) && !fits(t));
  const lacking = tools.find((t) => t.owned && fits(t) && !needsOk(t));
  const missingNeeds = lacking ? lacking.caps.filter((c) => c.op === op).flatMap((c) => c.needs ?? []).filter((id) => !own(tools, id)) : [];
  const why = lacking
    ? `Your ${short(lacking)} needs ${missingNeeds.map((id) => short(findTool(tools, id) ?? ({ name: id } as Tool))).join(" and ")}, which ${missingNeeds.length > 1 ? "aren't" : "isn't"} checked. `
    : tooSmall
      ? `Too big for your ${short(tooSmall)}. `
      : "";
  return {
    label,
    status: opts.fallbackStatus ?? "workaround",
    tools: extra,
    how: why + opts.fallback,
    ...(better ? { better } : {}),
  };
}

/** The part goes out (or is bought) when the step that makes it can't be done with your tools. */
export function sendIfNot(g: MadeGroup, op: OpPlan) {
  if (op.status !== "ok") g.route = "send";
}

export const own = (tools: Tool[], id: string) => !!findTool(tools, id)?.owned;
export const has = (tools: Tool[], op: Operation) => tools.some((t) => t.owned && t.caps.some((c) => c.op === op));


/**
 * Adds a line to the shopping list. `key` says what the thing is (ids, not
 * the words shown), so lines for the same thing add up and rewording a label
 * changes nothing. `round` rounds the total up to whole packs (25 lb of clay).
 */
export type AddBuy = (key: string, item: string, n: number, unit: string, note?: string, round?: number) => void;
