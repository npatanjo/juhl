import { useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  BENT_PRESETS,
  bentOutline,
  defaultBent,
  defaultTube,
  flatFor,
  formDims,
  fairSamples,
  ovalRatio,
  materialChoices,
  TUBE_PRESETS,
  type CushionStyle,
  type Form,
  type FormKind,
  type FormOf,
} from "../core/forms";
import { addTubeCorner, changeMaterial, fairCurve, fairPath, fitMadePart, keepProfileOrder, softMove } from "../core/madeEdit";
import { FOAMS, GLAZES, materialsOf, findMaterial, type MaterialKind } from "../core/materials";
import { madeOf, partIssues, type MadeOf, type MadePart, type Part, type Project } from "../core/model";
import { getSpecies } from "../core/species";
import type { Vec3 } from "../core/geometry";
import { formatLength, inches, type Ticks } from "../core/units";
import { useStore } from "../store";
import { AngleFields, FinishSelect, InfoTip, JointList, PositionFields } from "./Inspector";
import { LengthInput } from "./LengthInput";
import { Icon } from "./icons";
import { SpeciesPicker } from "./SpeciesPicker";

const KIND_LABEL: Record<MadeOf, string> = { wood: "Wood", clay: "Clay", metal: "Metal", shade: "Shade", fabric: "Fabric", leather: "Leather" };

/** Replace one part in the project. */
const replacing = (id: string, fn: (p: Part) => Part) => (pr: Project): Project => ({ ...pr, parts: pr.parts.map((x) => (x.id === id ? fn(x) : x)) });

interface FieldProps<K extends FormKind> {
  part: MadePart;
  form: FormOf<K>;
  kind: MadeOf;
  setForm: (f: Form) => void;
}

/** The shape's own settings, one panel per kind of made part (the compiler wants one for every kind). */
const FIELDS: { [K in FormKind]: (p: FieldProps<K>) => React.ReactNode } = {
  turned: (p) => <TurnedFields {...p} />,
  tube: (p) => <TubeFields {...p} />,
  bent: (p) => <BentFields {...p} />,
  cushion: (p) => <CushionFields {...p} />,
  hardware: (p) => <HardwareFields {...p} />,
};

function ShapeFields<K extends FormKind>(p: FieldProps<K>) {
  return <>{(FIELDS[p.form.kind as K] as (p: FieldProps<K>) => React.ReactNode)(p)}</>;
}

/** The properties panel for a made part. */
export function MadePartEditor({ part }: { part: MadePart }) {
  const updatePart = useStore((s) => s.updatePart);
  const commit = useStore((s) => s.commit);
  const allJoints = useStore((s) => s.project.joints);
  const joints = allJoints.filter((j) => j.a === part.id || j.b === part.id);
  const form = part.form;
  const kind = madeOf(part);
  const issues = partIssues(part);
  const d = formDims(form, part.length, part.width);
  // The store fits the new shape to the part (its size follows the shape).
  const setForm = (f: Form) => commit(replacing(part.id, (p) => ({ ...p, form: f })));
  const mat = findMaterial(part.materialId);

  return (
    <>
      <input
        className="title-input"
        value={part.name}
        aria-label="Part name"
        onChange={(e) => updatePart(part.id, { name: e.target.value })}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <p className="muted small sub-title">{summary(part, d)}</p>

      {materialChoices(form).length > 1 && (
        <div className="seg" role="radiogroup" aria-label="Made of">
          {materialChoices(form).map((k) => (
            <button key={k} role="radio" aria-checked={k === kind} className={k === kind ? "active" : ""} onClick={() => commit(replacing(part.id, (p) => changeMaterial(p, k)))}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
      {kind === "wood" ? (
        <>
          <SpeciesPicker group="hardwood" all value={part.speciesId} onChange={(speciesId) => updatePart(part.id, { speciesId })} />
          <FinishSelect value={part.finishId} onChange={(finishId) => updatePart(part.id, { finishId })} />
        </>
      ) : (
        <MaterialSwatches kind={kind as MaterialKind} value={part.materialId} onChange={(materialId) => updatePart(part.id, { materialId })} />
      )}
      {form.kind === "turned" && kind === "clay" && (
        <label className="field">
          Glaze
          <select value={form.glaze ?? "none"} onChange={(e) => updatePart(part.id, { form: { ...form, glaze: e.target.value } })}>
            {GLAZES.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <SizeFields part={part} />

      <ShapeFields part={part} form={form} kind={kind} setForm={setForm} />

      <PositionFields part={part} />
      <AngleFields part={part} />

      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      {joints.length > 0 && <JointList joints={joints} />}
      {mat?.kind === "clay" && <p className="muted small hint-block">Draw it at its finished, fired size. The plan scales the throwing template up for shrinkage ({Math.round((mat.shrink ?? 0.12) * 100)}% for this clay).</p>}
    </>
  );
}

function summary(p: MadePart, d: Ticks[]): string {
  const f = p.form;
  const what = findMaterial(p.materialId)?.name.toLowerCase() ?? getSpecies(p.speciesId).name.toLowerCase();
  switch (f.kind) {
    case "turned":
      return ovalRatio(f) < 1
        ? `${formatLength(d[0])} long, oval ${formatLength(d[2])} × ${formatLength(d[1])}, ${what}`
        : `${formatLength(d[0])} tall × ${formatLength(d[2])} round, ${what}`;
    case "tube":
      return `${formatLength(f.od)} tube, ${what}`;
    case "cushion":
      return `${formatLength(d[0])} × ${formatLength(d[2])} × ${formatLength(f.thick)}, ${what}`;
    default:
      return `${formatLength(d[0])} × ${formatLength(d[2])}, ${what}`;
  }
}

function MaterialSwatches({ kind, value, onChange }: { kind: MaterialKind; value: string | undefined; onChange: (id: string) => void }) {
  const list = materialsOf(kind);
  const cur = findMaterial(value);
  return (
    <div className="field">
      {KIND_LABEL[kind]}
      <div className="swatch-row" role="radiogroup" aria-label={KIND_LABEL[kind]}>
        {list.map((m) => (
          <button
            key={m.id}
            role="radio"
            aria-checked={m.id === value}
            className={`mat-swatch${m.id === value ? " active" : ""}${m.metalness > 0.5 ? " metal" : ""}`}
            style={{ background: m.color }}
            title={m.name}
            onClick={() => onChange(m.id)}
          />
        ))}
      </div>
      <span className="small">{cur?.name ?? "Pick one"}</span>
    </div>
  );
}

function SizeFields({ part }: { part: MadePart }) {
  const updatePart = useStore((s) => s.updatePart);
  const setPartExpr = useStore((s) => s.setPartExpr);
  const f = part.form;
  const oval = f.kind === "turned" && ovalRatio(f) < 1;
  const [lName, wName] =
    f.kind === "turned"
      ? oval
        ? ["Length", "Width"]
        : ["Height", "Diameter"]
      : f.kind === "hardware"
        ? f.model === "swivel-base"
          ? ["Height", "Spread"]
          : f.model === "lamp-kit"
            ? ["Harp height", "Harp width"]
            : f.model === "shelf-bracket"
              ? ["Depth", "Height"]
              : ["Length", "Width"]
        : f.kind === "tube"
          ? ["Length", "Depth"]
          : ["Length", "Width"];
  return (
    <>
      <h3>
        Size
        <InfoTip text="Stretches the whole shape. Drag the dots on the part to do the same." />
      </h3>
      <div className="field-row">
        <label className="field">
          {lName}
          <LengthInput value={part.length} min={inches(1 / 4)} expr={part.exprs?.length} onExpr={(e) => setPartExpr(part.id, "length", e)} onChange={(length) => updatePart(part.id, { length })} aria-label={lName} />
        </label>
        <label className="field">
          {wName}
          <LengthInput value={part.width} min={inches(1 / 4)} expr={part.exprs?.width} onExpr={(e) => setPartExpr(part.id, "width", e)} onChange={(width) => updatePart(part.id, { width })} aria-label={wName} />
        </label>
        {oval && f.kind === "turned" && (
          <label className="field">
            Thickness
            <LengthInput
              value={Math.max(1, Math.round(part.width * ovalRatio(f)))}
              min={inches(1 / 8)}
              max={part.width}
              onChange={(t) => updatePart(part.id, { form: { ...f, flat: flatFor(t, part.width) } })}
              aria-label="Thickness"
            />
          </label>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Turned

function TurnedFields({ part, form, kind, setForm }: FieldProps<"turned">) {
  const hollow = !!form.wall;
  const oval = ovalRatio(form) < 1;
  return (
    <>
      {kind === "wood" && !hollow && (
        <>
          <h3>
            Section
            <InfoTip text="Oval pieces are flattened rounds, like mid-century chair arms and legs. They're shaped by hand from a board (bandsaw or jigsaw, then spokeshave and rasp), not turned." />
          </h3>
          <div className="seg" role="radiogroup" aria-label="Section">
            <button role="radio" aria-checked={!oval} className={!oval ? "active" : ""} onClick={() => setForm({ ...form, flat: undefined })}>
              Round
            </button>
            <button role="radio" aria-checked={oval} className={oval ? "active" : ""} onClick={() => !oval && setForm({ ...form, flat: flatFor(Math.max(4, Math.round((part.width * 0.6) / 4) * 4), part.width) })}>
              Oval
            </button>
          </div>
        </>
      )}
      <h3>
        Profile
        <InfoTip text="Drag the dots to shape it. Click the outline to add a dot, double-click a dot for a sharp corner, Delete removes the picked dot." />
      </h3>
      <CurveEditor
        part={part}
        mode="turned"
        points={form.profile.map((p) => ({ a: p.x, b: p.r, sharp: p.sharp }))}
        wall={form.wall}
        onPoints={(pts) => ({ ...form, profile: pts.map((p) => ({ x: p.a, r: Math.max(0, p.b), ...(p.sharp ? { sharp: true } : {}) })) })}
        labels={ovalRatio(form) < 1 ? ["From the end", "Width"] : ["From bottom", "Diameter"]}
      />
      {kind !== "shade" && (
        <label className="check-row">
          <input type="checkbox" checked={hollow} onChange={(e) => setForm(e.target.checked ? { ...form, wall: inches(kind === "metal" ? 1 / 16 : 5 / 16), base: inches(3 / 8), bore: undefined } : { ...form, wall: undefined, base: undefined, openBottom: undefined })} />
          Hollow{kind === "clay" ? " (thrown)" : kind === "metal" ? " (spun from sheet)" : ""}
        </label>
      )}
      {hollow && (
        <div className="field-row">
          <label className="field">
            Wall
            <LengthInput value={form.wall!} min={1} onChange={(wall) => setForm({ ...form, wall })} aria-label="Wall thickness" />
          </label>
          {!form.openBottom && (
            <label className="field">
              Bottom
              <LengthInput value={form.base ?? form.wall!} min={1} onChange={(base) => setForm({ ...form, base })} aria-label="Bottom thickness" />
            </label>
          )}
        </div>
      )}
      {hollow && kind !== "shade" && (
        <label className="check-row">
          <input type="checkbox" checked={!!form.openBottom} onChange={(e) => setForm({ ...form, openBottom: e.target.checked || undefined })} />
          Open at the bottom too
        </label>
      )}
      {!hollow && (
        <label className="check-row">
          <input type="checkbox" checked={!!form.bore} onChange={(e) => setForm({ ...form, bore: e.target.checked ? inches(3 / 8) : undefined })} />
          Cord hole through the middle {form.bore ? `(${formatLength(form.bore)})` : ""}
        </label>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// A 2D curve editor: turned profiles (half section, mirrored) and bent curves.

interface CPoint {
  a: Ticks;
  b: Ticks;
  sharp?: boolean;
}

function CurveEditor(props: {
  part: Part;
  mode: "turned" | "bent";
  points: CPoint[];
  wall?: Ticks;
  thick?: Ticks;
  onPoints: (pts: CPoint[]) => Form;
  labels: [string, string];
}) {
  const { part, mode, onPoints, labels } = props;
  const snap = useStore((s) => s.project.settings.snap);
  const svg = useRef<SVGSVGElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  // The part as it was when the drag began: every live update is worked out from it,
  // in the coordinates the drag started in.
  const drag = useRef<{ i: number; moved: boolean; start: Part; points: CPoint[] } | null>(null);
  // Smooth dragging: the dots beside the one you drag follow part of the way. Alt (Option) flips it while held.
  const [smooth, setSmooth] = useState(() => localStorage.getItem("furnature.smoothCurve") === "1");
  const toggleSmooth = (on: boolean) => {
    setSmooth(on);
    localStorage.setItem("furnature.smoothCurve", on ? "1" : "0");
  };
  // While a dot is dragged, the editor shows and edits its own copy of the points in a frozen view,
  // so the picture doesn't rescale or re-zero under the pointer as the shape changes.
  const [dragView, setDragView] = useState<{ vb: number[]; points: CPoint[] } | null>(null);
  const points = dragView?.points ?? props.points;
  const turned = mode === "turned";

  // Screen space: x right, y up. Turned: x = radius (mirrored), y = height. Bent: x = along, y = up.
  const toXY = (p: { a: number; b: number }): [number, number] => (turned ? [p.b, p.a] : [p.a, p.b]);
  const fromXY = (x: number, y: number): { a: number; b: number } => (turned ? { a: y, b: x } : { a: x, b: y });
  const curve = useMemo(() => fairSamples(points, 1.5).map((p) => toXY({ a: p[0], b: p[1] })), [points, turned]);
  const xs = curve.map((p) => p[0]);
  const ys = curve.map((p) => p[1]);
  const minX = turned ? -Math.max(...xs) : Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys, turned ? 0 : Infinity);
  const maxY = Math.max(...ys);
  const fitSpan = Math.max(maxX - minX, maxY - minY, 64);
  const pad = fitSpan * 0.12;
  const vb = dragView?.vb ?? [minX - pad, -(maxY + pad), maxX - minX + 2 * pad, maxY - minY + 2 * pad];
  const span = Math.max(vb[2], vb[3]) / 1.24;
  const handleR = span * 0.022;

  const toLocal = (e: { clientX: number; clientY: number }): [number, number] => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = el.getScreenCTM()!.inverse();
    const q = pt.matrixTransform(m);
    return [q.x, -q.y];
  };
  const snapT = (t: number) => Math.round(t / Math.max(1, snap)) * Math.max(1, snap);
  /** Turned profiles run bottom to top: a dot can't pass the dots either side of it. */
  const keepOrder = (pts: CPoint[], i: number, a: number) => (turned ? keepProfileOrder(pts.map((p) => p.a), i, a) : a);

  const apply = (pts: CPoint[], live: boolean) => {
    const st = useStore.getState();
    const start = drag.current?.start;
    if (live && start) st.dragUpdate(replacing(part.id, () => fitMadePart(start, { ...start, form: onPoints(pts) })));
    else st.commit(replacing(part.id, (p) => ({ ...p, form: onPoints(pts) })));
  };

  const down = (i: number) => (e: RPointerEvent) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    setPicked(i);
    drag.current = { i, moved: false, start: part, points: props.points };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const view = dragView ?? { vb, points: props.points };
    if (!d.moved) {
      d.moved = true;
      useStore.getState().beginDrag();
    }
    const [x, y] = toLocal(e);
    const ab = fromXY(Math.max(turned ? 0 : -Infinity, x), y);
    const a = keepOrder(d.points, d.i, snapT(ab.a));
    const b = snapT(ab.b);
    const next = smooth !== e.altKey ? softMove(d.points, d.i, a, b, turned) : d.points.map((p, k) => (k === d.i ? { ...p, a, b } : p));
    setDragView({ vb: view.vb, points: next });
    apply(next, true);
  };
  const up = () => {
    if (drag.current?.moved) useStore.getState().endDrag();
    drag.current = null;
    setDragView(null);
  };

  /** Click on the outline: add a point between the nearest two. */
  const addAt = (e: RPointerEvent) => {
    const [x, y] = toLocal(e);
    const ab = fromXY(x, y);
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, y0] = toXY(points[i]);
      const [x1, y1] = toXY(points[i + 1]);
      const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2 || 1)));
      const dd = Math.hypot(x - (x0 + t * (x1 - x0)), y - (y0 + t * (y1 - y0)));
      if (dd < bestD) [best, bestD] = [i, dd];
    }
    const next = [...points.slice(0, best + 1), { a: snapT(ab.a), b: snapT(Math.max(turned ? 0 : -Infinity, ab.b)) }, ...points.slice(best + 1)];
    apply(next, false);
    setPicked(best + 1);
  };

  const remove = (i: number) => {
    if (points.length <= 2) return;
    apply(points.filter((_, k) => k !== i), false);
    setPicked(null);
  };

  const path = (pts: [number, number][]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(2)},${(-p[1]).toFixed(2)}`).join("");
  const mirrored = turned ? [...curve].reverse().map(([x, y]) => [-x, y] as [number, number]) : [];
  const silhouette = turned ? path([[0, curve[0][1]], ...curve, [0, curve[curve.length - 1][1]], ...mirrored.map((p) => p)]) : "";
  const bent = !turned && props.thick ? bentOutline({ kind: "bent", curve: points.map((p) => ({ x: p.a, y: p.b })), thick: props.thick }, { turn: 1.5 }) : null;
  const sel = picked !== null && picked < points.length ? points[picked] : null;

  return (
    <div className="curve-editor">
      <svg
        ref={svg}
        viewBox={vb.join(" ")}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={(e) => {
          if ((e.key === "Delete" || e.key === "Backspace") && picked !== null) {
            e.stopPropagation();
            remove(picked);
          }
        }}
        tabIndex={0}
        aria-label="Shape editor"
      >
        <defs>
          <pattern id="ce-grid" width={64} height={64} patternUnits="userSpaceOnUse">
            <path d="M64 0H0V64" fill="none" stroke="currentColor" strokeWidth={span * 0.002} opacity={0.18} />
          </pattern>
        </defs>
        <rect x={vb[0]} y={vb[1]} width={vb[2]} height={vb[3]} fill="url(#ce-grid)" />
        {turned && <line x1={0} y1={vb[1]} x2={0} y2={vb[1] + vb[3]} className="ce-axis" strokeWidth={span * 0.004} />}
        {turned && <path d={silhouette + "Z"} className="ce-fill" />}
        {turned && props.wall && <path d={path(curve.map(([x, y]) => [Math.max(0, x - props.wall!), y]))} className="ce-wall" strokeWidth={span * 0.004} />}
        {bent && <path d={path(bent.map(([a, b]) => [a, b])) + "Z"} className="ce-fill" />}
        <path d={path(curve)} className="ce-curve" strokeWidth={span * 0.012} onPointerDown={addAt} />
        {points.map((p, i) => {
          const [x, y] = toXY(p);
          return p.sharp ? (
            <rect
              key={i}
              x={x - handleR}
              y={-y - handleR}
              width={handleR * 2}
              height={handleR * 2}
              className={`ce-dot${picked === i ? " picked" : ""}`}
              onPointerDown={down(i)}
              onDoubleClick={() => apply(points.map((q, k) => (k === i ? { ...q, sharp: !q.sharp } : q)), false)}
            />
          ) : (
            <circle
              key={i}
              cx={x}
              cy={-y}
              r={handleR}
              className={`ce-dot${picked === i ? " picked" : ""}`}
              onPointerDown={down(i)}
              onDoubleClick={() => apply(points.map((q, k) => (k === i ? { ...q, sharp: !q.sharp } : q)), false)}
            />
          );
        })}
      </svg>
      {sel && picked !== null ? (
        <div className="ce-point">
          <div className="field-row">
            <label className="field">
              {labels[0]}
              <LengthInput value={sel.a} min={turned ? 0 : undefined} onChange={(a) => apply(points.map((q, k) => (k === picked ? { ...q, a: keepOrder(points, k, a) } : q)), false)} aria-label={labels[0]} />
            </label>
            <label className="field">
              {labels[1]}
              <LengthInput
                value={turned ? sel.b * 2 : sel.b}
                min={turned ? 0 : undefined}
                onChange={(v) => apply(points.map((q, k) => (k === picked ? { ...q, b: turned ? Math.round(v / 2) : v } : q)), false)}
                aria-label={labels[1]}
              />
            </label>
          </div>
          <div className="ce-actions">
            <label className="check-row">
              <input type="checkbox" checked={!!sel.sharp} onChange={(e) => apply(points.map((q, k) => (k === picked ? { ...q, sharp: e.target.checked || undefined } : q)), false)} />
              Sharp corner
            </label>
            <button className="link" disabled={points.length <= 2} onClick={() => remove(picked)}>
              Remove point
            </button>
          </div>
        </div>
      ) : (
        <p className="muted small">Pick a dot to type its size.</p>
      )}
      <div className="ce-smooth">
        <label className="check-row" title="The dots beside the one you drag follow part of the way, so the curve bends instead of kinking. Hold Alt (Option) while dragging to switch it for that drag.">
          <input type="checkbox" checked={smooth} onChange={(e) => toggleSmooth(e.target.checked)} />
          Smooth drag
        </label>
        <button
          className="smooth-btn"
          disabled={points.length < 3}
          onClick={() => apply(fairCurve(points, turned, picked), false)}
          title={
            picked !== null
              ? "Even out the curve around the picked dot. Sharp corners stay. Click again to smooth more."
              : "Even out the whole curve. Dots marked Sharp corner stay put. Click again to smooth more."
          }
        >
          <Icon name="smooth" size={16} />
          {picked !== null ? "Smooth around dot" : "Smooth"}
        </button>
        <p className="muted small">Dots beside the one you drag follow along. Hold Alt (⌥) to switch it for one drag.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tube

const TUBE_SIZES = [1 / 2, 5 / 8, 3 / 4, 7 / 8, 1, 1 + 1 / 4].map(inches);

function TubeFields({ part, form, setForm }: FieldProps<"tube">) {
  const [picked, setPicked] = useState<number | null>(null);
  const setPoint = (i: number, v: Vec3) => setForm({ ...form, path: form.path.map((p, k) => (k === i ? v : p)) });
  return (
    <>
      <h3>Tube</h3>
      <div className="preset-row">
        {TUBE_PRESETS.map((p) => (
          <button key={p.id} className="chip" onClick={() => setForm({ ...defaultTube(p.id), od: form.od, wall: form.wall, bend: form.bend })}>
            {p.name}
          </button>
        ))}
      </div>
      <div className="field-row three">
        <label className="field">
          Size
          <select value={form.od} onChange={(e) => setForm({ ...form, od: Number(e.target.value) })}>
            {[...new Set([...TUBE_SIZES, form.od])].sort((a, b) => a - b).map((t) => (
              <option key={t} value={t}>
                {formatLength(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Wall
          <LengthInput value={form.wall} min={1} onChange={(wall) => setForm({ ...form, wall })} aria-label="Tube wall" />
        </label>
        <label className="field" title="Radius of each bend, at the tube's center">
          Bend
          <LengthInput value={form.bend} min={form.od} onChange={(bend) => setForm({ ...form, bend })} aria-label="Bend radius" />
        </label>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={!!form.closed} onChange={(e) => setForm({ ...form, closed: e.target.checked || undefined })} />
        Closed loop
      </label>
      <h3>
        Path
        <InfoTip text="The tube's centerline, corner by corner, measured from the part's corner. Each corner is bent at the bend radius." />
      </h3>
      <div className="path-list">
        {form.path.map((p, i) => (
          <div key={i} className={`path-row${picked === i ? " picked" : ""}`} onFocus={() => setPicked(i)}>
            <span className="path-n">{i + 1}</span>
            {[0, 1, 2].map((k) => (
              <LengthInput key={k} value={Math.round(p[k])} onChange={(v) => setPoint(i, p.map((x, j) => (j === k ? v : x)) as Vec3)} aria-label={`Corner ${i + 1} ${"XYZ"[k]}`} />
            ))}
            <button className="icon-btn" title="Remove this corner" disabled={form.path.length <= 2} onClick={() => {
                setPicked(null);
                setForm({ ...form, path: form.path.filter((_, k) => k !== i) });
              }}>
              ×
            </button>
          </div>
        ))}
      </div>
      <button
        className="link"
        onClick={() => setForm({ ...form, path: addTubeCorner(form.path, picked) })}
      >
        Add a corner{picked !== null && picked < form.path.length ? ` after ${picked + 1}` : ""}
      </button>{" "}
      <button
        className="smooth-btn"
        disabled={form.path.length < 3}
        onClick={() => setForm({ ...form, path: fairPath(form.path, !!form.closed, picked) })}
        title="Even out the path so the bends flow into each other. The ends stay put. Click again to smooth more."
      >
        <Icon name="smooth" size={16} />
        {picked !== null ? "Smooth around corner" : "Smooth path"}
      </button>
      <p className="muted small">{`X right, Y up, Z toward you. ${part.name} is ${formatLength(Math.round(formDims(part.form, part.length, part.width)[1]))} tall.`}</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Bent

function BentFields({ part, form, kind, setForm }: FieldProps<"bent">) {
  return (
    <>
      <h3>
        Curve
        <InfoTip text="The side view of the shell or sling, swept across its width. Drag the dots; click the curve to add one." />
      </h3>
      <div className="preset-row">
        {BENT_PRESETS.map((p) => (
          <button key={p.id} className="chip" onClick={() => setForm({ ...defaultBent(p.id), thick: form.thick })}>
            {p.name}
          </button>
        ))}
      </div>
      <CurveEditor
        part={part}
        mode="bent"
        points={form.curve.map((p) => ({ a: p.x, b: p.y, sharp: p.sharp }))}
        thick={form.thick}
        onPoints={(pts) => ({ ...form, curve: pts.map((p) => ({ x: p.a, y: p.b, ...(p.sharp ? { sharp: true } : {}) })) })}
        labels={["Along", "Up"]}
      />
      <div className="field-row">
        <label className="field">
          Thickness
          <LengthInput value={form.thick} min={1} onChange={(thick) => setForm({ ...form, thick })} aria-label="Thickness" />
        </label>
        {kind === "wood" && (
          <label className="field" title="How far the middle of the width bows up (negative dips)">
            Dish
            <LengthInput value={form.dish ?? 0} onChange={(dish) => setForm({ ...form, dish: dish || undefined })} aria-label="Dish" />
          </label>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Cushion

const STYLES: { id: CushionStyle; name: string }[] = [
  { id: "boxed", name: "Boxed" },
  { id: "knife", name: "Knife edge" },
  { id: "bun", name: "Bun" },
];

function CushionFields({ form, setForm: set }: FieldProps<"cushion">) {
  const tufted = !!form.tufts;
  return (
    <>
      <h3>Cushion</h3>
      <div className="seg small-seg" role="radiogroup" aria-label="Cushion style">
        {STYLES.map((s) => (
          <button key={s.id} role="radio" aria-checked={form.style === s.id} className={form.style === s.id ? "active" : ""} onClick={() => set({ ...form, style: s.id })}>
            {s.name}
          </button>
        ))}
      </div>
      <div className="field-row">
        <label className="field">
          Foam
          <LengthInput value={form.thick} min={inches(1 / 2)} onChange={(thick) => set({ ...form, thick })} aria-label="Foam thickness" />
        </label>
        <label className="field" title="How much the middle rises above the edges">
          Crown
          <LengthInput value={form.crown} min={0} onChange={(crown) => set({ ...form, crown })} aria-label="Crown" />
        </label>
      </div>
      <label className="field">
        Foam type
        <select value={form.foam} onChange={(e) => set({ ...form, foam: e.target.value })}>
          {FOAMS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}: {f.feel.toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={!!form.piping} onChange={(e) => set({ ...form, piping: e.target.checked || undefined })} />
        Piping in the seams
      </label>
      <label className="check-row">
        <input type="checkbox" checked={tufted} onChange={(e) => set({ ...form, tufts: e.target.checked ? [2, 2] : undefined })} />
        Button tufted
      </label>
      {tufted && (
        <div className="field-row">
          <label className="field">
            Rows
            <input type="number" min={1} max={8} value={form.tufts![0]} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => set({ ...form, tufts: [clampN(e.target.value), form.tufts![1]] })} />
          </label>
          <label className="field">
            Across
            <input type="number" min={1} max={8} value={form.tufts![1]} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => set({ ...form, tufts: [form.tufts![0], clampN(e.target.value)] })} />
          </label>
        </div>
      )}
    </>
  );
}

const clampN = (v: string) => Math.max(1, Math.min(8, Math.round(Number(v) || 1)));

function HardwareFields({ form, setForm: set }: FieldProps<"hardware">) {
  if (form.model !== "swivel-base") return null;
  return (
    <label className="field inline-field">
      Legs
      <select value={form.arms ?? 4} onChange={(e) => set({ ...form, arms: Number(e.target.value) })}>
        {[3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}
