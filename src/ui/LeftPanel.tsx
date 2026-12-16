import { useMemo, useState, type ReactNode } from "react";
import { makePart, partWorldBox, type Part } from "../core/model";
import { ALL_WOODS, COMMON_WOODS, SHAPES, shapePart } from "../core/shapes";
import { swatch } from "../scene/woodTextures";
import { IsoPreview } from "./Dialogs";
import { CYLINDER, MADE_SHAPES, MADE_STOCK, madePart, OVAL, type MadeShape } from "../core/madeEdit";
import { bentOutline, ovalRatio, profileSamples, type BentForm, type TubeForm, type TurnedForm } from "../core/forms";
import { findMaterial } from "../core/materials";
import { unionBoxes } from "../core/geometry";
import { solveParams } from "../core/params";
import { getSpecies, speciesSections } from "../core/species";
import { formatLength, inches } from "../core/units";
import { useStore, type LeftTab } from "../store";
import { Icon, type IconName } from "./icons";
import { JointList } from "./Inspector";
import { LengthInput } from "./LengthInput";

const TABS: { id: LeftTab; icon: IconName; label: string }[] = [
  { id: "add", icon: "add", label: "Add" },
  { id: "parts", icon: "parts", label: "Parts" },
  { id: "params", icon: "params", label: "Sizes" },
  { id: "library", icon: "library", label: "Library" },
];

/** The floating panel on the left: add stock, the parts outliner, named sizes, saved parts. */
export function LeftPanel() {
  const tab = useStore((s) => s.leftTab);
  const open = useStore((s) => s.leftOpen);
  const set = useStore((s) => s.setViewOption);
  const count = useStore((s) => s.project.parts.length);
  return (
    <aside className={`float left-panel${open ? "" : " collapsed"}`} aria-label="Design panel">
      <div className="panel-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id && open ? "active" : ""}
            onClick={() => set(tab === t.id ? { leftOpen: !open } : { leftTab: t.id, leftOpen: true })}
            title={tab === t.id && open ? "Collapse the panel" : t.label}
          >
            <Icon name={t.icon} />
            {t.label}
            {t.id === "parts" && count > 0 && <span className="tab-count">{count}</span>}
          </button>
        ))}
      </div>
      {open && (
        <div className="panel-body" key={tab}>
          {tab === "add" && <AddTab />}
          {tab === "parts" && <PartsTab />}
          {tab === "params" && <ParamsTab />}
          {tab === "library" && <LibraryTab />}
        </div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Add

function AddTab() {
  const addPart = useStore((s) => s.addPart);
  const set = useStore((s) => s.setViewOption);
  const wood = useStore((s) => s.addWood);
  const sp = getSpecies(wood);
  const common = COMMON_WOODS.map(getSpecies);
  const previews = useMemo(
    () =>
      SHAPES.map((shape) => {
        const made = shapePart(shape, wood);
        return { shape, made, part: made ? makePart(made.stockId, made.opts) : null };
      }),
    [wood],
  );
  // The box is a plain board (the first board sold in this wood); a sheet wood gives a panel.
  const box = previews.find((p) => p.shape.id === (sp.type === "sheet" ? "panel" : "board") && p.made) ?? previews.find((p) => p.made);
  return (
    <>
      <button className="template-cta" onClick={() => set({ dialog: { kind: "wizard" } })}>
        <Icon name="wizard" />
        <span>
          <b>Start from a template</b>
          <span className="small muted">Cases, tables, lamps, chairs and wall shelving</span>
        </span>
      </button>

      <h3 className="add-head">Wood</h3>
      <div className="wood-grid" role="radiogroup" aria-label="Wood">
        {common.map((w) => (
          <button
            key={w.id}
            role="radio"
            aria-checked={w.id === wood}
            className={`wood-chip${w.id === wood ? " active" : ""}`}
            onClick={() => set({ addWood: w.id })}
            title={w.name}
          >
            <img src={swatch(w.id)} alt="" />
            <span>{shortName(w.name)}</span>
          </button>
        ))}
      </div>
      <select
        className="more-woods"
        aria-label="More woods"
        value={COMMON_WOODS.includes(wood) ? "" : wood}
        onChange={(e) => e.target.value && set({ addWood: e.target.value })}
      >
        <option value="">{COMMON_WOODS.includes(wood) ? "More woods…" : sp.name}</option>
        {speciesSections(ALL_WOODS).map((g) => (
          <optgroup key={g.title} label={g.title}>
            {g.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      <h3 className="add-head">Start with a shape</h3>
      <div className="basic-grid">
        {box && (
          <button
            className="shape-tile basic"
            disabled={!box.made}
            title={box.made ? `Add a box in ${getSpecies(box.made.opts.speciesId!).name.toLowerCase()}. Drag its faces to size it; thickness snaps to lumber you can buy.` : `Not sold in ${sp.name.toLowerCase()}.`}
            onClick={() => box.made && addPart(box.made.stockId, { ...box.made.opts, name: "Box" })}
          >
            <span className="shape-pic">{box.part && <IsoPreview parts={[box.part]} height={46} />}</span>
            <b>Box</b>
            <span className="small muted">Flat or square parts.</span>
          </button>
        )}
        <button className="shape-tile basic" title="Add a cylinder: dowels, legs and posts. Drag the dots on it to reshape it into anything round." onClick={() => addPart(MADE_STOCK, madePart("cylinder", sp.type === "sheet" ? "walnut" : wood))}>
          <span className="shape-pic">
            <MadePreview shape="cylinder" wood={sp.color} />
          </span>
          <b>{CYLINDER.name}</b>
          <span className="small muted">Dowels, legs, posts.</span>
        </button>
        <button className="shape-tile basic" title="Add an oval: a flattened round, like mid-century chair arms and legs. Drag the dots to taper or flare it; set how flat in the panel." onClick={() => addPart(MADE_STOCK, madePart("oval", sp.type === "sheet" ? "walnut" : wood))}>
          <span className="shape-pic">
            <MadePreview shape="oval" wood={sp.color} />
          </span>
          <b>{OVAL.name}</b>
          <span className="small muted">Flattened arms and legs.</span>
        </button>
      </div>

      <h3 className="add-head">More shapes</h3>
      <AddGroup id="boards" title="Boards and panels" count={previews.length}>
        <div className="shape-grid">
          {previews.map(({ shape, made, part }) => (
            <button
              key={shape.id}
              className="shape-tile"
              disabled={!made}
              title={made ? `Add a ${shape.name.toLowerCase()} in ${getSpecies(made.opts.speciesId!).name.toLowerCase()}` : `Not sold in ${sp.name.toLowerCase()}. Pick another wood.`}
              onClick={() => made && addPart(made.stockId, made.opts)}
            >
              <span className="shape-pic">{part && <IsoPreview parts={[part]} height={46} />}</span>
              <b>{shape.name}</b>
              <span className="small muted">{made ? shape.hint : `Not in ${shortName(sp.name).toLowerCase()}`}</span>
            </button>
          ))}
        </div>
      </AddGroup>
      {MADE_GROUPS.map((g) => (
        <AddGroup key={g.id} id={g.id} title={g.title} count={g.shapes.length}>
          <div className="shape-grid">
            {g.shapes.map((id) => {
              const m = MADE_SHAPES.find((x) => x.id === id)!;
              return (
                <button key={m.id} className="shape-tile" title={`Add: ${m.name.toLowerCase()}`} onClick={() => addPart(MADE_STOCK, madePart(m.id, sp.type === "sheet" ? "walnut" : wood))}>
                  <span className="shape-pic">
                    <MadePreview shape={m.id} wood={sp.color} />
                  </span>
                  <b>{m.name}</b>
                  <span className="small muted">{m.hint}</span>
                </button>
              );
            })}
          </div>
        </AddGroup>
      ))}
      <p className="muted small add-note">Drag a part’s faces or the dots on its ends and edges to size it, or click a dot and type. Which boards and sheets to buy is worked out in the plan.</p>
    </>
  );
}

/** The made shapes under "More shapes", by what they're made of. */
const MADE_GROUPS: { id: string; title: string; shapes: MadeShape[] }[] = [
  { id: "turned", title: "Turned and bent wood", shapes: ["turned", "shell"] },
  { id: "clay", title: "Clay", shapes: ["thrown"] },
  { id: "metal", title: "Metal", shapes: ["spun", "tube"] },
  { id: "soft", title: "Soft: cushions, slings and shades", shapes: ["cushion", "sling", "shade"] },
  { id: "bought", title: "Bought parts", shapes: ["swivel-base", "lamp-kit", "wall-standard", "shelf-bracket"] },
];

const GROUPS_KEY = "furniture.addGroups";
function loadOpenGroups(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** A collapsible group of shapes in the Add panel. Which ones are open is remembered. */
function AddGroup({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(() => !!loadOpenGroups()[id]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ ...loadOpenGroups(), [id]: next }));
    } catch {
      /* not kept */
    }
  };
  return (
    <section className={`add-group${open ? " open" : ""}`}>
      <button className="add-group-head" onClick={toggle} aria-expanded={open}>
        <Icon name="chevron" size={14} className="icon chev" />
        <span>{title}</span>
        <span className="add-group-count">{count}</span>
      </button>
      {open && <div className="add-group-body">{children}</div>}
    </section>
  );
}

/** A small side-view drawing of a made part for its Add tile. */
function MadePreview({ shape, wood }: { shape: MadeShape; wood: string }) {
  const opts = useMemo(() => {
    const o = madePart(shape, "walnut");
    // The plain shapes drawn stubbier than they come, so their sections read.
    if ((shape === "cylinder" || shape === "oval") && o.form?.kind === "turned")
      return { ...o, form: { ...o.form, profile: o.form.profile.map((p) => ({ ...p, x: Math.round(p.x / 3) })) } };
    return o;
  }, [shape]);
  const f = opts.form!;
  const color = findMaterial(opts.materialId)?.color ?? wood;
  let d = "";
  let box = [0, 0, 1, 1];
  let stroke = false;
  let cap: { rx: number; ry: number; y: number } | null = null;
  if (f.kind === "turned") {
    const s = profileSamples(f as TurnedForm, 8);
    const right = s.map(([x, r]) => `${r.toFixed(1)},${(-x).toFixed(1)}`);
    const left = [...s].reverse().map(([x, r]) => `${(-r).toFixed(1)},${(-x).toFixed(1)}`);
    d = `M0,${-s[0][0]} L${right.join(" L")} L${left.join(" L")}Z`;
    const R = Math.max(...s.map((p) => p[1]));
    const H = Math.max(...s.map((p) => p[0]));
    box = [-R, -H, 2 * R, H];
    // The plain shapes are seen from a little above, so the top shows the section: round, or oval.
    if (shape === "cylinder" || shape === "oval") {
      const top = s[s.length - 1][1];
      const ry = top * 0.75 * ovalRatio(f as TurnedForm);
      cap = { rx: top, ry, y: -H };
      d = `M${-R},${-H} L${-R},0 A${R},${ry} 0 0 0 ${R},0 L${R},${-H}Z`;
      box = [-R, -H - ry, 2 * R, H + 2 * ry];
    }
  } else if (f.kind === "bent") {
    const o = bentOutline(f as BentForm, 8);
    d = `M${o.map(([x, y]) => `${x.toFixed(1)},${(-y).toFixed(1)}`).join(" L")}Z`;
    const xs = o.map((p) => p[0]);
    const ys = o.map((p) => -p[1]);
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  } else if (f.kind === "tube") {
    const p = (f as TubeForm).path;
    d = `M${p.map((v) => `${v[0]},${-v[1]}`).join(" L")}${(f as TubeForm).closed ? "Z" : ""}`;
    const xs = p.map((v) => v[0]);
    const ys = p.map((v) => -v[1]);
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    stroke = true;
  } else if (f.kind === "cushion") {
    d = "M2,-30 Q2,-44 20,-46 L76,-46 Q94,-44 94,-30 Q94,-16 76,-14 L20,-14 Q2,-16 2,-30Z";
    box = [0, -50, 96, 40];
  } else {
    const m = (f as { model: string }).model;
    d =
      m === "swivel-base"
        ? "M-40,0 L-4,-12 L-4,-40 L4,-40 L4,-12 L40,0 L36,2 L0,-8 L-36,2Z"
        : m === "lamp-kit"
          ? "M-5,0 L-5,-16 L-14,-16 L-2,-56 L2,-56 L14,-16 L5,-16 L5,0Z"
          : m === "wall-standard"
            ? "M-4,0 L-4,-80 L4,-80 L4,0Z"
            : "M0,-24 L60,-24 L60,-20 L0,-4Z";
    box = m === "swivel-base" ? [-42, -42, 84, 46] : m === "lamp-kit" ? [-16, -58, 32, 60] : m === "wall-standard" ? [-30, -82, 60, 84] : [-2, -40, 64, 44];
  }
  const pad = Math.max(box[2], box[3]) * 0.1;
  const sw = Math.max(box[2], box[3]) * 0.05;
  return (
    <svg className="iso" viewBox={`${box[0] - pad} ${box[1] - pad} ${box[2] + 2 * pad} ${box[3] + 2 * pad}`} style={{ height: 46 }} aria-hidden>
      <path d={d} fill={stroke ? "none" : color} stroke={stroke ? color : "rgba(0,0,0,.25)"} strokeWidth={stroke ? sw : sw / 4} strokeLinejoin="round" strokeLinecap="round" />
      {cap && <ellipse cx={0} cy={cap.y} rx={cap.rx} ry={cap.ry} fill={color} stroke="rgba(0,0,0,.35)" strokeWidth={sw / 4} style={{ filter: "brightness(1.12)" }} />}
    </svg>
  );
}

/** "Pine (common board)" -> "Pine", "Southern yellow pine" stays. */
function shortName(n: string): string {
  return n.replace(/\s*\(.*\)\s*$/, "").replace(/^Black walnut$/, "Walnut").replace(/^Hard maple$/, "Maple").replace(/^White ash$/, "Ash").replace(/^Yellow birch$/, "Birch").replace(/^Western red cedar$/, "Cedar");
}

// ---------------------------------------------------------------------------
// Parts outliner

function PartsTab() {
  const parts = useStore((s) => s.project.parts);
  const assemblies = useStore((s) => s.project.assemblies);
  const selection = useStore((s) => s.selection);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const loose = parts.filter((p) => !p.group || !assemblies?.some((a) => a.id === p.group));
  const joints = useStore((s) => s.project.joints);
  const hidden = parts.filter((p) => p.hidden).length;
  if (!parts.length) return <p className="muted small empty-note">No parts yet. Add a board from the Add tab.</p>;
  const box = unionBoxes(parts.map(partWorldBox))!;
  const dim = (i: number) => formatLength(Math.round(box.max[i] - box.min[i]));
  return (
    <>
      <p className="muted small design-size">
        Overall {dim(0)} wide × {dim(1)} tall × {dim(2)} deep.
        {hidden > 0 && (
          <>
            {" "}
            {hidden} hidden.{" "}
            <button className="link" onClick={() => useStore.getState().showAll()}>
              Show all
            </button>
          </>
        )}
      </p>
      <ul className="tree">
        {(assemblies ?? []).map((a) => {
          const kids = parts.filter((p) => p.group === a.id);
          if (!kids.length) return null;
          const isOpen = !closed[a.id];
          const allSel = kids.every((k) => selection.includes(k.id));
          const allHidden = kids.every((k) => k.hidden);
          return (
            <li key={a.id}>
              <div className={`row${allSel ? " selected" : ""}${allHidden ? " is-hidden" : ""}`}>
                <button
                  className="caret-btn"
                  aria-label={isOpen ? "Collapse" : "Expand"}
                  onClick={() => setClosed({ ...closed, [a.id]: isOpen })}
                >
                  <span className={`caret${isOpen ? " open" : ""}`}>
                    <Icon name="chevron" size={14} />
                  </span>
                </button>
                <button className="row-main" onClick={(e) => useStore.getState().selectAssembly(a.id, e.shiftKey || e.metaKey || e.ctrlKey)}>
                  <Icon name="group" size={15} />
                  <span className="name asm-name">{a.name}</span>
                  <span className="meta">{kids.length}</span>
                </button>
                <span className="row-actions">
                  <button
                    title={allHidden ? "Show" : "Hide"}
                    onClick={() => useStore.getState().updateParts(kids.map((k) => k.id), { hidden: allHidden ? undefined : true })}
                  >
                    <Icon name={allHidden ? "hide" : "eye"} size={15} />
                  </button>
                </span>
              </div>
              {isOpen && (
                <ul className="tree children">
                  {kids.map((p) => (
                    <PartRow key={p.id} part={p} inGroup />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {loose.map((p) => (
          <PartRow key={p.id} part={p} />
        ))}
      </ul>
      <JointList joints={joints} />
      <p className="muted small tree-hint">
        Select several parts and press <kbd>⌘G</kbd> to make an assembly. Double-click an assembly in the view to edit inside it.
      </p>
    </>
  );
}

function PartRow({ part: p, inGroup }: { part: Part; inGroup?: boolean }) {
  const selected = useStore((s) => s.selection.includes(p.id));
  return (
    <li>
      <div className={`row${selected ? " selected" : ""}${p.hidden ? " is-hidden" : ""}`}>
        <button
          className="row-main"
          onClick={(e) => {
            const st = useStore.getState();
            const additive = e.shiftKey || e.metaKey || e.ctrlKey;
            // From the outliner a part inside an assembly is picked on its own.
            if (inGroup && p.group) {
              st.selectMany([p.id], additive);
              st.setViewOption({ openGroup: p.group });
            } else st.select(p.id, additive);
          }}
        >
          <span className="swatch" style={{ background: getSpecies(p.speciesId).color }} />
          <span className="name">{p.name}</span>
          {(p.features?.length ?? 0) > 0 && (
            <span className="cut-count" title={`${p.features!.length} cut${p.features!.length > 1 ? "s" : ""}`}>
              <Icon name="cut" size={12} />
              {p.features!.length}
            </span>
          )}
          {p.exprs && <span className="fx" title="Sized by a formula">ƒ</span>}
          <span className="meta">{formatLength(p.length)}</span>
        </button>
        <span className="row-actions">
          <button
            title={p.hidden ? "Show" : "Hide"}
            aria-label={p.hidden ? `Show ${p.name}` : `Hide ${p.name}`}
            onClick={() => useStore.getState().updatePart(p.id, { hidden: p.hidden ? undefined : true })}
          >
            <Icon name={p.hidden ? "hide" : "eye"} size={15} />
          </button>
        </span>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Named sizes (parameters)

function ParamsTab() {
  const params = useStore((s) => s.project.params);
  const parts = useStore((s) => s.project.parts);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const errors = useMemo(() => solveParams(params ?? []).errors, [params]);
  const usedBy = (n: string) => {
    const re = new RegExp(`\\b${n}\\b`, "i");
    return parts.filter((p) => Object.values(p.exprs ?? {}).some((e) => e && re.test(e))).length;
  };
  const add = () => {
    const st = useStore.getState();
    const e = st.addParam(name || nextName(params?.map((p) => p.name) ?? []), inches(12));
    setErr(e);
    if (!e) setName("");
  };
  return (
    <>
      <p className="muted small">
        Name a size once and use it anywhere you type a length: <code>Height - 2*t</code>. Change it here and every part that uses it
        follows.
      </p>
      <div className="param-list">
        {(params ?? []).map((p) => (
          <div className="param-row" key={p.id}>
            <NameInput value={p.name} onCommit={(v) => useStore.getState().updateParam(p.id, { name: v })} />
            <LengthInput
              aria-label={`${p.name} value`}
              value={p.value}
              expr={p.expr}
              onChange={(v) => useStore.getState().updateParam(p.id, { value: v })}
              onExpr={(e) => useStore.getState().updateParam(p.id, { expr: e })}
            />
            <button className="icon-btn small" title={`Remove ${p.name}`} onClick={() => useStore.getState().removeParam(p.id)}>
              <Icon name="close" size={14} />
            </button>
            {errors.get(p.id) && <span className="ferr">{errors.get(p.id)}</span>}
            {usedBy(p.name) > 0 && (
              <span className="uses">
                Used by {usedBy(p.name)} part{usedBy(p.name) > 1 ? "s" : ""}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="param-add">
        <input
          placeholder="New size name, like Height"
          value={name}
          aria-label="New size name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") add();
            e.stopPropagation();
          }}
        />
        <button className="primary" onClick={add}>
          Add
        </button>
      </div>
      {err && <p className="ferr small">{err}</p>}
    </>
  );
}

function nextName(taken: string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  for (const n of ["Height", "Width", "Depth", "t", "Gap", "Overhang"]) if (!lower.has(n.toLowerCase())) return n;
  let i = 1;
  while (lower.has(`size${i}`)) i++;
  return `Size${i}`;
}

function NameInput({ value, onCommit }: { value: string; onCommit: (v: string) => string | null }) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState<string | null>(null);
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(value);
  }
  const apply = () => {
    if (text === value) return setBad(null);
    const e = onCommit(text);
    setBad(e);
    if (e) setText(value);
  };
  return (
    <input
      className={`pname${bad ? " bad" : ""}`}
      value={text}
      title={bad ?? "Rename. Formulas that use it are updated."}
      aria-label="Size name"
      onChange={(e) => setText(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        e.stopPropagation();
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Library

function LibraryTab() {
  const library = useStore((s) => s.library);
  const hasSel = useStore((s) => s.selection.length > 0);
  const set = useStore((s) => s.setViewOption);
  return (
    <>
      <p className="muted small">Save parts you build often (a drawer, a leg, a face frame) and drop them into any design.</p>
      <button className="wide-btn" disabled={!hasSel} onClick={() => set({ dialog: { kind: "save-library" } })}>
        <Icon name="add" size={16} /> Save the selection
      </button>
      {library.length === 0 ? (
        <p className="muted small empty-note">Nothing saved yet.</p>
      ) : (
        <ul className="lib-list">
          {library.map((item) => (
            <li key={item.id}>
              <button className="lib-main" onClick={() => useStore.getState().insertFromLibrary(item.id)} title="Add to the design">
                <span className="lib-icon">
                  <Icon name={item.parts.length > 1 ? "group" : "board"} />
                </span>
                <span className="lib-text">
                  <b>{item.name}</b>
                  <span className="small muted">
                    {item.parts.length} part{item.parts.length > 1 ? "s" : ""}
                    {item.params?.length ? `, ${item.params.length} size${item.params.length > 1 ? "s" : ""}` : ""}
                  </span>
                </span>
              </button>
              <button className="icon-btn small" title={`Remove ${item.name} from the library`} onClick={() => useStore.getState().removeFromLibrary(item.id)}>
                <Icon name="trash" size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
