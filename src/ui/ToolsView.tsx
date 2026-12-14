import { useState } from "react";
import { defaultTools, type Capability, type Operation, type Tool, type ToolKind } from "../core/tools";
import { formatLength, inches, parseLength } from "../core/units";
import { useStore } from "../store";
import { LengthInput } from "./LengthInput";

const OP_LABEL: Record<Operation, string> = {
  crosscut: "Crosscut boards",
  rip: "Rip boards",
  "sheet-cut": "Cut sheets",
  "rough-cut": "Rough cuts",
  "metal-cut": "Cut metal",
  drill: "Drill holes",
  drive: "Drive screws",
  "pocket-hole": "Pocket holes",
  "curve-cut": "Cut curves",
  rout: "Rout dados and edges",
  chisel: "Chop and pare",
  plane: "Plane edges",
  shape: "Shape curves",
  sand: "Sand and ease edges",
  turn: "Turn wood (largest diameter, longest piece)",
  "bore-long": "Bore long holes",
  throw: "Throw clay (tallest piece)",
  fire: "Fire clay (chamber width, height)",
  spin: "Spin sheet metal",
  "metal-turn": "Turn metal",
  "bend-tube": "Bend tube (largest tube)",
  "bend-wood": "Bend laminations",
  sew: "Sew",
  upholster: "Upholster",
  "cut-foam": "Cut foam",
  leather: "Work leather",
  "print-3d": "3D print (bed width, depth)",
};

const ACCURACY = ["", "Rough", "Good", "Fine"];
const SPEED = ["", "Slow", "Medium", "Fast"];

const SECTIONS: { title: string; kinds: ToolKind[] }[] = [
  { title: "Saws and power tools", kinds: ["saw", "drill", "driver"] },
  { title: "Router and router bits", kinds: ["router"] },
  { title: "Lathe, wheel, kiln and other machines", kinds: ["machine"] },
  { title: "Jigs, clamps and hand tools", kinds: ["jig", "clamp", "hand", "measure"] },
  { title: "Drill bits", kinds: ["bit"] },
];

export function ToolsView() {
  const tools = useStore((s) => s.tools);
  const setTools = useStore((s) => s.setTools);
  const update = (id: string, patch: Partial<Tool>) => setTools(tools.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const updateCap = (id: string, i: number, patch: Partial<Capability>) =>
    setTools(tools.map((t) => (t.id === id ? { ...t, caps: t.caps.map((c, k) => (k === i ? { ...c, ...patch } : c)) } : t)));
  const remove = (id: string) => setTools(tools.filter((t) => t.id !== id));

  return (
    <div className="tools-page">
      <div className="tools-intro">
        <h1>My tools</h1>
        <p className="muted">
          Plans only use tools that are checked. Limits like cut depth decide how each cut is made. Entries marked{" "}
          <span className="badge assumed">check</span> are typical values. Change them to match your tools.
        </p>
      </div>
      {SECTIONS.map((sec) => {
        const list = tools.filter((t) => sec.kinds.includes(t.kind));
        return (
          <section key={sec.title} className="tool-section">
            <h2>{sec.title}</h2>
            {sec.kinds.includes("bit") ? (
              <BitGrid bits={list} update={update} remove={remove} />
            ) : (
              <table className="tool-table">
                <thead>
                  <tr>
                    <th>Own it</th>
                    <th>Tool</th>
                    <th>What it can do</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((t) => (
                    <tr key={t.id} className={t.owned ? "" : "not-owned"}>
                      <td>
                        <input
                          type="checkbox"
                          checked={t.owned}
                          aria-label={`I own a ${t.name}`}
                          onChange={(e) => update(t.id, { owned: e.target.checked })}
                        />
                      </td>
                      <td>
                        <input
                          className="tool-name"
                          value={t.name}
                          onChange={(e) => update(t.id, { name: e.target.value })}
                        />
                        {t.assumed && (
                          <button
                            className="badge assumed"
                            title="Typical values. Click once you've checked them against your tool."
                            onClick={() => update(t.id, { assumed: false })}
                          >
                            check
                          </button>
                        )}
                        {t.notes && <div className="muted small">{t.notes}</div>}
                      </td>
                      <td>
                        {t.caps.length === 0 && <span className="muted small">Helps with setup and assembly.</span>}
                        {t.caps.map((c, i) => (
                          <div key={i} className="cap">
                            <span className="cap-op">{OP_LABEL[c.op]}</span>
                            {c.maxDepth === undefined ? (
                              <span />
                            ) : (
                              <label>
                                max depth{" "}
                                <LengthInput
                                  value={c.maxDepth}
                                  min={1}
                                  onChange={(v) => updateCap(t.id, i, { maxDepth: v })}
                                  aria-label={`${t.name} ${OP_LABEL[c.op]} max depth`}
                                />
                              </label>
                            )}
                            {c.maxBevel !== undefined && (
                              <label title="Steepest bevel (blade tilt)">
                                bevel to{" "}
                                <input
                                  type="number"
                                  min={0}
                                  max={60}
                                  style={{ width: 48 }}
                                  value={c.maxBevel}
                                  onKeyDown={(e) => e.stopPropagation()}
                                  onChange={(e) => updateCap(t.id, i, { maxBevel: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
                                />
                                °
                              </label>
                            )}
                            <label>
                              accuracy{" "}
                              <select
                                value={c.accuracy}
                                onChange={(e) => updateCap(t.id, i, { accuracy: Number(e.target.value) as Capability["accuracy"] })}
                              >
                                {[1, 2, 3].map((n) => (
                                  <option key={n} value={n}>
                                    {ACCURACY[n]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label>
                              speed{" "}
                              <select
                                value={c.speed}
                                onChange={(e) => updateCap(t.id, i, { speed: Number(e.target.value) as Capability["speed"] })}
                              >
                                {[1, 2, 3].map((n) => (
                                  <option key={n} value={n}>
                                    {SPEED[n]}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        ))}
                      </td>
                      <td>
                        {t.id.startsWith("custom-") && (
                          <button className="link danger" onClick={() => remove(t.id)}>
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
      <AddTool onAdd={(t) => setTools([...tools, t])} />
      <p>
        <button
          onClick={() => {
            if (window.confirm("Reset the tool list to the starting set? Your changes will be lost.")) setTools(defaultTools());
          }}
        >
          Reset to starting tools
        </button>
      </p>
    </div>
  );
}

function BitGrid({
  bits,
  update,
  remove,
}: {
  bits: Tool[];
  update: (id: string, p: Partial<Tool>) => void;
  remove: (id: string) => void;
}) {
  const sorted = [...bits].sort((a, b) => (a.bit?.type ?? "").localeCompare(b.bit?.type ?? "") || (a.bit?.diameter ?? 0) - (b.bit?.diameter ?? 0));
  return (
    <>
      <p className="muted small">
        Assumed a standard 29-piece twist bit set (1/16" to 1/2" by 64ths). Uncheck any you don't have.
      </p>
      <div className="bit-grid">
        {sorted.map((t) => (
          <label key={t.id} className={`bit ${t.owned ? "" : "not-owned"}`}>
            <input type="checkbox" checked={t.owned} onChange={(e) => update(t.id, { owned: e.target.checked })} />
            {t.name.replace(" bit", "")}
            {t.id.startsWith("custom-") && (
              <button className="link danger" onClick={() => remove(t.id)} title="Remove">
                ×
              </button>
            )}
          </label>
        ))}
      </div>
    </>
  );
}

const TEMPLATES: Record<string, { kind: ToolKind; caps: Capability[] }> = {
  "Power saw (cuts boards and sheets)": {
    kind: "saw",
    caps: [
      { op: "crosscut", maxDepth: inches(2), accuracy: 2, speed: 3, flipToDeepen: true, maxBevel: 45 },
      { op: "rip", maxDepth: inches(2), accuracy: 2, speed: 3, flipToDeepen: true, maxBevel: 45 },
      { op: "sheet-cut", maxDepth: inches(2), accuracy: 2, speed: 3, maxBevel: 45 },
    ],
  },
  "Crosscut-only saw (miter saw)": {
    kind: "saw",
    caps: [{ op: "crosscut", maxDepth: inches(3.5), accuracy: 3, speed: 3, maxBevel: 45 }],
  },
  "Table saw": {
    kind: "saw",
    caps: [
      { op: "crosscut", maxDepth: inches(3), accuracy: 3, speed: 3, flipToDeepen: true, maxBevel: 45 },
      { op: "rip", maxDepth: inches(3), accuracy: 3, speed: 3, flipToDeepen: true, maxBevel: 45 },
      { op: "sheet-cut", maxDepth: inches(3), accuracy: 3, speed: 3, maxBevel: 45 },
    ],
  },
  "Band saw / scroll saw (curves)": { kind: "saw", caps: [{ op: "curve-cut", maxDepth: inches(6), accuracy: 2, speed: 2 }] },
  "Router": { kind: "router", caps: [{ op: "rout", maxDepth: inches(3 / 4), accuracy: 3, speed: 3 }] },
  "Hand saw": {
    kind: "saw",
    caps: [
      { op: "crosscut", maxDepth: inches(4), accuracy: 2, speed: 1, flipToDeepen: true },
      { op: "rip", maxDepth: inches(4), accuracy: 2, speed: 1, flipToDeepen: true },
    ],
  },
  "Pocket hole jig": { kind: "jig", caps: [{ op: "pocket-hole", accuracy: 2, speed: 3 }] },
  "Other (clamp, square, accessory)": { kind: "hand", caps: [] },
};

function AddTool({ onAdd }: { onAdd: (t: Tool) => void }) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState(Object.keys(TEMPLATES)[0]);
  const [bit, setBit] = useState("");
  const [bitType, setBitType] = useState<"twist" | "spade" | "forstner" | "countersink">("spade");
  const id = () => `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  return (
    <section className="tool-section">
      <h2>Add a tool</h2>
      <div className="add-row">
        <input placeholder="Name, e.g. Miter saw" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={template} onChange={(e) => setTemplate(e.target.value)}>
          {Object.keys(TEMPLATES).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button
          disabled={!name.trim()}
          onClick={() => {
            const t = TEMPLATES[template];
            onAdd({ id: id(), name: name.trim(), kind: t.kind, owned: true, caps: t.caps.map((c) => ({ ...c })) });
            setName("");
          }}
        >
          Add tool
        </button>
      </div>
      <div className="add-row">
        <input placeholder='Bit size, e.g. 3/4' value={bit} onChange={(e) => setBit(e.target.value)} />
        <select value={bitType} onChange={(e) => setBitType(e.target.value as typeof bitType)}>
          <option value="twist">Twist</option>
          <option value="spade">Spade</option>
          <option value="forstner">Forstner</option>
          <option value="countersink">Countersink</option>
        </select>
        <button
          disabled={!parseLength(bit)}
          onClick={() => {
            const d = parseLength(bit)!;
            onAdd({
              id: id(),
              name: `${formatLength(d, { unit: false })}" ${bitType} bit`,
              kind: "bit",
              owned: true,
              caps: [],
              bit: { type: bitType, diameter: d, length: inches(6) },
            });
            setBit("");
          }}
        >
          Add bit
        </button>
      </div>
    </section>
  );
}
