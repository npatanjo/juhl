/**
 * The part editor: one part on its own, filling the view, with a modeling
 * tool palette down the left (sketch on a face, place cuts, fillet and
 * chamfer edges), its cuts and their sizes in the panel on the right, and a
 * bar at the bottom to copy the cuts to matching parts and to finish.
 *
 * Open it from the right-click menu (Edit part), the smart bar, or Enter with
 * one part selected. Esc steps back: out of a sketch, then to the Select
 * tool, then out of the editor.
 */
import { useEffect, useMemo, useState } from "react";
import { getStock } from "../core/catalog";
import { isMade, localSize, partWorldBox, type Part } from "../core/model";
import { matchingParts, placeNames, type CopyMode, type EditTool } from "../core/partEdit";
import { formatLength } from "../core/units";
import { useStore } from "../store";
import { Icon, type IconName } from "./icons";
import { MenuButton } from "./Popover";

interface ToolDef {
  tool: EditTool;
  icon: IconName;
  label: string;
  key?: string;
  hint: string;
}

/** The palette, in groups. Keys work while the editor is open. */
export const EDIT_TOOLS: { group: string; tools: ToolDef[] }[] = [
  {
    group: "",
    tools: [{ tool: "select", icon: "pointer", label: "Select", key: "V", hint: "Drag a face to push or pull it. Drag a corner, an edge or an angled face to move it (Shift-click picks more). Click a cut to edit it." }],
  },
  {
    group: "Shape",
    tools: [{ tool: "point", icon: "vertex", label: "Point", key: "P", hint: "Click an edge or a face to add a point there, then drag it like a corner. A slope starts at the points you add." }],
  },
  {
    group: "Sketch",
    tools: [
      { tool: "line", icon: "line", label: "Line", key: "L", hint: "Click points on a face. Click the first point again (or press Enter) to close the shape." },
      { tool: "rect", icon: "rect", label: "Rectangle", key: "R", hint: "Click one corner, then the opposite corner." },
      { tool: "circle", icon: "circle", label: "Circle", key: "C", hint: "Click the middle, then the edge. It becomes a drilled hole." },
      { tool: "curve", icon: "curve", label: "Curve", key: "S", hint: "Click points; a smooth curve runs through them. Close it like a line." },
    ],
  },
  {
    group: "Cut",
    tools: [
      { tool: "hole", icon: "hole", label: "Hole", key: "H", hint: "Click where to drill. Keep clicking for more." },
      { tool: "hole-row", icon: "holeRow", label: "Row of holes", hint: "Click a face: shelf-pin holes along it." },
      { tool: "taper", icon: "taper", label: "Taper", key: "T", hint: "Click the face to taper, near the end that should be thinnest (the foot of a leg)." },
      { tool: "end-cut", icon: "miter", label: "Angled end", key: "A", hint: "Click near the end to miter or bevel it." },
      { tool: "notch", icon: "notch", label: "Notch", key: "N", hint: "Click near an edge or end: a notch is cut there." },
      { tool: "dado", icon: "dado", label: "Dado", key: "D", hint: "Click where a channel should cross the part." },
      { tool: "groove", icon: "groove", label: "Groove", key: "G", hint: "Click where a channel should run along the part." },
      { tool: "rabbet", icon: "rabbet", label: "Rabbet", key: "B", hint: "Click near the edge or end to step." },
      { tool: "arc", icon: "arc", label: "Curved cut", key: "U", hint: "Click near an edge: an arch is cut into it." },
    ],
  },
  {
    group: "Edges",
    tools: [
      { tool: "fillet", icon: "fillet", label: "Fillet", key: "F", hint: "Drag any edge in to round it over. An edge that runs on across a joint rounds all the way." },
      { tool: "chamfer", icon: "chamfer", label: "Chamfer", key: "K", hint: "Drag any edge in to chamfer it." },
    ],
  },
];

const ALL_TOOLS = EDIT_TOOLS.flatMap((g) => g.tools);
/** Editor keys (lower case) to tools. */
export const EDIT_KEYS: Record<string, EditTool> = Object.fromEntries(ALL_TOOLS.filter((t) => t.key).map((t) => [t.key!.toLowerCase(), t.tool]));

export function PartEditor() {
  const editing = useStore((s) => s.editing);
  const part = useStore((s) => (s.editing ? s.project.parts.find((p) => p.id === s.editing!.partId) : undefined));
  // The part went away (undo, delete): close the editor.
  useEffect(() => {
    if (editing && !part) useStore.getState().leaveEditor();
  }, [editing, part]);
  if (!editing || !part) return null;
  return (
    <>
      <ToolPalette part={part} tool={editing.tool} />
      <EditorBar part={part} />
      <ToolHint tool={editing.tool} />
    </>
  );
}

function ToolPalette({ part, tool }: { part: Part; tool: EditTool }) {
  const board = !isMade(part);
  const measuring = useStore((s) => s.measuring);
  const section = useStore((s) => !!s.section);
  const st = useStore.getState;
  return (
    <div className="float tool-palette" role="toolbar" aria-label="Modeling tools" aria-orientation="vertical">
      {EDIT_TOOLS.map((g) => (
        <div key={g.group || "select"} className="tp-group">
          {g.group && <div className="tp-label">{g.group}</div>}
          {g.tools.map((t) => {
            const off = !board && t.tool !== "select";
            return (
              <button
                key={t.tool}
                className={`tp-btn${tool === t.tool && !measuring ? " active" : ""}`}
                disabled={off}
                title={off ? `${t.label}: for boards` : `${t.label}${t.key ? ` (${t.key})` : ""}. ${t.hint}`}
                aria-pressed={tool === t.tool}
                onClick={() => st().setEditTool(tool === t.tool ? "select" : t.tool)}
              >
                <Icon name={t.icon} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      ))}
      <div className="tp-group">
        <div className="tp-label">Inspect</div>
        <button
          className={`tp-btn${measuring ? " active" : ""}`}
          title="Tape measure (M): click two points"
          aria-pressed={measuring}
          onClick={() => {
            const s = st();
            if (s.editing?.tool !== "select") s.setEditTool("select");
            s.setViewOption({ measuring: !s.measuring });
          }}
        >
          <Icon name="measure" />
          <span>Measure</span>
        </button>
        <button
          className={`tp-btn${section ? " active" : ""}`}
          title="Section: cut the view open to see inside"
          aria-pressed={section}
          onClick={() => {
            const s = st();
            // Through the middle of the part where it stands (its own length may run up or across).
            const b = partWorldBox(part);
            s.setViewOption({ section: s.section ? null : { axis: 0, at: Math.round((b.min[0] + b.max[0]) / 2), flip: false } });
          }}
        >
          <Icon name="section" />
          <span>Section</span>
        </button>
      </div>
    </div>
  );
}

/** What the tool does, at the top of the view, while it's on. */
function ToolHint({ tool }: { tool: EditTool }) {
  const measuring = useStore((s) => s.measuring);
  if (measuring || tool === "select") return null;
  const t = ALL_TOOLS.find((x) => x.tool === tool);
  if (!t) return null;
  return (
    <div className="mode-hint">
      {t.label}: {t.hint} Esc when done.
    </div>
  );
}

function sizeText(p: Part): string {
  const d = localSize(p);
  if (isMade(p)) return `${formatLength(d[0])} × ${formatLength(d[2])} × ${formatLength(d[1])}`;
  return `${formatLength(p.length)} × ${formatLength(p.width)} · ${getStock(p.stockId).name}`;
}

function EditorBar({ part }: { part: Part }) {
  const cuts = (part.features ?? []).filter((f) => f.type !== "part-cut").length;
  return (
    <div className="float smartbar editor-bar" role="toolbar" aria-label="Part editor">
      <span className="eb-badge">
        <Icon name="editPart" size={16} />
        Editing
      </span>
      <span className="sb-title" title={part.name}>
        {part.name}
      </span>
      <span className="eb-size">{sizeText(part)}</span>
      <div className="sb-sep" />
      <MenuButton
        above
        className="sb"
        title={cuts ? "Give the matching parts (the other legs, the other rails) these cuts" : "Add a cut first, then copy it to the matching parts"}
        button={() => (
          <>
            <Icon name="copyTo" />
            <span>Copy cuts to…</span>
          </>
        )}
      >
        {(close) => <CopyCuts part={part} close={close} />}
      </MenuButton>
      <button className="sb primary" title="Back to the whole design (Esc)" onClick={() => useStore.getState().leaveEditor()}>
        <Icon name="check" />
        <span>Done</span>
      </button>
    </div>
  );
}

/** Pick the parts to copy this part's cuts to: the matching ones are listed (and ticked) first. */
function CopyCuts({ part, close }: { part: Part; close: () => void }) {
  const parts = useStore((s) => s.project.parts);
  const matching = useMemo(() => matchingParts(useStore.getState().project, part.id), [part.id, parts]);
  const where = useMemo(() => placeNames([part, ...matching]), [part, matching]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(matching.map((p) => p.id)));
  const [mode, setMode] = useState<CopyMode>("match");
  const [done, setDone] = useState<string | null>(null);
  const cuts = (part.features ?? []).filter((f) => f.type !== "part-cut").length;
  if (isMade(part)) return <div className="copy-cuts">Copying cuts works on boards.</div>;
  return (
    <div className="copy-cuts" onPointerDown={(e) => e.stopPropagation()}>
      <div className="menu-label">
        Copy {cuts} cut{cuts === 1 ? "" : "s"} from {part.name}
        {where.get(part.id) ? ` (${where.get(part.id)})` : ""} to
      </div>
      {matching.length === 0 && <p className="cc-empty">No other parts are cut from {getStock(part.stockId).name} at this length and width.</p>}
      {matching.map((p) => (
        <label key={p.id} className="check cc-row">
          <input
            type="checkbox"
            checked={picked.has(p.id)}
            onChange={(e) => {
              const next = new Set(picked);
              if (e.target.checked) next.add(p.id);
              else next.delete(p.id);
              setPicked(next);
            }}
          />
          {p.name}
          {where.get(p.id) && <span className="cc-where">{where.get(p.id)}</span>}
        </label>
      ))}
      {matching.length > 0 && (
        <>
          <div className="seg cc-mode" role="radiogroup" aria-label="How to copy">
            <button className={mode === "match" ? "active" : ""} role="radio" aria-checked={mode === "match"} onClick={() => setMode("match")} title="Each copy is the mirror image, so the cuts face the same way on every corner">
              Mirror to fit
            </button>
            <button className={mode === "same" ? "active" : ""} role="radio" aria-checked={mode === "same"} onClick={() => setMode("same")} title="Exactly the same cuts in the same places on each part">
              Same as this
            </button>
          </div>
          <p className="cc-note">
            {mode === "match" ? "Like the four legs of a table: cuts on the inside faces end up on the inside of each one." : "Every part gets the cuts in the same spots."} Their own cuts are replaced; cuts fitted to touching parts stay.
          </p>
          {done && <p className="cc-note warn">{done}</p>}
          <button
            className="primary"
            disabled={!picked.size || !cuts}
            onClick={() => {
              const asIs = useStore.getState().copyCutsTo(part.id, [...picked], mode);
              if (asIs.length) {
                const names = parts.filter((p) => asIs.includes(p.id)).map((p) => p.name);
                setDone(`${names.join(", ")} ${asIs.length === 1 ? "is" : "are"} turned differently, so ${asIs.length === 1 ? "it" : "they"} got the cuts as they are.`);
              } else close();
            }}
          >
            Copy to {picked.size} part{picked.size === 1 ? "" : "s"}
          </button>
        </>
      )}
    </div>
  );
}
