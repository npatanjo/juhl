import { useState } from "react";
import {
  EDGES,
  EDGE_PRESETS,
  FACE_LABEL,
  FEATURE_MENU,
  FEATURE_NAME,
  describeFeature,
  edgeLabel,
  faceFrame,
  featureIssues,
  type Dims,
  type EdgeId,
  type FaceId,
  type Feature,
} from "../core/features";
import { getStock } from "../core/catalog";
import { isMade, localSize, type Part } from "../core/model";
import { formatLength, inches, type Ticks } from "../core/units";
import { useStore } from "../store";
import { LengthInput } from "./LengthInput";

/** Boards (not sheets or made parts) can be made round. */
export const canMakeRound = (p: Part) => !isMade(p) && getStock(p.stockId).kind === "board";

/** The "Cuts and shaping" section of the part panel. */
export function FeatureList({ part, jointCuts }: { part: Part; jointCuts: Feature[] }) {
  const addFeature = useStore((s) => s.addFeature);
  const selected = useStore((s) => s.selectedFeature);
  const selectFeature = useStore((s) => s.selectFeature);
  const picked = useStore((s) => s.pickedFace);
  const features = part.features ?? [];
  const dims = localSize(part);
  return (
    <>
      <h3>Cuts and shaping</h3>
      <div className="add-cut">
        <select
          value=""
          aria-label="Add a cut"
          onChange={(e) => {
            if (e.target.value === "round") useStore.getState().turnBoardRound(part.id);
            else if (e.target.value) addFeature(part.id, e.target.value as Feature["type"]);
          }}
        >
          <option value="">+ Add a cut or shape…</option>
          {FEATURE_MENU.map((m) => (
            <option key={m.type} value={m.type} title={m.hint}>
              {m.label}
            </option>
          ))}
          {canMakeRound(part) && (
            <option value="round" title="Turn this board into a cylinder you can reshape. The board becomes its turning blank.">
              Make round (turned)
            </option>
          )}
        </select>
      </div>
      <p className="muted small">
        {picked?.partId === part.id
          ? `New cuts start on ${FACE_LABEL[picked.face]} (the face you clicked).`
          : "Tip: click the selected part again on a face to start new cuts there."}
      </p>
      {features.length === 0 && jointCuts.length === 0 && <p className="muted small">No cuts yet. The part is a plain board.</p>}
      <ul className="feature-list">
        {features.map((f) => {
          const open = selected?.partId === part.id && selected.featureId === f.id;
          const issues = featureIssues(f, dims);
          return (
            <li key={f.id} className={`feature-card${open ? " open" : ""}${issues.length ? " has-issue" : ""}`}>
              <button
                className="feature-head"
                onClick={() => selectFeature(open ? null : { partId: part.id, featureId: f.id })}
                title={describeFeature(f, dims)}
              >
                <span className="caret">{open ? "▾" : "▸"}</span>
                <b>{FEATURE_NAME[f.type]}</b>
                <span className="muted small summary">{describeFeature(f, dims)}</span>
                {issues.length > 0 && <span className="badge warn">!</span>}
              </button>
              {open && <FeatureFields part={part} feature={f} dims={dims} />}
              {open && issues.length > 0 && (
                <ul className="issues">
                  {issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {jointCuts.map((f) => (
          <li key={f.id} className="feature-card joint-cut">
            <button
              className="feature-head"
              onClick={() =>
                selectFeature(selected?.featureId === f.id ? null : { partId: part.id, featureId: f.id })
              }
            >
              <span className="caret">⚙</span>
              <b>{FEATURE_NAME[f.type]}</b>
              <span className="muted small summary">{describeFeature(f, dims)} · made by a joint</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function FeatureFields({ part, feature: f, dims }: { part: Part; feature: Feature; dims: Dims }) {
  const update = useStore((s) => s.updateFeature);
  const remove = useStore((s) => s.removeFeature);
  const set = (patch: Partial<Feature>) => update(part.id, f.id, patch);
  const setOpt = useStore((s) => s.setViewOption);
  const [L, T] = dims;
  return (
    <div className="feature-fields">
      {f.type === "end-cut" && (
        <>
          <SideSelect label="End" value={f.end} options={["end1", "end2"]} part={part} onChange={(end) => set({ end })} />
          <div className="field-row">
            <AngleField label="Miter (across the width)" value={Math.abs(f.miter)} onChange={(a) => set({ miter: Math.sign(f.miter || 1) * a })} />
            <label className="field">
              Short side
              <select value={f.miter >= 0 ? "edge2" : "edge1"} onChange={(e) => set({ miter: (e.target.value === "edge2" ? 1 : -1) * Math.abs(f.miter) })}>
                <option value="edge1">Edge 1</option>
                <option value="edge2">Edge 2</option>
              </select>
            </label>
          </div>
          <div className="field-row">
            <AngleField label="Bevel (through the thickness)" value={Math.abs(f.bevel)} onChange={(a) => set({ bevel: Math.sign(f.bevel || 1) * a })} />
            <label className="field">
              Short side
              <select value={f.bevel >= 0 ? "face1" : "face2"} onChange={(e) => set({ bevel: (e.target.value === "face1" ? 1 : -1) * Math.abs(f.bevel) })}>
                <option value="face1">Face 1</option>
                <option value="face2">Face 2</option>
              </select>
            </label>
          </div>
          <div className="btn-row compact">
            {[0, 15, 22.5, 30, 45].map((a) => (
              <button key={a} onClick={() => set({ miter: Math.sign(f.miter || 1) * a })}>
                {a}°
              </button>
            ))}
          </div>
          <p className="muted small">The part's length is measured to the long point.</p>
        </>
      )}
      {f.type === "taper" && (
        <>
          <SideSelect label="Taper side" value={f.side} options={["edge1", "edge2", "face1", "face2"]} part={part} onChange={(side) => set({ side })} />
          <div className="field-row">
            <Len label="Starts (from End 1)" value={f.from} min={0} max={L} onChange={(from) => set({ from })} />
            <Len label="Ends (from End 1)" value={f.to} min={0} max={L} onChange={(to) => set({ to })} />
          </div>
          <div className="field-row">
            <Len label="Removed at start" value={f.depthFrom} min={0} onChange={(depthFrom) => set({ depthFrom })} />
            <Len label="Removed at end" value={f.depthTo} min={0} onChange={(depthTo) => set({ depthTo })} />
          </div>
        </>
      )}
      {f.type === "notch" && (
        <>
          <SideSelect label="Cut into" value={f.side} options={["edge1", "edge2", "end1", "end2"]} part={part} onChange={(side) => set({ side, at: 0 })} />
          <div className="field-row">
            <Len label={`From ${f.side.startsWith("edge") ? "End 1" : "Edge 1"}`} value={f.at} min={0} onChange={(at) => set({ at })} />
            <Len label="Length" value={f.length} min={1} onChange={(length) => set({ length })} />
          </div>
          <div className="field-row">
            <Len label="Depth into part" value={f.depth} min={1} onChange={(depth) => set({ depth })} />
            <Len label="Through thickness" value={Math.min(f.faceDepth, T)} min={1} max={T} onChange={(faceDepth) => set({ faceDepth })} />
          </div>
          {f.faceDepth < T && <SideSelect label="Cut from" value={f.face} options={["face1", "face2"]} part={part} onChange={(face) => set({ face })} />}
          <div className="btn-row compact">
            <button onClick={() => set({ at: 0 })}>At End 1 corner</button>
            <button onClick={() => set({ at: faceFrame(f.side, dims).su - f.length })}>At End 2 corner</button>
            <button onClick={() => set({ faceDepth: T })}>Full thickness</button>
            <button onClick={() => set({ faceDepth: Math.round(T / 2) })}>Half (lap)</button>
          </div>
        </>
      )}
      {f.type === "dado" && (
        <>
          <SideSelect label="In" value={f.face} options={["face1", "face2", "edge1", "edge2"]} part={part} onChange={(face) => set({ face })} />
          <div className="field-row three">
            <Len label="From End 1" value={f.at} min={0} max={L} onChange={(at) => set({ at })} />
            <Len label="Width" value={f.width} min={1} onChange={(width) => set({ width })} />
            <Len label="Depth" value={f.depth} min={1} onChange={(depth) => set({ depth })} />
          </div>
          <WidthPresets onPick={(width) => set({ width })} />
        </>
      )}
      {f.type === "groove" && (
        <>
          <SideSelect label="In" value={f.face} options={["face1", "face2", "edge1", "edge2"]} part={part} onChange={(face) => set({ face, at: Math.min(f.at, Math.max(0, faceFrame(face, dims).sv - f.width)) })} />
          <div className="field-row three">
            <Len label={`From ${f.face.startsWith("face") ? "Edge 1" : "Face 2"}`} value={f.at} min={0} onChange={(at) => set({ at })} />
            <Len label="Width" value={f.width} min={1} onChange={(width) => set({ width })} />
            <Len label="Depth" value={f.depth} min={1} onChange={(depth) => set({ depth })} />
          </div>
          <WidthPresets onPick={(width) => set({ width })} />
        </>
      )}
      {f.type === "rabbet" && (
        <>
          <div className="field-row">
            <SideSelect label="On" value={f.face} options={["face1", "face2"]} part={part} onChange={(face) => set({ face })} />
            <SideSelect label="Along" value={f.side} options={["edge1", "edge2", "end1", "end2"]} part={part} onChange={(side) => set({ side })} />
          </div>
          <div className="field-row">
            <Len label="Width" value={f.width} min={1} onChange={(width) => set({ width })} />
            <Len label="Depth" value={f.depth} min={1} max={T} onChange={(depth) => set({ depth })} />
          </div>
        </>
      )}
      {f.type === "mortise" && <RectOnFace f={f} part={part} dims={dims} set={set} />}
      {f.type === "hole" && (
        <>
          <SideSelect label="Drill into" value={f.face} options={["face1", "face2", "edge1", "edge2", "end1", "end2"]} part={part} onChange={(face) => {
            const fr = faceFrame(face, dims);
            set({ face, u: Math.round(fr.su / 2), v: Math.round(fr.sv / 2) });
          }} />
          <div className="field-row">
            <Len label={`Center from ${faceFrame(f.face, dims).uFrom}`} value={f.u} min={0} onChange={(u) => set({ u })} />
            <Len label={`Center from ${faceFrame(f.face, dims).vFrom}`} value={f.v} min={0} onChange={(v) => set({ v })} />
          </div>
          <div className="field-row">
            <Len label="Diameter" value={f.diameter} min={1} onChange={(diameter) => set({ diameter })} />
            <label className="field">
              Depth
              <select value={f.through ? "through" : "blind"} onChange={(e) => set({ through: e.target.value === "through" })}>
                <option value="through">All the way through</option>
                <option value="blind">Partway</option>
              </select>
            </label>
          </div>
          {!f.through && <Len label="How deep" value={f.depth} min={1} onChange={(depth) => set({ depth })} />}
          <div className="btn-row compact">
            <button onClick={() => {
              const fr = faceFrame(f.face, dims);
              set({ u: Math.round(fr.su / 2), v: Math.round(fr.sv / 2) });
            }}>Center it</button>
          </div>
        </>
      )}
      {f.type === "edge-profile" && <EdgePicker f={f} set={set} />}
      {f.type === "hole-row" && (
        <>
          <SideSelect label="Drill into" value={f.face} options={["face1", "face2", "edge1", "edge2", "end1", "end2"]} part={part} onChange={(face) => {
            const fr = faceFrame(face, dims);
            set({ face, u: Math.min(f.u, fr.su), v: Math.min(f.v, fr.sv), depth: Math.min(f.depth, fr.maxDepth) });
          }} />
          <div className="field-row">
            <Len label={`First from ${faceFrame(f.face, dims).uFrom}`} value={f.u} min={0} onChange={(u) => set({ u })} />
            <Len label={`First from ${faceFrame(f.face, dims).vFrom}`} value={f.v} min={0} onChange={(v) => set({ v })} />
          </div>
          <div className="field-row three">
            <label className="field">
              How many
              <input
                type="number"
                min={1}
                max={200}
                value={f.count}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => set({ count: Math.max(1, Math.min(200, Math.round(Number(e.target.value) || 1))) })}
              />
            </label>
            <Len label="Apart" value={f.spacing} min={1} onChange={(spacing) => set({ spacing })} />
            <label className="field">
              Running
              <select value={f.along} onChange={(e) => set({ along: e.target.value as "u" | "v" })}>
                <option value="u">Along {faceFrame(f.face, dims).uFrom === "End 1" ? "the length" : "the width"}</option>
                <option value="v">Across</option>
              </select>
            </label>
          </div>
          <div className="field-row">
            <Len label="Diameter" value={f.diameter} min={1} onChange={(diameter) => set({ diameter })} />
            {f.through ? (
              <label className="field">
                Depth
                <button onClick={() => set({ through: false })}>Through</button>
              </label>
            ) : (
              <Len label="How deep" value={f.depth} min={1} onChange={(depth) => set({ depth })} />
            )}
          </div>
          <div className="btn-row compact">
            <button
              onClick={() => {
                const fr = faceFrame(f.face, dims);
                const span = f.along === "u" ? fr.su : fr.sv;
                const room = span - 2 * inches(2);
                const count = Math.max(2, Math.floor(room / f.spacing) + 1);
                const start = Math.round((span - (count - 1) * f.spacing) / 2);
                set(f.along === "u" ? { count, u: start } : { count, v: start });
              }}
              title="As many as fit with 2 inches clear at each end, centered"
            >
              Fill and center
            </button>
            <button onClick={() => set({ diameter: inches(1 / 4), spacing: inches(1.25), depth: inches(3 / 8), through: false })}>Shelf pins</button>
            {!f.through && <button onClick={() => set({ through: true })}>Through</button>}
          </div>
        </>
      )}
      {f.type === "profile" && (
        <>
          <p className="muted small">
            {f.points.length} points on {FACE_LABEL[f.face]}, {f.through ? "cut all the way through" : `${formatLength(f.depth)} deep`}.
          </p>
          <div className="btn-row">
            <button className="primary" onClick={() => setOpt({ dialog: { kind: "sketch", partId: part.id, featureId: f.id } })}>
              Edit the sketch
            </button>
          </div>
        </>
      )}
      {f.type === "part-cut" && (
        <>
          <p className="muted small">
            {f.mode === "butt" ? `Trimmed back to meet ${f.toName}.` : `Notched to fit around ${f.toName}.`} The cut stays with this part; if you move {f.toName}, fit it again.
          </p>
          <div className="btn-row">
            <div className="seg">
              <button className={f.mode === "butt" ? "active" : ""} onClick={() => f.mode !== "butt" && useStore.getState().cutToPart(part.id, f.to, "butt", f.id)}>
                Trim to meet
              </button>
              <button className={f.mode === "notch" ? "active" : ""} onClick={() => f.mode !== "notch" && useStore.getState().cutToPart(part.id, f.to, "notch", f.id)}>
                Notch around
              </button>
            </div>
            <button onClick={() => useStore.getState().cutToPart(part.id, f.to, f.mode, f.id)} disabled={!useStore.getState().project.parts.some((p) => p.id === f.to)} title={`Work the cut out again from where ${f.toName} is now`}>
              Fit again
            </button>
          </div>
        </>
      )}
      {f.type === "arc" && (
        <>
          <SideSelect label="Cut into" value={f.side} options={["edge1", "edge2", "end1", "end2"]} part={part} onChange={(side) => {
            const su = faceFrame(side, dims).su;
            set({ side, from: Math.round(su * 0.15), to: Math.round(su * 0.85) });
          }} />
          <div className="field-row three">
            <Len label={`Starts (from ${f.side.startsWith("edge") ? "End 1" : "Edge 1"})`} value={f.from} min={0} onChange={(from) => set({ from })} />
            <Len label="Ends" value={f.to} min={0} onChange={(to) => set({ to })} />
            <Len label="Depth at middle" value={f.rise} min={1} onChange={(rise) => set({ rise })} />
          </div>
        </>
      )}
      <div className="btn-row">
        <button className="danger" onClick={() => remove(part.id, f.id)}>
          Remove {FEATURE_NAME[f.type].toLowerCase()}
        </button>
      </div>
    </div>
  );
}

function RectOnFace({ f, part, dims, set }: { f: Extract<Feature, { type: "mortise" }>; part: Part; dims: Dims; set: (p: Partial<Feature>) => void }) {
  const fr = faceFrame(f.face, dims);
  return (
    <>
      <SideSelect label="Cut into" value={f.face} options={["face1", "face2", "edge1", "edge2", "end1", "end2"]} part={part} onChange={(face) => {
        const g = faceFrame(face, dims);
        const du = Math.min(f.du, g.su);
        const dv = Math.min(f.dv, g.sv);
        set({ face, du, dv, u: Math.round((g.su - du) / 2), v: Math.round((g.sv - dv) / 2), depth: Math.min(f.depth, g.maxDepth) });
      }} />
      <div className="field-row">
        <Len label={`From ${fr.uFrom}`} value={f.u} min={0} onChange={(u) => set({ u })} />
        <Len label={`From ${fr.vFrom}`} value={f.v} min={0} onChange={(v) => set({ v })} />
      </div>
      <div className="field-row three">
        <Len label="Length" value={f.du} min={1} onChange={(du) => set({ du })} />
        <Len label="Width" value={f.dv} min={1} onChange={(dv) => set({ dv })} />
        <Len label="Depth" value={f.depth} min={1} onChange={(depth) => set({ depth })} />
      </div>
      <div className="btn-row compact">
        <button onClick={() => set({ u: Math.round((fr.su - f.du) / 2), v: Math.round((fr.sv - f.dv) / 2) })}>Center it</button>
        <button onClick={() => set({ depth: fr.maxDepth })}>Through</button>
      </div>
    </>
  );
}

function EdgePicker({ f, set }: { f: Extract<Feature, { type: "edge-profile" }>; set: (p: Partial<Feature>) => void }) {
  const [showAll, setShowAll] = useState(false);
  const toggle = (id: EdgeId) => set({ edges: f.edges.includes(id) ? f.edges.filter((e) => e !== id) : [...f.edges, id] });
  return (
    <>
      <div className="field-row">
        <label className="field">
          Profile
          <select value={f.profile} onChange={(e) => set({ profile: e.target.value as "chamfer" | "round" | "cove" })}>
            <option value="round">Round-over</option>
            <option value="chamfer">Chamfer (45°)</option>
            <option value="cove">Cove (hollow)</option>
          </select>
        </label>
        <Len label={f.profile === "chamfer" ? "Size" : "Radius"} value={f.size} min={1} onChange={(size) => set({ size })} />
      </div>
      <div className="btn-row compact">
        {[1 / 16, 1 / 8, 1 / 4, 3 / 8, 1 / 2].map((x) => (
          <button key={x} onClick={() => set({ size: inches(x) })}>
            {x === 1 / 16 ? '1/16"' : x === 1 / 8 ? '1/8"' : x === 1 / 4 ? '1/4"' : x === 3 / 8 ? '3/8"' : '1/2"'}
          </button>
        ))}
      </div>
      <p className="muted small">Edges</p>
      <div className="btn-row compact">
        {EDGE_PRESETS.map((p) => (
          <button
            key={p.label}
            className={p.edges.length === f.edges.length && p.edges.every((e) => f.edges.includes(e)) ? "active" : ""}
            onClick={() => set({ edges: p.edges })}
          >
            {p.label}
          </button>
        ))}
        <button className="link" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Hide edge list" : "Pick edges…"}
        </button>
      </div>
      {showAll && (
        <div className="edge-grid">
          {(["long", "end", "corner"] as const).map((g) => (
            <div key={g}>
              <div className="muted small">{g === "long" ? "Long edges" : g === "end" ? "Across the ends" : "Corners (through the thickness)"}</div>
              {EDGES.filter((e) => e.group === g).map((e) => (
                <label key={e.id} className="check">
                  <input type="checkbox" checked={f.edges.includes(e.id)} onChange={() => toggle(e.id)} />
                  {edgeLabel(e.id)}
                </label>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function WidthPresets({ onPick }: { onPick: (t: Ticks) => void }) {
  const opts: [string, number][] = [
    ['1/4"', 1 / 4],
    ['23/32" ply', 23 / 32],
    ['3/4"', 3 / 4],
    ['1"', 1],
    ['1-1/2"', 1.5],
  ];
  return (
    <div className="btn-row compact">
      <span className="muted small">Width:</span>
      {opts.map(([l, v]) => (
        <button key={l} onClick={() => onPick(inches(v))}>
          {l}
        </button>
      ))}
    </div>
  );
}

function Len(props: { label: string; value: Ticks; min?: Ticks; max?: Ticks; onChange: (t: Ticks) => void }) {
  return (
    <label className="field">
      {props.label}
      <LengthInput value={props.value} min={props.min} max={props.max} onChange={props.onChange} aria-label={props.label} />
    </label>
  );
}

export function AngleField(props: { label: string; value: number; min?: number; max?: number; onChange: (deg: number) => void }) {
  const { min = 0, max = 75 } = props;
  const [text, setText] = useState<string | null>(null);
  const apply = () => {
    if (text === null) return;
    const n = Number(text.replace(/[°\s]/g, ""));
    if (Number.isFinite(n) && n >= min && n <= max) props.onChange(Math.round(n * 100) / 100);
    setText(null);
  };
  return (
    <label className="field">
      {props.label}
      <input
        className="angle-input"
        value={text ?? `${props.value}°`}
        aria-label={props.label}
        onFocus={(e) => {
          setText(String(props.value));
          requestAnimationFrame(() => e.target.select());
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setText(null);
            (e.target as HTMLInputElement).blur();
          }
          e.stopPropagation();
        }}
      />
    </label>
  );
}

/** A select of faces that tints the face in 3D while you point at it. */
function SideSelect<T extends FaceId>(props: { label: string; value: T; options: T[]; part: Part; onChange: (v: T) => void }) {
  const setOpt = useStore((s) => s.setViewOption);
  return (
    <label
      className="field"
      onMouseEnter={() => setOpt({ hoverFace: { partId: props.part.id, face: props.value } })}
      onMouseLeave={() => setOpt({ hoverFace: null })}
    >
      {props.label}
      <select value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map((o) => (
          <option key={o} value={o}>
            {FACE_LABEL[o]}
          </option>
        ))}
      </select>
    </label>
  );
}
