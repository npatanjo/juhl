import { curveSamples, ovalRatio, profileSamples, tubeRun, type BentForm, type TubeForm, type TurnedForm } from "../core/forms";
import { scaleTurned, type MadeGroup, type MadeKind, type Station } from "../core/made";
import { curveSvg, printParts, profileTemplates, shadePatternSvg, templatesSvg, to3mf, toStl } from "../core/profileTemplates";
import { manifoldLib } from "../core/shape";
import { findTool, type Tool } from "../core/tools";
import { formatLength, type Ticks } from "../core/units";
import { saveBinaryAs, saveTextAs } from "../io/files";

const fl = (t: Ticks) => formatLength(Math.round(t));

const ROUTE: Record<MadeGroup["route"], string> = { make: "", buy: "Buy", send: "Buy or send out" };

/** The printer's bed in mm, from the Tools screen (A1 mini by default). */
function bedOf(tools: Tool[]): [number, number] {
  const p = tools.find((t) => t.owned && t.caps.some((c) => c.op === "print-3d"));
  const c = p?.caps.find((x) => x.op === "print-3d");
  return c?.maxDepth && c.maxLength ? [(c.maxDepth / 64) * 25.4, (c.maxLength / 64) * 25.4] : [180, 180];
}

type CardProps = { g: MadeGroup; tools: Tool[] };
const Chart = ({ g }: CardProps) => <ProfileAndChart form={g.form as TurnedForm} stations={g.stations!} note={g.spunDisc ? `Spin from a ${fl(g.spunDisc)} disc.` : undefined} />;

/** The numbers and drawings for each kind of made part (the compiler wants one for every kind). */
const DETAILS: Record<MadeKind, ((p: CardProps) => React.ReactNode) | null> = {
  "turned-wood": TurnedWood,
  "shaped-wood": ShapedWood,
  thrown: Thrown,
  spun: Chart,
  "turned-metal": Chart,
  shade: Shade,
  tube: Tube,
  "bent-wood": Bent,
  sling: Bent,
  cushion: Cushion,
  hardware: null,
};

function Details(p: CardProps) {
  const D = DETAILS[p.g.kind];
  return D ? <D {...p} /> : null;
}

/** "Tall and round" for turned kinds, else length by width. */
const ROUND: Record<MadeKind, boolean> = { "turned-wood": true, "shaped-wood": false, thrown: true, spun: true, "turned-metal": true, shade: true, tube: false, "bent-wood": false, sling: false, cushion: false, hardware: false };

/** One made part group in the plan: steps, numbers to work to, drawings and template exports. */
export function MadeCard({ g, tools, ops }: { g: MadeGroup; tools: Tool[]; ops: React.ReactNode }) {
  const name = [...new Set(g.parts.map((p) => p.name))].join(", ");
  return (
    <div className="made-card">
      <div className="made-head">
        <span className="part-label">{g.label}</span>
        <div>
          <b>{name}</b>
          {g.qty > 1 && <span className="muted"> × {g.qty}</span>}
          <div className="muted small">
            {g.title} · {ROUND[g.kind] ? `${fl(g.dims[0])} tall, ${fl(g.dims[2])} round` : g.kind === "shaped-wood" ? `${fl(g.dims[0])} long, ${fl(g.dims[2])} × ${fl(g.dims[1])} oval` : `${fl(g.dims[0])} × ${fl(g.dims[2])}`}
          </div>
        </div>
        {g.route !== "make" && <span className="badge route">{ROUTE[g.route]}</span>}
      </div>
      {ops}
      <Details g={g} tools={tools} />
    </div>
  );
}

function TurnedWood({ g, tools }: { g: MadeGroup; tools: Tool[] }) {
  const b = g.blank!;
  const f = g.form as TurnedForm;
  return (
    <>
      <p className="small">
        Blank: {b.pieces[0].count > 1 ? `glue ${b.pieces[0].count} pieces of ${b.stock.name} into ` : `cut from ${b.stock.name}: `}
        {fl(b.square)} square × {fl(b.length)} {b.mode === "spindle" ? "long, turned between centers" : "thick, turned on a faceplate"}.
      </p>
      <ProfileAndChart form={f} stations={g.stations!} note="Set calipers to each diameter and part down to it at its mark, then shape between the marks." />
      <TemplateButtons name={`${g.parts[0].name} profile`} form={f} tools={tools} what="Profile gauge" />
    </>
  );
}

function ShapedWood({ g, tools }: { g: MadeGroup; tools: Tool[] }) {
  const b = g.blank!;
  const f = g.form as TurnedForm;
  return (
    <>
      <p className="small">
        Blank: {b.pieces[0].count > 1 ? `glue ${b.pieces[0].count} pieces of ${b.stock.name} into ` : `cut from ${b.stock.name}: `}
        {fl(b.square)} wide × {fl(b.thick ?? b.square)} thick × {fl(b.length)} long. The chart gives the width at each mark; the thickness is {Math.round(ovalRatio(f) * 100)}% of it.
      </p>
      <ProfileAndChart form={f} stations={g.stations!} note="Mark each width on the blank, saw the outline, then shape the oval between the marks." />
      <TemplateButtons name={`${g.parts[0].name} outline`} form={f} tools={tools} what="Section gauge" />
    </>
  );
}

function Thrown({ g, tools }: { g: MadeGroup; tools: Tool[] }) {
  const c = g.clay!;
  const wet = scaleTurned(g.form as TurnedForm, c.scale);
  return (
    <>
      <div className="clay-numbers">
        <div>
          <span className="muted small">Throw to (wet)</span>
          <b>
            {fl(c.wetHeight)} × {fl(c.wetDiameter)}
          </b>
        </div>
        <div>
          <span className="muted small">Fires to</span>
          <b>
            {fl(g.dims[0])} × {fl(g.dims[2])}
          </b>
        </div>
        <div>
          <span className="muted small">Shrinkage</span>
          <b>{Math.round(c.shrink * 100)}%</b>
        </div>
        <div>
          <span className="muted small">Clay</span>
          <b>{c.pounds} lb</b>
        </div>
        <div>
          <span className="muted small">Walls (wet)</span>
          <b>{fl(c.wetWall)}</b>
        </div>
        <div>
          <span className="muted small">Glaze</span>
          <b>{c.glaze}</b>
        </div>
      </div>
      <ProfileAndChart form={wet} stations={c.wetStations} note="Wet sizes. The outside rib, inside rib and rim gauge below are drawn at this size." />
      <TemplateButtons name={`${g.parts[0].name} throwing template`} form={wet} tools={tools} what="Throwing template" />
    </>
  );
}

/** Export buttons for a profile template: paper (SVG) and 3D print (STL, 3MF). */
function TemplateButtons({ name, form, tools, what }: { name: string; form: TurnedForm; tools: Tool[]; what: string }) {
  const bed = bedOf(tools);
  const printer = tools.find((t) => t.owned && t.caps.some((c) => c.op === "print-3d"));
  const parts = () => {
    const m = manifoldLib();
    if (!m) throw new Error("The 3D engine is still loading. Try again in a moment.");
    return printParts(m, profileTemplates(form), bed);
  };
  return (
    <div className="template-actions no-print">
      <span className="small muted">{what}:</span>
      <button onClick={() => void saveTextAs(`${name}.svg`, templatesSvg(profileTemplates(form), name), { name: "SVG drawing", extensions: ["svg"] })}>Print on paper (SVG)</button>
      <button onClick={() => void saveBinaryAs(`${name}.3mf`, to3mf(parts()), { name: "3MF", extensions: ["3mf"] })}>3D print (3MF)</button>
      <button onClick={() => void saveBinaryAs(`${name}.stl`, toStl(parts()), { name: "STL", extensions: ["stl"] })}>STL</button>
      <span className="small muted">
        {printer ? `Sized for your ${printer.name.replace(/\s*\(.*\)$/, "")} (${Math.round(bed[0])} × ${Math.round(bed[1])} mm); long pieces print in parts.` : "Check a 3D printer on the Tools screen to size prints for its bed."}
      </span>
    </div>
  );
}

/** Side view of a turned piece with the sizing marks, and the chart. */
function ProfileAndChart({ form, stations, note }: { form: TurnedForm; stations: Station[]; note?: string }) {
  const s = profileSamples(form, 16).map(([x, r]) => [r / 64, x / 64]);
  const H = Math.max(...s.map((p) => p[1]));
  const R = Math.max(...s.map((p) => p[0]));
  const pad = Math.max(H, 2 * R) * 0.08;
  const right = s.map(([r, x]) => `${r.toFixed(3)},${(-x).toFixed(3)}`);
  const left = [...s].reverse().map(([r, x]) => `${(-r).toFixed(3)},${(-x).toFixed(3)}`);
  const sw = Math.max(H, 2 * R) / 300;
  const marks = stations.filter((_, i) => stations.length < 30 || i % 2 === 0);
  return (
    <div className="turn-chart">
      <svg viewBox={`${-R - pad} ${-H - pad} ${2 * R + 2 * pad + R * 0.9} ${H + 2 * pad}`} className="profile-svg" style={{ height: Math.min(440, Math.max(180, stations.length * 21)) }}>
        <path d={`M0,${(-s[0][1]).toFixed(3)} L${right.join(" L")} L${left.join(" L")}Z`} fill="rgba(224,119,46,.08)" stroke="#222" strokeWidth={sw * 1.5} />
        {form.wall && (
          <path
            d={`M${s.map(([r, x]) => `${Math.max(0, r - form.wall! / 64).toFixed(3)},${(-x).toFixed(3)}`).join(" L")}`}
            fill="none"
            stroke="#888"
            strokeDasharray={`${sw * 4} ${sw * 3}`}
            strokeWidth={sw}
          />
        )}
        <line x1={0} y1={pad * 0.5} x2={0} y2={-H - pad * 0.5} stroke="#999" strokeDasharray={`${sw * 6} ${sw * 3}`} strokeWidth={sw} />
        {marks.map((m) => (
          <line key={m.at} x1={m.diameter / 128} y1={-m.at / 64} x2={R + pad * 0.6} y2={-m.at / 64} stroke="#e0772e" strokeWidth={sw * 0.8} />
        ))}
      </svg>
      <table className="station-table">
        <thead>
          <tr>
            <th className="num">From bottom</th>
            <th className="num">Diameter</th>
          </tr>
        </thead>
        <tbody>
          {stations.map((m) => (
            <tr key={m.at}>
              <td className="num">{fl(m.at)}</td>
              <td className="num">{fl(m.diameter)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {note && <p className="muted small chart-note">{note}</p>}
    </div>
  );
}

function Shade({ g }: { g: MadeGroup }) {
  const sh = g.shade!;
  const name = `${g.parts[0].name} pattern`;
  return (
    <>
      <p className="small">
        {fl(sh.top)} top × {fl(sh.bottom)} bottom × {fl(sh.height)} tall ({fl(sh.slant)} along the side). Pattern {fl(sh.pattern.width)} × {fl(sh.pattern.height)}. A {Math.round(sh.harp / 64)}" harp puts the top ring at the top of the harp.
      </p>
      <div className="template-actions no-print">
        <button onClick={() => void saveTextAs(`${name}.svg`, shadePatternSvg(sh.pattern, g.parts[0].name), { name: "SVG drawing", extensions: ["svg"] })}>Full-size pattern (SVG)</button>
      </div>
    </>
  );
}

function Tube({ g }: { g: MadeGroup }) {
  const t = g.tube!;
  const f = g.form as TubeForm;
  const run = tubeRun(f);
  return (
    <>
      <p className="small">
        {fl(t.od)} tube, {fl(t.wall)} wall. Cut {fl(t.cutLength)} (includes 2" at each end for the bender to grip). Bend radius {fl(t.bend)}.
      </p>
      {t.bends.length > 0 && (
        <table className="station-table bend-table">
          <thead>
            <tr>
              <th>Bend</th>
              <th className="num">Mark from start</th>
              <th className="num">Angle</th>
              <th className="num">Roll first</th>
            </tr>
          </thead>
          <tbody>
            {t.bends.map((b, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td className="num">{fl(b.mark + (t.cutLength - run.length) / 2)}</td>
                <td className="num">{b.angle}°</td>
                <td className="num">{i === 0 ? "" : `${b.roll}°`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Bent({ g }: { g: MadeGroup }) {
  const b = g.bent!;
  const f = g.form as BentForm;
  const name = `${g.parts[0].name} form`;
  return (
    <>
      <p className="small">
        {g.kind === "bent-wood"
          ? `${b.layers} layers of ${fl(b.veneer)} veneer, ${fl(b.flatLength)} along the curve × ${fl(b.width)} wide.`
          : `Flat piece ${fl(b.flatLength + 2 * b.wrap)} × ${fl(b.width)}: ${fl(b.flatLength)} between rails plus ${fl(b.wrap)} to wrap each end.`}
      </p>
      <div className="template-actions no-print">
        <button onClick={() => void saveTextAs(`${name}.svg`, curveSvg(curveSamples(f, 24), f.thick, g.parts[0].name), { name: "SVG drawing", extensions: ["svg"] })}>
          Full-size curve (SVG)
        </button>
      </div>
    </>
  );
}

function Cushion({ g }: { g: MadeGroup }) {
  const c = g.cushion!;
  return (
    <>
      <p className="small">
        Foam: {c.foam.name}, {fl(c.foam.length)} × {fl(c.foam.width)} × {fl(c.foam.thick)}.
        {c.yards ? ` About ${c.yards} yd of fabric.` : ""}
        {c.sqft ? ` About ${c.sqft} sq ft of leather.` : ""}
        {c.piping ? ` ${Math.ceil((c.piping / 64 / 36) * 4) / 4} yd of piping.` : ""}
        {c.buttons ? ` ${c.buttons} buttons.` : ""}
      </p>
      <table className="station-table">
        <thead>
          <tr>
            <th>Cover piece</th>
            <th className="num">Qty</th>
            <th className="num">Length</th>
            <th className="num">Width</th>
          </tr>
        </thead>
        <tbody>
          {c.panels.map((p) => (
            <tr key={p.name}>
              <td>{p.name}</td>
              <td className="num">{p.qty}</td>
              <td className="num">{fl(p.length)}</td>
              <td className="num">{fl(p.width)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export const toolName = (tools: Tool[], id: string) => findTool(tools, id)?.name ?? id;
