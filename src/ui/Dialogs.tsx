import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  FACE_IDS,
  FACE_LABEL,
  faceFrame,
  sketchOutline,
  type FaceId,
  type Profile,
  type SketchPoint,
} from "../core/features";
import { unionBoxes, type Axis } from "../core/geometry";
import { localSize, partWorldBox, type Part } from "../core/model";
import { getSpecies, speciesFor, speciesSections } from "../core/species";
import { findMaterial } from "../core/materials";
import { MADE_TEMPLATES } from "../core/madeTemplates";
import { fairSketch } from "../core/madeEdit";
import {
  TEMPLATES,
  templateDefaults,
  type TemplateDef,
  type TemplateOption,
} from "../core/templates";
import { formatLength, inches, type Ticks } from "../core/units";
import { useStore } from "../store";
import { Icon } from "./icons";
import { LengthInput } from "./LengthInput";

/** Whatever dialog is open over the design. */
export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.kind === "array") return <ArrayDialog />;
  if (dialog.kind === "wizard") return <WizardDialog initial={dialog.wizard} />;
  if (dialog.kind === "save-library") return <SaveLibraryDialog />;
  if (dialog.kind === "sketch")
    return (
      <SketchDialog
        partId={dialog.partId}
        featureId={dialog.featureId}
        isNew={!!dialog.isNew}
      />
    );
  return null;
}

const close = () => useStore.getState().setViewOption({ dialog: null });

function Modal({
  title,
  sub,
  wide,
  children,
  onClose = close,
}: {
  title: string;
  sub?: ReactNode;
  wide?: boolean;
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div
      className="modal-back"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal${wide ? " wide" : ""}`}
        role="dialog"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {sub && <p className="muted small">{sub}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Array: a row of evenly spaced copies

const AXIS_LABEL = ["To the right", "Upward", "Toward the front"];

function ArrayDialog() {
  const parts = useStore((s) => s.project.parts);
  const selection = useStore((s) => s.selection);
  const sel = parts.filter((p) => selection.includes(p.id));
  const box = unionBoxes(sel.map(partWorldBox));
  const [axis, setAxis] = useState<Axis>(0);
  const [count, setCount] = useState(3);
  const [mode, setMode] = useState<"gap" | "center" | "fill">("gap");
  const [value, setValue] = useState<Ticks>(inches(2));
  if (!box) return null;
  const size = Math.round(box.max[axis] - box.min[axis]);
  const step =
    mode === "gap"
      ? size + value
      : mode === "center"
        ? value
        : count > 1
          ? Math.round((value - size) / (count - 1))
          : 0;
  const total = size + step * (count - 1);
  const ok = count >= 2 && step > 0;
  const overlap = ok && step < size;
  const apply = () => {
    if (!ok) return;
    useStore.getState().arraySelection(axis, count, step);
    close();
  };
  return (
    <Modal
      title="Make a row of copies"
      sub={`${sel.length === 1 ? sel[0].name : `${sel.length} parts`}, ${formatLength(size)} along this direction.`}
    >
      <div className="seg" role="radiogroup" aria-label="Direction">
        {([0, 1, 2] as Axis[]).map((a) => (
          <button
            key={a}
            className={axis === a ? "active" : ""}
            onClick={() => setAxis(a)}
          >
            {AXIS_LABEL[a]}
          </button>
        ))}
      </div>
      <div className="field-row">
        <label className="field">
          How many in all
          <Stepper value={count} min={2} max={60} onChange={setCount} />
        </label>
        <label className="field">
          {mode === "gap"
            ? "Space between them"
            : mode === "center"
              ? "Center to center"
              : "Fill this distance"}
          <LengthInput
            value={value}
            min={mode === "gap" ? 0 : 1}
            onChange={setValue}
            aria-label="Spacing"
          />
        </label>
      </div>
      <div className="seg small-seg" role="radiogroup" aria-label="Spacing by">
        {(
          [
            ["gap", "Gap"],
            ["center", "On center"],
            ["fill", "Fill a distance"],
          ] as const
        ).map(([m, l]) => (
          <button
            key={m}
            className={mode === m ? "active" : ""}
            onClick={() => setMode(m)}
          >
            {l}
          </button>
        ))}
      </div>
      <ArrayPreview count={count} size={size} step={step} />
      <p className="muted small">
        {ok
          ? `${count} in a row, ${formatLength(step)} on center, ${formatLength(total)} end to end.${overlap ? " They'll overlap." : ""}`
          : "Pick a spacing that leaves room for the copies."}
      </p>
      <div className="modal-foot">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={!ok} onClick={apply}>
          Make {count - 1} cop{count - 1 === 1 ? "y" : "ies"}
        </button>
      </div>
    </Modal>
  );
}

function ArrayPreview({
  count,
  size,
  step,
}: {
  count: number;
  size: number;
  step: number;
}) {
  const total = Math.max(size + step * (count - 1), size, 1);
  const W = 560;
  const k = W / total;
  return (
    <svg className="array-preview" viewBox={`-4 -4 ${W + 8} 36`} aria-hidden>
      {Array.from({ length: Math.min(count, 60) }, (_, i) => (
        <rect
          key={i}
          x={i * step * k}
          y={0}
          width={Math.max(2, size * k)}
          height={28}
          rx={3}
          className={i ? "copy" : "orig"}
        />
      ))}
    </svg>
  );
}

function Stepper({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  const clamp = (n: number) =>
    Math.max(min, Math.min(max, Math.round(n) || min));
  return (
    <div className="stepper">
      <button
        onClick={() => onChange(clamp(value - 1))}
        disabled={value <= min}
        aria-label="Fewer"
      >
        −
      </button>
      <input
        value={value}
        inputMode="numeric"
        onChange={(e) => onChange(clamp(Number(e.target.value)))}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") onChange(clamp(value + 1));
          if (e.key === "ArrowDown") onChange(clamp(value - 1));
          e.stopPropagation();
        }}
      />
      <button
        onClick={() => onChange(clamp(value + 1))}
        disabled={value >= max}
        aria-label="More"
      >
        +
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Templates

const MADE_IDS = new Set(MADE_TEMPLATES.map((t) => t.id));
const isMade = (t: TemplateDef) => MADE_IDS.has(t.id);

function WizardDialog({ initial }: { initial?: string }) {
  const [id, setId] = useState(initial ?? TEMPLATES[0].id);
  const def = TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
  const [values, setValues] = useState<
    Record<string, Record<string, number | string>>
  >({});
  const v = values[def.id] ?? templateDefaults(def);
  const result = useMemo(() => def.build(v), [def, v]);
  const set = (key: string, x: number | string) =>
    setValues({ ...values, [def.id]: { ...v, [key]: x } });
  return (
    <Modal
      title="Start from a template"
      sub={
        result.params.length
          ? "Every size becomes a named size you can change later in the Sizes panel; the whole piece follows."
          : "Sizes come from these options. After that, reshape any part on its own."
      }
      wide
    >
      <div className="wizard">
        <div className="wizard-list" role="listbox" aria-label="Templates">
          {TEMPLATES.map((t, i) => (
            <Fragment key={t.id}>
              {i === 0 || isMade(t) !== isMade(TEMPLATES[i - 1]) ? (
                <h4 className="wizard-group">
                  {isMade(t)
                    ? "Lamps, chairs and shelving"
                    : "Cases and tables"}
                </h4>
              ) : null}
              <button
                role="option"
                aria-selected={t.id === def.id}
                className={t.id === def.id ? "active" : ""}
                onClick={() => setId(t.id)}
              >
                <b>{t.name}</b>
                <span className="small muted">{t.blurb}</span>
              </button>
            </Fragment>
          ))}
        </div>
        <div className="wizard-preview">
          <IsoPreview parts={result.parts} />
          <p className="small muted center">
            {result.parts.length} parts, {result.joints.length} joints
          </p>
        </div>
        <div className="wizard-form">
          {def.options.map((o) => (
            <OptionField
              key={`${def.id}.${o.key}`}
              o={o}
              value={v[o.key]}
              onChange={(x) => set(o.key, x)}
            />
          ))}
        </div>
      </div>
      <div className="modal-foot">
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          onClick={() => useStore.getState().insertTemplate(def.build(v))}
        >
          Add {def.name.toLowerCase()}
        </button>
      </div>
    </Modal>
  );
}

function OptionField({
  o,
  value,
  onChange,
}: {
  o: TemplateOption;
  value: number | string;
  onChange: (v: number | string) => void;
}) {
  if (o.kind === "length")
    return (
      <label className="field">
        {o.label}
        <LengthInput
          value={Number(value)}
          min={o.min}
          max={o.max}
          onChange={onChange}
          aria-label={o.label}
        />
      </label>
    );
  if (o.kind === "count")
    return (
      <label className="field">
        {o.label}
        <Stepper
          value={Number(value)}
          min={o.min ?? 0}
          max={o.max ?? 20}
          onChange={onChange}
        />
      </label>
    );
  const options = speciesFor(o.group!);
  return (
    <label className="field">
      {o.label}
      <div className="species-row">
        <span
          className="swatch big"
          style={{ background: getSpecies(String(value)).color }}
        />
        <select
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        >
          {speciesSections(options).map((g) => (
            <optgroup key={g.title} label={g.title}>
              {g.items.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </label>
  );
}

/** A small isometric drawing of the parts, for previews. */
export function IsoPreview({
  parts,
  height = 260,
}: {
  parts: Part[];
  height?: number;
}) {
  const boxes = parts.map((p) => ({
    b: partWorldBox(p),
    color:
      (p.materialId && findMaterial(p.materialId)?.color) ||
      getSpecies(p.speciesId).color,
  }));
  if (!boxes.length) return null;
  const c = Math.cos(Math.PI / 6);
  const s = 0.5;
  const pr = (x: number, y: number, z: number): [number, number] => [
    (x - z) * c,
    (x + z) * s - y,
  ];
  // Draw far boxes first.
  const order = [...boxes].sort(
    (p, q) =>
      p.b.min[0] +
      p.b.min[1] +
      p.b.min[2] -
      (q.b.min[0] + q.b.min[1] + q.b.min[2]),
  );
  const pts = boxes.flatMap(({ b }) =>
    [0, 1].flatMap((i) =>
      [0, 1].flatMap((j) =>
        [0, 1].map((k) =>
          pr(
            i ? b.max[0] : b.min[0],
            j ? b.max[1] : b.min[1],
            k ? b.max[2] : b.min[2],
          ),
        ),
      ),
    ),
  );
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const pad = Math.max(x1 - x0, y1 - y0) * 0.06;
  const poly = (ps: [number, number][]) => ps.map((p) => p.join(",")).join(" ");
  return (
    <svg
      className="iso"
      viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`}
      style={{ height }}
      aria-hidden
    >
      {order.map(({ b, color }, i) => {
        const [a0, a1] = [b.min, b.max];
        const top = poly([
          pr(a0[0], a1[1], a0[2]),
          pr(a1[0], a1[1], a0[2]),
          pr(a1[0], a1[1], a1[2]),
          pr(a0[0], a1[1], a1[2]),
        ]);
        const front = poly([
          pr(a0[0], a0[1], a1[2]),
          pr(a1[0], a0[1], a1[2]),
          pr(a1[0], a1[1], a1[2]),
          pr(a0[0], a1[1], a1[2]),
        ]);
        const right = poly([
          pr(a1[0], a0[1], a0[2]),
          pr(a1[0], a0[1], a1[2]),
          pr(a1[0], a1[1], a1[2]),
          pr(a1[0], a1[1], a0[2]),
        ]);
        return (
          <g key={i}>
            <polygon
              points={right}
              fill={color}
              style={{ filter: "brightness(0.8)" }}
            />
            <polygon
              points={front}
              fill={color}
              style={{ filter: "brightness(0.92)" }}
            />
            <polygon points={top} fill={color} />
          </g>
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Save to library

function SaveLibraryDialog() {
  const sel = useStore((s) => s.selection);
  const parts = useStore((s) => s.project.parts);
  const assemblies = useStore((s) => s.project.assemblies);
  const chosen = parts.filter((p) => sel.includes(p.id));
  const group =
    chosen[0]?.group && chosen.every((p) => p.group === chosen[0].group)
      ? assemblies?.find((a) => a.id === chosen[0].group)
      : undefined;
  const [name, setName] = useState(
    group?.name ?? (chosen.length === 1 ? chosen[0].name : ""),
  );
  const save = () => {
    const st = useStore.getState();
    st.saveSelectionToLibrary(name);
    st.setViewOption({ dialog: null, leftTab: "library", leftOpen: true });
  };
  return (
    <Modal
      title="Save to your library"
      sub={`${chosen.length} part${chosen.length === 1 ? "" : "s"}. Add them to any design from the Library tab.`}
    >
      <IsoPreview parts={chosen} height={160} />
      <label className="field">
        Name
        <input
          autoFocus
          value={name}
          placeholder="Drawer, leg, shelf unit..."
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            e.stopPropagation();
          }}
        />
      </label>
      <div className="modal-foot">
        <button onClick={close}>Cancel</button>
        <button className="primary" onClick={save} disabled={!chosen.length}>
          Save
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Sketch: draw an outline on a face

const GRID_STEPS: { label: string; t: Ticks }[] = [
  { label: '1"', t: 64 },
  { label: '1/2"', t: 32 },
  { label: '1/4"', t: 16 },
  { label: '1/8"', t: 8 },
  { label: '1/16"', t: 4 },
];

function SketchDialog({
  partId,
  featureId,
  isNew,
}: {
  partId: string;
  featureId: string;
  isNew: boolean;
}) {
  const part = useStore((s) => s.project.parts.find((p) => p.id === partId));
  const feature = part?.features?.find((f) => f.id === featureId) as
    | Profile
    | undefined;
  const [draft, setDraft] = useState<Profile | null>(feature ?? null);
  const [sel, setSel] = useState<number | null>(null);
  const [grid, setGrid] = useState<Ticks>(16);
  const [fitNonce, setFitNonce] = useState(0);
  const [zoomNonce, setZoomNonce] = useState<{ n: number; dir: 1 | -1 } | null>(null);
  if (!part || !feature || !draft) return null;
  const d = localSize(part);
  const fr = faceFrame(draft.face, d);

  const cancel = () => {
    const st = useStore.getState();
    if (isNew) st.discardNewFeature(partId, featureId);
    close();
  };
  const apply = () => {
    useStore
      .getState()
      .updateFeature(partId, featureId, {
        face: draft.face,
        points: draft.points,
        depth: draft.depth,
        through: draft.through,
      });
    close();
  };
  const setPoints = (points: SketchPoint[]) => setDraft({ ...draft, points });
  const preset = (kind: "rect" | "circle" | "arch" | "corner") => {
    const { su, sv } = fr;
    const r16 = (x: number) => Math.round(x / 16) * 16;
    const cu = r16(su / 2);
    const cv = r16(sv / 2);
    let pts: SketchPoint[];
    if (kind === "rect") {
      const hu = r16(su / 6);
      const hv = r16(sv / 4);
      pts = [
        { u: cu - hu, v: cv - hv },
        { u: cu + hu, v: cv - hv },
        { u: cu + hu, v: cv + hv },
        { u: cu - hu, v: cv + hv },
      ];
    } else if (kind === "circle") {
      const r = r16(Math.min(su, sv) / 4) || 16;
      pts = Array.from({ length: 8 }, (_, i) => ({
        u: Math.round(cu + r * Math.cos((i * Math.PI) / 4)),
        v: Math.round(cv + r * Math.sin((i * Math.PI) / 4)),
        round: true,
      }));
    } else if (kind === "arch") {
      // An arch cut up into the far edge (v = sv) across the middle.
      const w = r16(su * 0.35);
      const rise = r16(Math.min(sv * 0.4, inches(2)));
      pts = [
        { u: cu - w, v: sv + 8 },
        { u: cu - w, v: sv },
        { u: cu, v: sv - rise, round: true },
        { u: cu + w, v: sv },
        { u: cu + w, v: sv + 8 },
      ];
    } else {
      const s = r16(Math.min(su, sv) * 0.5);
      pts = [
        { u: su - s, v: sv + 8 },
        { u: su + 8, v: sv + 8 },
        { u: su + 8, v: sv - s },
        { u: su - r16(s * 0.3), v: sv - r16(s * 0.3), round: true },
      ];
    }
    setPoints(pts);
    setSel(null);
  };
  const p = sel !== null ? draft.points[sel] : null;
  return (
    <Modal
      title={`Sketch on ${part.name}`}
      sub="Click to add points; click on a line to add one between. Drag to move. Double-click a point to round it. Scroll to zoom, right-drag to pan."
      wide
      onClose={cancel}
    >
      <div className="sketch-wrap">
        <SketchCanvas
          profile={draft}
          size={d}
          grid={grid}
          sel={sel}
          onSel={setSel}
          onPoints={setPoints}
          fitNonce={fitNonce}
          zoomNonce={zoomNonce}
        />
        <div className="sketch-side">
          <label className="field">
            Face
            <select
              value={draft.face}
              onChange={(e) =>
                setDraft({ ...draft, face: e.target.value as FaceId })
              }
            >
              {FACE_IDS.map((f) => (
                <option key={f} value={f}>
                  {FACE_LABEL[f]} ({formatLength(faceFrame(f, d).su)} x{" "}
                  {formatLength(faceFrame(f, d).sv)})
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.through}
              onChange={(e) =>
                setDraft({ ...draft, through: e.target.checked })
              }
            />
            Cut all the way through
          </label>
          {!draft.through && (
            <label className="field">
              Depth
              <LengthInput
                value={draft.depth}
                min={1}
                max={fr.maxDepth}
                onChange={(depth) => setDraft({ ...draft, depth })}
                aria-label="Depth"
              />
            </label>
          )}
          <div className="field-row">
            <label className="field">
              Snap to
              <select
                value={grid}
                onChange={(e) => setGrid(Number(e.target.value))}
              >
                {GRID_STEPS.map((g) => (
                  <option key={g.t} value={g.t}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              View
              <span className="zoom-btns">
                <button onClick={() => setZoomNonce((z) => ({ n: (z?.n ?? 0) + 1, dir: -1 }))} title="Zoom out (or scroll)" aria-label="Zoom out">
                  −
                </button>
                <button onClick={() => setZoomNonce((z) => ({ n: (z?.n ?? 0) + 1, dir: 1 }))} title="Zoom in (or scroll)" aria-label="Zoom in">
                  +
                </button>
                <button onClick={() => setFitNonce((n) => n + 1)} title="Fit the face in view. Scroll to zoom, right-drag or Shift+drag to pan.">
                  Fit
                </button>
              </span>
            </label>
          </div>
          <h3>Start from</h3>
          <div className="btn-row compact">
            <button onClick={() => preset("rect")}>Rectangle</button>
            <button onClick={() => preset("circle")}>Circle</button>
            <button onClick={() => preset("arch")}>Arch</button>
            <button onClick={() => preset("corner")}>Corner</button>
            <button onClick={() => (setPoints([]), setSel(null))}>Clear</button>
          </div>
          <button
            className="smooth-btn"
            disabled={!draft.points.some((q) => q.round)}
            onClick={() => setPoints(fairSketch(draft.points, sel))}
            title="Even out the curves. Only round points move: sharp corners and straight edges stay where you drew them. Click again to smooth more."
          >
            <Icon name="smooth" size={16} />
            {sel !== null ? "Smooth around point" : "Smooth curves"}
          </button>
          {p && sel !== null && (
            <>
              <h3>Point {sel + 1}</h3>
              <div className="field-row">
                <label className="field">
                  From {fr.uFrom}
                  <LengthInput
                    value={p.u}
                    onChange={(u) =>
                      setPoints(
                        draft.points.map((q, i) =>
                          i === sel ? { ...q, u } : q,
                        ),
                      )
                    }
                    aria-label="Across"
                  />
                </label>
                <label className="field">
                  From {fr.vFrom}
                  <LengthInput
                    value={p.v}
                    onChange={(v) =>
                      setPoints(
                        draft.points.map((q, i) =>
                          i === sel ? { ...q, v } : q,
                        ),
                      )
                    }
                    aria-label="Down"
                  />
                </label>
              </div>
              <div className="btn-row compact">
                <button
                  onClick={() =>
                    setPoints(
                      draft.points.map((q, i) =>
                        i === sel ? { ...q, round: !q.round } : q,
                      ),
                    )
                  }
                >
                  {p.round ? "Make sharp" : "Make round"}
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    setPoints(draft.points.filter((_, i) => i !== sel));
                    setSel(null);
                  }}
                >
                  Delete point
                </button>
              </div>
            </>
          )}
          <p className="muted small">
            {draft.points.length < 3
              ? "Add at least three points."
              : `${draft.points.length} points. Points past the edge cut the edge away.`}
          </p>
        </div>
      </div>
      <div className="modal-foot">
        <button onClick={cancel}>{isNew ? "Discard" : "Cancel"}</button>
        <button
          className="primary"
          onClick={apply}
          disabled={draft.points.length < 3}
        >
          {isNew ? "Cut it" : "Apply"}
        </button>
      </div>
    </Modal>
  );
}

function SketchCanvas({
  profile,
  size,
  grid,
  sel,
  onSel,
  onPoints,
  fitNonce,
  zoomNonce,
}: {
  profile: Profile;
  size: [number, number, number];
  grid: Ticks;
  sel: number | null;
  onSel: (i: number | null) => void;
  onPoints: (p: SketchPoint[]) => void;
  fitNonce: number;
  zoomNonce: { n: number; dir: 1 | -1 } | null;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const fr = faceFrame(profile.face, size);
  const { su, sv } = fr;
  const pts = profile.points;
  // The canvas's size on screen, so the drawing keeps its proportions and fills the space.
  const [screen, setScreen] = useState({ w: 640, h: 460 });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setScreen({ w: el.clientWidth || 640, h: el.clientHeight || 460 }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Camera: the center and the scale (ticks per screen pixel). null = fit the face.
  const [cam, setCam] = useState<{
    cx: number;
    cy: number;
    scale: number;
  } | null>(null);
  useEffect(() => setCam(null), [profile.face, su, sv, fitNonce]);
  const fit = () => {
    const m = Math.max(su, sv) * 0.08 + 24;
    return {
      cx: su / 2,
      cy: sv / 2,
      scale: Math.max((su + 2 * m) / screen.w, (sv + 2 * m) / screen.h),
    };
  };
  const c = cam ?? fit();
  const view = {
    x: c.cx - (screen.w * c.scale) / 2,
    y: c.cy - (screen.h * c.scale) / 2,
    w: screen.w * c.scale,
    h: screen.h * c.scale,
  };
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const px = c.scale; // ticks per screen pixel
  const camRef = useRef(c);
  camRef.current = c;

  // Scroll (or pinch) zooms around the pointer, like the 3D view. Right-drag pans.
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const el = svg.current;
    if (!el) return;
    const cur = camRef.current;
    const r = el.getBoundingClientRect();
    const ux = cur.cx + (clientX - r.left - r.width / 2) * cur.scale;
    const uy = cur.cy + (clientY - r.top - r.height / 2) * cur.scale;
    const scale = Math.min(64, Math.max(0.02, cur.scale * factor));
    const k = scale / cur.scale;
    setCam({ cx: ux - (ux - cur.cx) * k, cy: uy - (uy - cur.cy) * k, scale });
  };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // Pinch arrives as Ctrl+wheel with small steps; a mouse wheel in bigger ones.
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(e.clientX, e.clientY, Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0025)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!zoomNonce) return;
    const el = svg.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, zoomNonce.dir > 0 ? 1 / 1.5 : 1.5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomNonce]);
  const pan = useRef<{ x: number; y: number } | null>(null);
  const snapT = (x: number) => Math.round(x / grid) * grid;
  const toLocal = (e: {
    clientX: number;
    clientY: number;
  }): [number, number] => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = el.getScreenCTM()!.inverse();
    const q = pt.matrixTransform(m);
    return [q.x, q.y];
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel !== null) {
        e.preventDefault();
        e.stopPropagation();
        onPoints(pts.filter((_, i) => i !== sel));
        onSel(null);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [sel, pts, onPoints, onSel]);

  // Which segment (if any) a point is close to, for inserting a point there.
  const nearSegment = (u: number, v: number): number | null => {
    let best: number | null = null;
    let bestD = 8 * px;
    for (let i = 0; i < pts.length && pts.length >= 2; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const dx = b.u - a.u;
      const dy = b.v - a.v;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(
        0,
        Math.min(1, ((u - a.u) * dx + (v - a.v) * dy) / len2),
      );
      const d = Math.hypot(a.u + t * dx - u, a.v + t * dy - v);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const outline =
    pts.length >= 3
      ? sketchOutline(pts)
      : pts.map((p) => [p.u, p.v] as [number, number]);
  const lines: ReactNode[] = [];
  const gStep = grid * Math.max(1, Math.ceil((4 * px) / grid)); // keep grid lines at least ~4px apart
  for (
    let u = Math.ceil(view.x / gStep) * gStep;
    u <= view.x + view.w;
    u += gStep
  )
    lines.push(
      <line
        key={`u${u}`}
        className={u % 64 === 0 ? "grid major" : "grid"}
        x1={u}
        x2={u}
        y1={view.y}
        y2={view.y + view.h}
      />,
    );
  for (
    let v = Math.ceil(view.y / gStep) * gStep;
    v <= view.y + view.h;
    v += gStep
  )
    lines.push(
      <line
        key={`v${v}`}
        className={v % 64 === 0 ? "grid major" : "grid"}
        y1={v}
        y2={v}
        x1={view.x}
        x2={view.x + view.w}
      />,
    );

  return (
    <svg
      ref={svg}
      className="sketch-svg"
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
          // Right-drag (or Shift+drag) pans the view.
          pan.current = { x: e.clientX, y: e.clientY };
          (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
          return;
        }
        if (e.button !== 0) return;
        const [u, v] = toLocal(e);
        const target = (e.target as SVGElement).dataset.pt;
        if (target !== undefined) {
          const i = Number(target);
          onSel(i);
          setDrag(i);
          (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
          return;
        }
        const pt = { u: snapT(u), v: snapT(v) };
        const seg = nearSegment(u, v);
        if (seg !== null && pts.length >= 3) {
          const next = [...pts.slice(0, seg + 1), pt, ...pts.slice(seg + 1)];
          onPoints(next);
          onSel(seg + 1);
          setDrag(seg + 1);
        } else {
          onPoints([...pts, pt]);
          onSel(pts.length);
          setDrag(pts.length);
        }
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (pan.current) {
          const cur = camRef.current;
          setCam({ ...cur, cx: cur.cx - (e.clientX - pan.current.x) * cur.scale, cy: cur.cy - (e.clientY - pan.current.y) * cur.scale });
          pan.current = { x: e.clientX, y: e.clientY };
          return;
        }
        const [u, v] = toLocal(e);
        setHover([snapT(u), snapT(v)]);
        if (drag === null) return;
        const q = { ...pts[drag], u: snapT(u), v: snapT(v) };
        if (q.u === pts[drag].u && q.v === pts[drag].v) return;
        onPoints(pts.map((p, i) => (i === drag ? q : p)));
      }}
      onPointerUp={() => {
        pan.current = null;
        setDrag(null);
      }}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={(e) => {
        const target = (e.target as SVGElement).dataset.pt;
        if (target === undefined) return;
        const i = Number(target);
        onPoints(pts.map((p, k) => (k === i ? { ...p, round: !p.round } : p)));
      }}
    >
      {lines}
      <rect className="face" x={0} y={0} width={su} height={sv} rx={1} />
      <text className="axis-label" x={0} y={-10 * px} fontSize={11 * px}>
        {fr.uFrom} →
      </text>
      <text
        className="axis-label"
        x={-6 * px}
        y={0}
        fontSize={11 * px}
        textAnchor="end"
        dominantBaseline="hanging"
      >
        {fr.vFrom}
      </text>
      <text
        className="axis-label"
        x={su}
        y={sv + 16 * px}
        fontSize={11 * px}
        textAnchor="end"
      >
        {formatLength(su)} × {formatLength(sv)}
      </text>
      {outline.length >= 3 && (
        <polygon
          className="shape"
          points={outline.map((p) => p.join(",")).join(" ")}
          strokeWidth={1.8 * px}
        />
      )}
      {outline.length === 2 && (
        <polyline
          className="shape"
          points={outline.map((p) => p.join(",")).join(" ")}
          strokeWidth={1.8 * px}
        />
      )}
      {hover && drag === null && pts.length > 0 && pts.length < 3 && (
        <line
          className="ghost"
          x1={pts[pts.length - 1].u}
          y1={pts[pts.length - 1].v}
          x2={hover[0]}
          y2={hover[1]}
          strokeWidth={1.2 * px}
          strokeDasharray={`${4 * px} ${4 * px}`}
        />
      )}
      {pts.map((p, i) => (
        <circle
          key={i}
          data-pt={i}
          className={`pt${p.round ? " round" : ""}${sel === i ? " sel" : ""}`}
          cx={p.u}
          cy={p.v}
          r={(sel === i ? 6 : 5) * px}
          strokeWidth={1.6 * px}
        />
      ))}
      {sel !== null && pts[sel] && (
        <text
          className="axis-label coord"
          x={pts[sel].u + 9 * px}
          y={pts[sel].v - 9 * px}
          fontSize={11 * px}
        >
          {formatLength(pts[sel].u)}, {formatLength(pts[sel].v)}
        </text>
      )}
    </svg>
  );
}
