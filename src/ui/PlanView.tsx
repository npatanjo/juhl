import { useMemo } from "react";
import { buildPlan, type OpPlan } from "../core/plan";
import { findTool, type Tool } from "../core/tools";
import { formatLength, toInches } from "../core/units";
import { useStore } from "../store";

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
        <span className="muted"> — {op.tools.map((id) => findTool(tools, id)?.name ?? id).join(" + ")}</span>
      )}
      {op.how && <div className="how">{op.how}</div>}
    </li>
  );
}

const feetLabel = (t: number) => {
  const ft = toInches(t) / 12;
  return Number.isInteger(ft) ? `${ft}'` : formatLength(t);
};

export function PlanView() {
  const project = useStore((s) => s.project);
  const tools = useStore((s) => s.tools);
  const plan = useMemo(() => buildPlan(project, tools), [project, tools]);
  const today = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

  if (!project.parts.length)
    return (
      <div className="plan-page">
        <p className="muted">Add parts on the Design screen and the cut list will appear here.</p>
      </div>
    );

  return (
    <div className="plan-page">
      <div className="plan-actions no-print">
        <button className="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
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
                  </td>
                </tr>
              ))}
              {plan.sheets.map((s) => (
                <tr key={`${s.stock.id}${s.species.id}`}>
                  <td className="num">{s.count}</td>
                  <td>{s.stock.name}, 4' x 8' sheet</td>
                  <td>{s.species.name}</td>
                  <td className="muted small">
                    Estimate, about {Math.round(s.areaUsed * 100)}% of the wood used.
                  </td>
                </tr>
              ))}
              {plan.screws.map((s) => (
                <tr key={s.screw.id}>
                  <td className="num">
                    {s.boxes} box{s.boxes > 1 ? "es" : ""}
                  </td>
                  <td>{s.screw.name}</td>
                  <td>Box of {s.screw.boxOf}</td>
                  <td className="muted small">{s.count} needed</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h2>Cut list</h2>
          <table className="cut-list">
            <thead>
              <tr>
                <th>Qty</th>
                <th>Part</th>
                <th>Stock</th>
                <th>Species</th>
                <th className="num">Length</th>
                <th className="num">Width</th>
                <th className="num">Thick</th>
                <th>Cuts and tools</th>
              </tr>
            </thead>
            <tbody>
              {plan.cutList.map((g) => (
                <tr key={g.key}>
                  <td className="num">{g.qty}</td>
                  <td>{[...new Set(g.parts.map((p) => p.name))].join(", ")}</td>
                  <td>{g.stock.name}</td>
                  <td>{g.species.name}</td>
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
        </section>

        {plan.boards.length > 0 && (
          <section className="board-layout">
            <h2>How to cut your boards</h2>
            <p className="muted small">
              Each bar is one board as bought. Cuts allow {formatLength(project.settings.kerf)} for the saw blade.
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
                        title={`${c.name}: ${formatLength(c.length)}`}
                      >
                        <span>
                          {c.name} {formatLength(c.length)}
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

        {plan.assembly.length > 0 && (
          <section>
            <h2>Assembly</h2>
            <ol className="assembly">
              {plan.assembly.map((s) => (
                <li key={s.joint.id}>
                  <b>
                    Attach {s.a.name} to {s.b.name}
                  </b>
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

        <section>
          <h2>Tools you'll use</h2>
          <ul className="tools-used">
            {plan.toolsUsed.map((t) => (
              <li key={t.id}>{t.name}</li>
            ))}
          </ul>
        </section>
      </article>
    </div>
  );
}
