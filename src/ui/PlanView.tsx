import { stockChoices } from "../core/shapes";
import { useMemo, useState } from "react";
import { localSize } from "../core/model";
import type { SheetLayout } from "../core/layout";
import { buildPlan, cutListCsv, type CutGroup, type OpPlan, type Plan, type SheetBuy } from "../core/plan";
import { findTool, type Tool } from "../core/tools";
import { formatLength, toInches } from "../core/units";
import { saveTextAs } from "../io/files";
import { useStore } from "../store";
import { JOINT_LABEL } from "./Inspector";
import { FeatureNotes, ShopDrawing } from "./ShopDrawing";
import { MadeCard } from "./MadePlan";

const STATUS_LABEL: Record<OpPlan["status"], string> = {
  ok: "OK",
  workaround: "Workaround",
  rough: "Rough only",
  missing: "Needs a tool",
};

function OpLine({ op, tools }: { op: OpPlan; tools: Tool[] }) {
  return (
    <li className={`op op-${op.status}`}>
      <span className={`status status-${op.status}`}>{STATUS_LABEL[op.status]}</span> {op.label}
      {op.tools.length > 0 && (
        <span className="muted"> · {op.tools.map((id) => findTool(tools, id)?.name ?? id).join(" + ")}</span>
      )}
      {op.how && <div className="how">{op.how}</div>}
    </li>
  );
}

const feetLabel = (t: number) => {
  const ft = toInches(t) / 12;
  return Number.isInteger(ft) ? `${ft}'` : formatLength(t);
};

const partNames = (g: CutGroup) => [...new Set(g.parts.map((p) => p.name))].join(", ");

/** A sheet seen from above, with each part drawn in place and the rip cuts marked. */
function SheetDiagram({ sheet, layout, n }: { sheet: SheetBuy; layout: SheetLayout; n: number }) {
  const L = sheet.stock.lengths[0];
  const W = sheet.stock.width;
  const s = 620 / L; // px per tick
  return (
    <div className="sheet-row">
      <div className="board-label">
        Sheet {n}: {sheet.stock.name} <span className="muted">{sheet.species.name}</span>{" "}
        <span className="muted small">· {Math.round(layout.usedArea * 100)}% used</span>
      </div>
      <svg className="sheet" width={L * s + 2} height={W * s + 2} viewBox={`-1 -1 ${L * s + 2} ${W * s + 2}`}>
        <rect className="sheet-bg" x={0} y={0} width={L * s} height={W * s} />
        {layout.placed.map((p, i) => (
          <g key={i}>
            <rect className="sheet-part" x={p.x * s} y={p.y * s} width={p.length * s} height={p.width * s}>
              <title>
                {p.label} {p.name}: {formatLength(p.length)} x {formatLength(p.width)}
                {p.turned ? " (turned)" : ""}
              </title>
            </rect>
            {p.width * s > 12 && p.length * s > 18 && (
              <text x={(p.x + p.length / 2) * s} y={(p.y + p.width / 2) * s + 4} textAnchor="middle">
                {p.label}
                {p.width * s > 26 && p.length * s > 70 ? ` ${formatLength(p.length)} x ${formatLength(p.width)}` : ""}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="muted small">
        Rip strips first ({layout.strips.map((w) => formatLength(w)).join(", ")} wide), then crosscut each strip. Grain runs left to right.
      </div>
    </div>
  );
}

/** "Left side", "Left side and Right side", "A, B and C". */
const nameList = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function PlanView() {
  const project = useStore((s) => s.project);
  const tools = useStore((s) => s.tools);
  const plan = useMemo(() => buildPlan(project, tools), [project, tools]);
  const [showDrawings, setShowDrawings] = useState(true);
  const today = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  // Identical joints (same parts by label, same fastening) become one step done several times.
  const steps = useMemo(() => {
    type Step = { s: Plan["assembly"][number]; times: number; aNames: string[]; bNames: string[] };
    const out: Step[] = [];
    const byKey = new Map<string, Step>();
    const addName = (list: string[], n: string) => !list.includes(n) && list.push(n);
    for (const s of plan.assembly) {
      const key = [
        plan.labels.get(s.a.id),
        plan.labels.get(s.b.id),
        s.joint.type,
        s.joint.count,
        s.screw?.id,
        !!s.joint.glue,
        s.ops.map((o) => `${o.status}${o.label}${o.tools.join()}${o.how ?? ""}`).join("|"),
      ].join("/");
      const hit = byKey.get(key);
      if (hit) {
        hit.times++;
        addName(hit.aNames, s.a.name);
        addName(hit.bNames, s.b.name);
      } else {
        const g = { s, times: 1, aNames: [s.a.name], bNames: [s.b.name] };
        byKey.set(key, g);
        out.push(g);
      }
    }
    return out;
  }, [plan]);
  const drawn = useMemo(
    () => plan.cutList.filter((g) => g.features.length).map((g) => ({ g, dims: localSize(g.parts[0], g.stock) })),
    [plan],
  );

  if (!project.parts.length)
    return (
      <div className="plan-page">
        <p className="muted">Add parts on the Design screen and the cut list will appear here.</p>
      </div>
    );

  const exportCsv = () =>
    void saveTextAs(`${project.name || "cut list"} cut list.csv`, cutListCsv(plan.cutList), { name: "CSV", extensions: ["csv"] });

  const labelsOf = (ids: string[]) => [...new Set(ids.map((id) => plan.labels.get(id)).filter(Boolean))].sort().join(", ");

  return (
    <div className="plan-page">
      <div className="plan-actions no-print">
        <button className="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
        <button onClick={exportCsv}>Export cut list (CSV)</button>
        <label className="check">
          <input type="checkbox" checked={showDrawings} onChange={(e) => setShowDrawings(e.target.checked)} /> Shop drawings
        </label>
        <span className="muted small">In the print dialog, choose "Save as PDF" to make a PDF.</span>
      </div>
      <article className="plan-doc">
        <header>
          <h1>{project.name}</h1>
          <p className="muted">
            Build plan · {today} · {plan.totals.parts} parts
            {plan.totals.boardFeet > 0 && ` · ${plan.totals.boardFeet.toFixed(1)} board feet of boards`}
          </p>
        </header>

        {plan.warnings.length > 0 && (
          <section className="warnings">
            <h2>Check these first</h2>
            <ul>
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2>Shopping list</h2>
          <table>
            <thead>
              <tr>
                <th>Qty</th>
                <th>Item</th>
                <th>Material</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {plan.boards.map((b) => (
                <tr key={`${b.stock.id}${b.species.id}${b.length}`}>
                  <td className="num">{b.count}</td>
                  <td>
                    {b.stock.name} × {feetLabel(b.length)}
                  </td>
                  <td>{b.species.name}</td>
                  <td className="muted small">
                    {formatLength(b.stock.thickness)} x {formatLength(b.stock.width)} actual
                    {b.species.source !== "big-box" && ` · ${b.species.source === "lumberyard" ? "lumberyard" : "specialty supplier"}`}
                  </td>
                </tr>
              ))}
              {plan.sheets.map((s) => (
                <tr key={`${s.stock.id}${s.species.id}`}>
                  <td className="num">{s.count}</td>
                  <td>
                    {s.stock.name}, {feetLabel(s.stock.width)} x {feetLabel(s.stock.lengths[0])} sheet
                  </td>
                  <td>{s.species.name}</td>
                  <td className="muted small">About {Math.round(s.areaUsed * 100)}% of the wood used. Layout below.</td>
                </tr>
              ))}
              {plan.screws.map((s) => (
                <tr key={s.screw.id}>
                  <td className="num">
                    {s.boxes} {s.screw.kind === "dowel" ? "bag" : s.screw.kind === "hinge" ? "pair" : "box"}
                    {s.boxes > 1 ? (s.screw.kind === "dowel" || s.screw.kind === "hinge" ? "s" : "es") : ""}
                  </td>
                  <td>{s.screw.name}</td>
                  <td>{s.screw.kind === "hinge" ? "Sold in pairs, screws included" : `${s.screw.kind === "dowel" ? "Pack" : "Box"} of ${s.screw.boxOf}`}</td>
                  <td className="muted small">{s.count} needed</td>
                </tr>
              ))}
              {plan.glue && (
                <tr>
                  <td className="num">1</td>
                  <td>Wood glue, 8 oz</td>
                  <td>PVA (yellow) glue</td>
                  <td className="muted small">Plus a damp rag for squeeze-out.</td>
                </tr>
              )}
              {plan.finishing.map((f) => (
                <tr key={f.finish.id}>
                  <td className="num">{f.quarts} qt</td>
                  <td>{f.finish.product}</td>
                  <td>Finish</td>
                  <td className="muted small">
                    {f.finish.coats} coats over about {Math.ceil(f.area)} sq ft
                  </td>
                </tr>
              ))}
              {plan.materials.map((m) => (
                <tr key={m.item}>
                  <td className="num">{m.amount}</td>
                  <td>{m.item}</td>
                  <td></td>
                  <td className="muted small">{m.note}</td>
                </tr>
              ))}
              {plan.finishing.length > 0 && (
                <tr>
                  <td className="num">1</td>
                  <td>Sandpaper assortment</td>
                  <td>120, 150 and 180 grit</td>
                  <td className="muted small">Plus rags or brushes for the finish.</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        {plan.cutList.length > 0 && <section>
          <h2>Cut list</h2>
          <table className="cut-list">
            <thead>
              <tr>
                <th></th>
                <th>Qty</th>
                <th>Part</th>
                <th>Cut from</th>
                <th className="num">Length</th>
                <th className="num">Width</th>
                <th className="num">Thick</th>
                <th>Steps and tools</th>
              </tr>
            </thead>
            <tbody>
              {plan.cutList.map((g) => (
                <tr key={g.key}>
                  <td>
                    <span className="part-label">{g.label}</span>
                  </td>
                  <td className="num">{g.qty}</td>
                  <td>
                    {partNames(g)}
                    {g.features.length > 0 && (
                      <div className="muted small">
                        {g.features.length} cut{g.features.length > 1 ? "s" : ""}, see drawing {g.label}
                      </div>
                    )}
                  </td>
                  <td>
                    <StockCell g={g} />
                    <div className="muted small">{g.species.name}</div>
                  </td>
                  <td className="num">{formatLength(g.length)}</td>
                  <td className="num">{formatLength(g.width)}</td>
                  <td className="num">{formatLength(g.stock.thickness)}</td>
                  <td>
                    {g.ops.length ? (
                      <ul className="ops">
                        {g.ops.map((op, i) => (
                          <OpLine key={i} op={op} tools={tools} />
                        ))}
                      </ul>
                    ) : (
                      <span className="muted">No cuts, use as bought</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>}

        {plan.made.length > 0 && (
          <section className="made">
            <h2>Turned, thrown, bent and soft parts</h2>
            {plan.made.map((g) => (
              <MadeCard
                key={g.key}
                g={g}
                tools={tools}
                ops={
                  <ul className="ops">
                    {g.ops.map((op, i) => (
                      <OpLine key={i} op={op} tools={tools} />
                    ))}
                  </ul>
                }
              />
            ))}
          </section>
        )}

        {plan.boards.length > 0 && (
          <section className="board-layout">
            <h2>How to cut your boards</h2>
            <p className="muted small">
              Each bar is one board as bought. Letters match the cut list. Cuts allow {formatLength(project.settings.kerf)} for the saw blade.
            </p>
            {plan.boards.flatMap((b) =>
              b.boards.map((board, i) => (
                <div className="board-row" key={`${b.stock.id}${b.species.id}${b.length}${i}`}>
                  <div className="board-label">
                    {b.stock.name} × {feetLabel(b.length)} <span className="muted">{b.species.name}</span>
                  </div>
                  <div className="board-bar">
                    {board.cuts.map((c, k) => (
                      <div
                        key={k}
                        className="cut"
                        style={{ width: `${(c.length / b.length) * 100}%` }}
                        title={`${c.label ?? ""} ${c.name}: ${formatLength(c.length)}${c.width < b.stock.width ? `, rip to ${formatLength(c.width)}` : ""}`}
                      >
                        <span>
                          {c.label && <b>{c.label} </b>}
                          {formatLength(c.length)}
                          {c.width < b.stock.width && <span className="muted"> ×{formatLength(c.width)}</span>}
                        </span>
                      </div>
                    ))}
                    <div className="waste" style={{ flex: 1 }}>
                      <span>{board.waste > 0 ? `${formatLength(board.waste)} left` : ""}</span>
                    </div>
                  </div>
                </div>
              )),
            )}
          </section>
        )}

        {plan.sheets.some((s) => s.layouts.length) && (
          <section className="sheet-layout">
            <h2>How to cut your sheets</h2>
            <p className="muted small">
              Letters match the cut list. Cuts allow {formatLength(project.settings.kerf)} for the saw blade. Every cut runs all
              the way across, so a circular saw and a straightedge can make them.
            </p>
            {plan.sheets.flatMap((s) =>
              s.layouts.map((l, i) => <SheetDiagram key={`${s.stock.id}${s.species.id}${i}`} sheet={s} layout={l} n={i + 1} />),
            )}
          </section>
        )}

        {showDrawings && drawn.length > 0 && (
          <section className="drawings">
            <h2>Shop drawings</h2>
            <p className="muted small">
              Solid lines are edges you can see; dashed lines are hidden behind wood. Numbers match the notes under each drawing.
            </p>
            {drawn.map(({ g, dims }) => (
              <div className="drawing" key={g.key}>
                <h3>
                  <span className="part-label">{g.label}</span> {partNames(g)}{" "}
                  <span className="muted small">
                    × {g.qty} · {formatLength(dims[0])} x {formatLength(dims[2])} x {formatLength(dims[1])} {g.species.name}
                  </span>
                </h3>
                <div className="drawing-scroll">
                  <ShopDrawing dims={dims} features={g.features} />
                </div>
                <FeatureNotes dims={dims} features={g.features} />
              </div>
            ))}
          </section>
        )}

        {plan.assembly.length > 0 && (
          <section>
            <h2>Assembly</h2>
            <p className="muted small">In order, from the bottom of the piece up. Dry-fit each step before glue goes on.</p>
            <ol className="assembly">
              {steps.map(({ s, times, aNames, bNames }) => (
                <li key={s.joint.id}>
                  <b>
                    {times > 1 && <span className="times">{times}× </span>}
                    {s.joint.type === "hinge" ? "Hang" : "Join"} {nameList(aNames)} <span className="part-label small">{plan.labels.get(s.a.id)}</span>{" "}
                    {s.joint.type === "hinge" ? "on" : "to"} {nameList(bNames)}{" "}
                    <span className="part-label small">{plan.labels.get(s.b.id)}</span>
                  </b>{" "}
                  <span className="muted small">
                    · {JOINT_LABEL[s.joint.type]}
                    {s.screw ? `, ${s.joint.count} × ${s.screw.name}` : ""}
                    {times > 1 && ` each (${times} joints)`}
                  </span>
                  <ul className="ops">
                    {s.ops.map((op, i) => (
                      <OpLine key={i} op={op} tools={tools} />
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </section>
        )}

        {plan.finishing.length > 0 && (
          <section>
            <h2>Finishing</h2>
            <p className="muted small">Finishing parts before assembly is easier for anything with inside corners.</p>
            {plan.finishing.map((f) => (
              <div className="finish-step" key={f.finish.id}>
                <b>{f.finish.name}</b>{" "}
                <span className="muted small">
                  · parts {labelsOf(f.parts.map((p) => p.id))} · {f.quarts} qt of {f.finish.product}
                </span>
                <ol>
                  {f.finish.steps.map((st, i) => (
                    <li key={i}>{st}</li>
                  ))}
                </ol>
              </div>
            ))}
          </section>
        )}

        <section>
          <h2>Tools you'll use</h2>
          <ul className="tools-used">
            {plan.toolsUsed.map((t) => (
              <li key={t.id}>{t.name}</li>
            ))}
          </ul>
        </section>

        {plan.suggestions.length > 0 && (
          <section className="suggestions">
            <h2>Tools that would help</h2>
            <p className="muted small">You can build this without them. These would make some steps faster, cleaner or more accurate.</p>
            <ul>
              {plan.suggestions.map((s) => (
                <li key={s.tool.id}>
                  <b>{s.tool.name}</b>{" "}
                  <span className="muted">
                    · better for {s.steps} step{s.steps > 1 ? "s" : ""}
                    {s.fixes > 0 && s.fixes < s.steps ? `, does ${s.fixes} of them properly` : s.fixes === s.steps ? ", does all of them properly" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </div>
  );
}

/** Which board or sheet a cut list line is cut from. Change it here; every part in the line follows. */
function StockCell({ g }: { g: CutGroup }) {
  const choices = stockChoices({ stockId: g.stock.id, speciesId: g.species.id, width: g.width, length: g.parts[0].length });
  if (choices.length < 2) return <>{g.stock.name}</>;
  return (
    <>
      <select
        className="stock-select no-print"
        aria-label={`Cut ${g.label} from`}
        value={g.stock.id}
        onChange={(e) => useStore.getState().updateParts(g.parts.map((p) => p.id), { stockId: e.target.value })}
      >
        {choices.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.width > g.width && s.kind === "board" ? `, rip to ${formatLength(g.width)}` : ""}
          </option>
        ))}
      </select>
      <span className="print-only">{g.stock.name}</span>
    </>
  );
}
