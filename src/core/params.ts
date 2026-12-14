/**
 * Parameters and formulas: name a size once ("Height", "Depth", "t") and use
 * it in any length field, like `Height - 2*t`. When a parameter changes, every
 * part sized or placed by a formula follows.
 *
 * Formulas are plain arithmetic on lengths in inches: + - * / and
 * parentheses, numbers written the woodworker's way (23-5/8, 5/8, 2', 3.5),
 * and parameter names. `23-5/8` (no spaces) is twenty-three and five-eighths;
 * write `23 - 5/8` with spaces to subtract.
 */
import { partWorldBox, type Part, type Project } from "./model";
import { TICKS_PER_INCH, type Ticks } from "./units";

export interface Param {
  id: string;
  /** Letters, digits and _; starts with a letter. */
  name: string;
  /** The value, kept up to date when `expr` is set. */
  value: Ticks;
  /** A formula using other parameters (optional). */
  expr?: string;
}

/** Fields of a part a formula can drive. x, y, z are the low corner of the part (as in the panel). */
export type PartField = "length" | "width" | "x" | "y" | "z";
export const PART_FIELDS: PartField[] = ["length", "width", "x", "y", "z"];

export const isParamName = (s: string) => /^[A-Za-z][A-Za-z0-9_]*$/.test(s);

// ---------------------------------------------------------------------------
// Expressions

type Tok = { k: "num"; v: number } | { k: "name"; v: string } | { k: "op"; v: string };

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = [];
  let s = src.trim();
  if (s.startsWith("=")) s = s.slice(1);
  let i = 0;
  const rest = () => s.slice(i);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    // Mixed number 23-5/8 or "23 5/8", plain fraction 5/8 (only when it isn't a division of names).
    let m = rest().match(/^(\d+)(?:-| )(\d+)\/(\d+)(?![\d.])/);
    if (m && Number(m[3])) {
      out.push({ k: "num", v: Number(m[1]) + Number(m[2]) / Number(m[3]) });
      i += m[0].length;
    } else if ((m = rest().match(/^(\d+\.?\d*|\.\d+)/))) {
      out.push({ k: "num", v: Number(m[1]) });
      i += m[0].length;
    } else if ((m = rest().match(/^[A-Za-z][A-Za-z0-9_]*/))) {
      out.push({ k: "name", v: m[0] });
      i += m[0].length;
      continue;
    } else if ("+-*/()".includes(c)) {
      out.push({ k: "op", v: c });
      i++;
      continue;
    } else return null;
    // Units after a number: feet multiply by 12, an inch mark is ignored.
    const u = rest().match(/^\s*(ft|'|in|")/);
    if (u) {
      if (u[1] === "ft" || u[1] === "'") (out[out.length - 1] as { v: number }).v *= 12;
      i += u[0].length;
    }
  }
  return out;
}

export class FormulaError extends Error {}

/**
 * Evaluate a formula to inches. `lookup` gives a parameter's value in inches
 * (case-insensitive), or undefined if there's no such parameter.
 */
export function evaluate(src: string, lookup: (name: string) => number | undefined = () => undefined): number {
  const toks = tokenize(src);
  if (!toks || !toks.length) throw new FormulaError("That isn't a length or a formula.");
  let p = 0;
  const peek = () => toks[p];
  const expr = (): number => {
    let v = term();
    while (peek()?.k === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = toks[p++].v;
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = factor();
    for (;;) {
      const t = peek();
      if (t?.k === "op" && (t.v === "*" || t.v === "/")) {
        p++;
        const r = factor();
        if (t.v === "/" && r === 0) throw new FormulaError("Can't divide by zero.");
        v = t.v === "*" ? v * r : v / r;
      } else if (t && (t.k === "num" || t.k === "name" || (t.k === "op" && t.v === "("))) {
        v *= factor(); // "2t" or "2(Height)"
      } else return v;
    }
  };
  const factor = (): number => {
    const t = toks[p++];
    if (!t) throw new FormulaError("The formula ends too soon.");
    if (t.k === "num") return t.v;
    if (t.k === "name") {
      const v = lookup(t.v);
      if (v === undefined) throw new FormulaError(`No parameter called "${t.v}".`);
      return v;
    }
    if (t.v === "-") return -factor();
    if (t.v === "+") return factor();
    if (t.v === "(") {
      const v = expr();
      if (toks[p++]?.v !== ")") throw new FormulaError("A bracket isn't closed.");
      return v;
    }
    throw new FormulaError(`Unexpected "${t.v}".`);
  };
  const v = expr();
  if (p < toks.length) throw new FormulaError(`Unexpected "${toks[p].v}".`);
  if (!Number.isFinite(v)) throw new FormulaError("That doesn't work out to a length.");
  return v;
}

/** Names a formula uses. */
export function namesIn(src: string): string[] {
  return (tokenize(src) ?? []).filter((t) => t.k === "name").map((t) => t.v);
}

export const hasNames = (src: string) => namesIn(src).length > 0;

/** A lookup over a project's parameters (values in inches). */
export function paramLookup(params: Param[] | undefined): (name: string) => number | undefined {
  const m = new Map((params ?? []).map((x) => [x.name.toLowerCase(), x.value / TICKS_PER_INCH]));
  return (n) => m.get(n.toLowerCase());
}

/** Evaluate to ticks, rounded to 1/64". */
export function evaluateTicks(src: string, params: Param[] | undefined): Ticks {
  return Math.round(evaluate(src, paramLookup(params)) * TICKS_PER_INCH);
}

// ---------------------------------------------------------------------------
// Applying parameters to a design

/** Recompute parameters that have formulas (in dependency order). Bad formulas keep their last value. */
export function solveParams(params: Param[]): { params: Param[]; errors: Map<string, string> } {
  const errors = new Map<string, string>();
  let cur = params.map((x) => ({ ...x }));
  // Up to n passes resolves any chain; a cycle shows up as a value that keeps changing or an error.
  const byName = new Map(cur.map((x) => [x.name.toLowerCase(), x]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  const solve = (x: Param) => {
    const key = x.name.toLowerCase();
    if (done.has(key) || !x.expr) return;
    if (visiting.has(key)) {
      errors.set(x.id, "This formula refers back to itself.");
      return;
    }
    visiting.add(key);
    for (const n of namesIn(x.expr)) {
      const dep = byName.get(n.toLowerCase());
      if (dep) solve(dep);
    }
    visiting.delete(key);
    try {
      x.value = evaluateTicks(x.expr, cur);
    } catch (e) {
      errors.set(x.id, (e as Error).message);
    }
    done.add(key);
  };
  for (const x of cur) solve(x);
  cur = cur.map((x) => ({ ...x }));
  return { params: cur, errors };
}

/** Set a part's field to a value (x, y, z move the part so its low corner lands there). */
export function setPartField(p: Part, field: PartField, v: Ticks): Part {
  if (field === "length" || field === "width") return v > 0 && p[field] !== v ? { ...p, [field]: v } : p;
  if (p.frame) return p; // parts at an angle are placed by hand
  const axis = field === "x" ? 0 : field === "y" ? 1 : 2;
  const b = partWorldBox(p);
  const d = v - Math.round(b.min[axis]);
  if (!d) return p;
  const pos = [...p.pos] as Part["pos"];
  pos[axis] += d;
  return { ...p, pos };
}

/**
 * Bring every formula-driven size and position up to date. Returns the same
 * project object when nothing changed. Sizes are applied before positions,
 * since moving by the low corner depends on the size.
 */
export function applyParams(project: Project): Project {
  const hasExprs = project.parts.some((p) => p.exprs && Object.keys(p.exprs).length);
  if (!project.params?.length && !hasExprs) return project;
  const { params } = solveParams(project.params ?? []);
  const paramsChanged = params.some((x, i) => x.value !== project.params![i].value);
  let changed = paramsChanged;
  const parts = project.parts.map((p) => {
    if (!p.exprs) return p;
    let q = p;
    for (const f of PART_FIELDS) {
      const e = p.exprs[f];
      if (!e) continue;
      try {
        q = setPartField(q, f, evaluateTicks(e, params));
      } catch {
        /* a broken formula leaves the field as it was; the panel shows the problem */
      }
    }
    if (q !== p) changed = true;
    return q;
  });
  if (!changed) return project;
  return { ...project, params: paramsChanged ? params : project.params, parts };
}

/** Rename a parameter everywhere it's used. */
export function renameParam(project: Project, from: string, to: string): Project {
  const re = new RegExp(`(?<![A-Za-z0-9_])${from.replace(/[^A-Za-z0-9_]/g, "")}(?![A-Za-z0-9_])`, "gi");
  const fix = (s: string) => s.replace(re, to);
  return {
    ...project,
    params: project.params?.map((x) => ({ ...x, name: x.name === from ? to : x.name, expr: x.expr ? fix(x.expr) : x.expr })),
    parts: project.parts.map((p) =>
      p.exprs ? { ...p, exprs: Object.fromEntries(Object.entries(p.exprs).map(([k, v]) => [k, v ? fix(v) : v])) } : p,
    ),
  };
}

/** Is a parameter used by any formula? */
export function paramUsed(project: Project, name: string): boolean {
  const n = name.toLowerCase();
  const uses = (s?: string) => !!s && namesIn(s).some((x) => x.toLowerCase() === n);
  return (
    project.parts.some((p) => p.exprs && Object.values(p.exprs).some(uses)) ||
    (project.params ?? []).some((x) => x.name.toLowerCase() !== n && uses(x.expr))
  );
}
