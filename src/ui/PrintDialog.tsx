/**
 * 3D print: any design or part, as one model or as pieces to put together,
 * at any scale, sized for the printer on the Tools screen.
 */
import { useEffect, useMemo, useState } from "react";
import { MIN_WALL, printerRoom, type PrintJob, type PrintMode, type PrintScale } from "../core/print3d";
import { to3mf, toStl } from "../core/printFile";
import { formatLength, TICKS_PER_INCH } from "../core/units";
import { saveBinaryAs } from "../io/files";
import { requestPrintJob, stopPrintWorker } from "../io/printJob";
import { useStore } from "../store";
import { closeDialog, Modal } from "./Modal";

const SCALES = [1, 2, 4, 6, 8, 10, 12];
/** Plates drawn in the preview. */
const SHOWN = 12;

/** The last choices, kept while the app is open. */
let last: { mode: PrintMode; scale: PrintScale; custom: boolean } = { mode: "one", scale: "fit", custom: false };

const inch = (mm: number) => formatLength(Math.round((mm / 25.4) * 16) * (TICKS_PER_INCH / 16));
const ratioText = (r: number) => (r === 1 ? "full size" : `1:${+r.toFixed(2)}`);
const list = (xs: string[]) => (xs.length > 4 ? `${xs.slice(0, 3).join(", ")} and ${xs.length - 3} more` : xs.join(", "));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function PrintDialog({ selected }: { selected: boolean }) {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const tools = useStore((s) => s.tools);
  const [onlySelected, setOnlySelected] = useState(selected && selection.length > 0);
  const [{ mode, scale, custom }, setChoice] = useState(last);
  const [ratioInput, setRatioInput] = useState(() => (typeof last.scale === "number" ? String(last.scale) : "8"));
  const [job, setJob] = useState<PrintJob | null>(null);
  const [working, setWorking] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const choose = (c: Partial<typeof last>) => setChoice((x) => (last = { ...x, ...c }));
  const { name: printer, room } = useMemo(() => printerRoom(tools), [tools]);
  const hidden = project.parts.filter((p) => p.hidden).length;
  const ids = useMemo(
    () => project.parts.filter((p) => (onlySelected ? selection.includes(p.id) : !p.hidden)).map((p) => p.id),
    [project, selection, onlySelected],
  );
  const single = ids.length === 1;

  useEffect(() => {
    if (!ids.length) {
      setJob(null);
      setWorking(false);
      return;
    }
    setWorking(true);
    setError(null);
    let live = true;
    let cancel = () => {};
    // A moment's wait, so typing a scale doesn't start a job per key.
    const t = window.setTimeout(() => {
      const r = requestPrintJob(project, ids, { mode, scale, printer: room });
      cancel = r.cancel;
      r.result.then(
        (j) => {
          if (!live) return;
          setJob(j);
          setWorking(false);
        },
        (e) => {
          if (!live) return;
          setJob(null);
          setError(`Couldn't work out the print: ${(e as Error).message ?? e}`);
          setWorking(false);
        },
      );
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
      cancel();
    };
  }, [project, ids, mode, scale, room]);
  useEffect(() => stopPrintWorker, []);

  const typeRatio = (text: string) => {
    setRatioInput(text);
    const n = Number(text);
    if (n >= 0.1 && n <= 100) choose({ scale: n });
  };
  const badRatio = custom && !(Number(ratioInput) >= 0.1 && Number(ratioInput) <= 100);

  const ready = !!job && !working && !badRatio && job.pieces.length > 0;
  const base = (single && project.parts.find((p) => p.id === ids[0])?.name) || project.name || "Design";
  const save = async (kind: "3mf" | "stl") => {
    if (!job) return;
    try {
      const bed: [number, number] = [room[0], room[1]];
      const bytes = kind === "3mf" ? to3mf(job.pieces, bed) : toStl(job.pieces, bed);
      const file = `${base} ${job.ratio === 1 ? "full size" : `1-${+job.ratio.toFixed(2)}`}`.replace(/[\\/:*?"<>|]/g, "-");
      if (await saveBinaryAs(`${file}.${kind}`, bytes, { name: kind.toUpperCase(), extensions: [kind] })) closeDialog();
    } catch (e) {
      setError(`Couldn't save: ${(e as Error).message ?? e}`);
    }
  };

  return (
    <Modal
      wide
      title="3D print"
      sub={printer ? `Sized for your ${printer} (${Math.round(room[0])} × ${Math.round(room[1])} mm bed). Change it in My tools.` : "Sized for a 180 × 180 mm bed. Check a 3D printer in My tools to use yours."}
    >
      <div className="print-dialog">
        <div className="pd-side">
          {selection.length > 0 && (
            <>
              <div className="pd-label">Print</div>
              <div className="seg" role="radiogroup" aria-label="Print">
                <button className={onlySelected ? "" : "active"} onClick={() => setOnlySelected(false)}>
                  Whole design
                </button>
                <button className={onlySelected ? "active" : ""} onClick={() => setOnlySelected(true)}>
                  {selection.length === 1 ? "Selected part" : `${selection.length} selected`}
                </button>
              </div>
            </>
          )}
          {!single && (
            <>
              <div className="pd-label">As</div>
              <div className="seg" role="radiogroup" aria-label="As">
                <button className={mode === "one" ? "active" : ""} onClick={() => choose({ mode: "one" })}>
                  One model
                </button>
                <button className={mode === "pieces" ? "active" : ""} onClick={() => choose({ mode: "pieces" })}>
                  Separate pieces
                </button>
              </div>
              <p className="muted small pd-note">
                {mode === "one" ? "Everything joined up, with no assembly." : "Each part laid flat, to put together after. Joints get a little room so they slide in."}
              </p>
            </>
          )}
          <label className="field">
            Size
            <select
              value={custom ? "custom" : String(scale)}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "custom") {
                  const n = Number(ratioInput);
                  choose({ custom: true, ...(n >= 0.1 && n <= 100 ? { scale: n } : {}) });
                } else choose({ custom: false, scale: v === "fit" ? "fit" : Number(v) });
              }}
            >
              <option value="fit">As big as fits my printer</option>
              {SCALES.map((s) => (
                <option key={s} value={s}>
                  {s === 1 ? "Full size" : `1:${s} scale`}
                </option>
              ))}
              <option value="custom">Another scale…</option>
            </select>
          </label>
          {custom && (
            <label className="field inline-field">
              1 :
              <input value={ratioInput} inputMode="decimal" aria-label="Scale, 1 to" aria-invalid={badRatio} onChange={(e) => typeRatio(e.target.value)} />
            </label>
          )}
          {badRatio && <p className="small pd-warn">Type a number from 0.1 to 100. 8 prints it an eighth of its size.</p>}
          {job && !badRatio && !job.tooMany && job.pieces.length > 0 && <Summary job={job} mode={single ? "one" : mode} />}
          {!onlySelected && hidden > 0 && <p className="muted small">{plural(hidden, "hidden part")} left out.</p>}
        </div>
        <div className={`pd-view${working ? " working" : ""}`} aria-busy={working}>
          {job && !job.tooMany && job.pieces.length > 0 && <Plates job={job} bed={[room[0], room[1]]} />}
          {job?.tooMany && !working && (
            <p className="pd-empty">
              At this size it would take about {job.tooMany.toLocaleString()} sections. Pick a smaller scale, or print fewer parts at a time.
            </p>
          )}
          {!ids.length && <p className="pd-empty">Nothing to print. Add a part first, or show the hidden ones.</p>}
          {working && <span className="pd-busy">Working it out…</span>}
        </div>
      </div>
      {error && (
        <p className="small pd-warn" role="alert">
          {error}
        </p>
      )}
      <div className="modal-foot">
        <button onClick={closeDialog}>Cancel</button>
        <button disabled={!ready} onClick={() => void save("stl")} title="One file any slicer opens, with everything in it as a single object">
          Save STL
        </button>
        <button className="primary" disabled={!ready} onClick={() => void save("3mf")} title="Keeps every piece separate and named. Best for Bambu Studio.">
          Save 3MF
        </button>
      </div>
    </Modal>
  );
}

/** What you'll get, and anything to watch for. */
function Summary({ job, mode }: { job: PrintJob; mode: PrintMode }) {
  const real = job.pieces.filter((p) => !p.peg).length;
  return (
    <div className="pd-summary">
      <div className="pd-ratio">{job.ratio === 1 ? "Full size" : ratioText(job.ratio)}</div>
      <div className="small">
        {inch(job.overall[0])} wide × {inch(job.overall[1])} deep × {inch(job.overall[2])} tall{mode === "pieces" ? " put together" : ""}
      </div>
      <div className="small muted">
        {plural(real, "piece")}
        {job.pegs > 0 && ` and ${plural(job.pegs, "peg")}`} on {plural(job.plates, "plate")}
      </div>
      <ul className="small">
        {job.sections > 0 && (
          <li>
            Too big for the bed in one go, so it's cut into sections.
            {job.pegs > 0 ? " Glue them together with the printed pegs in the matching holes." : " Glue them edge to edge."}
          </li>
        )}
        {mode === "one" && job.bodies > 1 && <li className="pd-warn">Some parts don't touch, so it prints as {job.bodies} loose pieces.</li>}
        {job.thin.length > 0 && (
          <li className="pd-warn">
            Under {MIN_WALL} mm thick at this size, so may not print: {list(job.thin)}.
          </li>
        )}
        {job.failed.length > 0 && <li className="pd-warn">Couldn't build, so left out: {list(job.failed)}.</li>}
        <li>Turned to sit on the best flat side. Turn on supports in your slicer if anything hangs in the air.</li>
        {job.plates > 1 && <li>In your slicer, use Arrange to spread the pieces over {job.plates} plates.</li>}
      </ul>
    </div>
  );
}

/** The plates from above. */
function Plates({ job, bed }: { job: PrintJob; bed: [number, number] }) {
  const shown = Math.min(job.plates, SHOWN);
  const cols = shown === 1 ? 1 : shown <= 4 ? 2 : shown <= 9 ? 3 : 4;
  return (
    <>
      <div className="pd-plates" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {Array.from({ length: shown }, (_, k) => (
          <svg key={k} viewBox={`-1 -1 ${bed[0] + 2} ${bed[1] + 2}`} role="img" aria-label={`Plate ${k + 1}`}>
            <rect className="pd-bed" width={bed[0]} height={bed[1]} rx={5} />
            {/* The bed's front is at the bottom, so y runs up. */}
            <g transform={`translate(0 ${bed[1]}) scale(1 -1)`}>
              {job.pieces.map((p, i) => {
                const at = job.places[i];
                if (at.plate !== k) return null;
                const d = p.outline.map((o) => `M${o.map(([x, y]) => (at.turned ? [p.size[1] - y, x] : [x, y]).map((c) => c.toFixed(1)).join(" ")).join("L")}Z`).join("");
                return (
                  <path key={i} className={p.peg ? "peg" : undefined} fillRule="evenodd" transform={`translate(${at.x} ${at.y})`} d={d}>
                    <title>{`${p.name}: ${p.size.map((s) => Math.round(s)).join(" × ")} mm`}</title>
                  </path>
                );
              })}
            </g>
          </svg>
        ))}
      </div>
      {job.plates > shown && <p className="muted small pd-more">and {plural(job.plates - shown, "more plate")}</p>}
    </>
  );
}
