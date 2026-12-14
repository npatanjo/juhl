import { useMemo } from "react";
import { STOCK, getStock } from "../core/catalog";
import { FINISHES, findFinish } from "../core/finishes";
import { qFromAngles, qToAngles, type Angles } from "../core/frame";
import { SCREWS, getScrew } from "../core/hardware";
import {
  cutsParts,
  defaultTenon,
  jointCuts,
  jointGeometry,
  jointIssues,
  miterCut,
  overlapBox,
  recommendCount,
  recommendScrew,
  tenonGeometry,
} from "../core/joints";
import { partFrame, partIssues, partWorldBox, sizeLimits, type Joint, type Part } from "../core/model";
import { getSpecies, speciesFor, SPECIES } from "../core/species";
import { formatLength, inches } from "../core/units";
import { useStore } from "../store";
import { AngleField, FeatureList } from "./FeatureEditor";
import { LengthInput } from "./LengthInput";
import { SpeciesPicker } from "./SpeciesPicker";

export const JOINT_LABEL: Record<Joint["type"], string> = {
  screw: "Screws through the face",
  "pocket-screw": "Pocket screws",
  glue: "Glue only",
  dowel: "Dowels and glue",
  housing: "Housed (dado, rabbet, notch or mortise)",
  "half-lap": "Half-lap",
  "mortise-tenon": "Mortise and tenon",
  miter: "Miter",
};

export function Inspector() {
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const selection = useStore((s) => s.selection);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const selected = parts.filter((p) => selection.includes(p.id));
  const joint = joints.find((j) => j.id === selectedJoint);

  return (
    <aside className="panel right">
      {joint && <JointEditor joint={joint} parts={parts} />}
      {!joint && selected.length === 1 && <PartEditor part={selected[0]} />}
      {!joint && selected.length > 1 && <MultiEditor parts={selected} />}
      {!joint && selected.length === 0 && <Overview />}
    </aside>
  );
}

function Overview() {
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const box = parts.length ? unionWorld(parts) : null;
  const hidden = parts.filter((p) => p.hidden).length;
  return (
    <>
      <h2>Design</h2>
      <p className="muted">
        {parts.length} part{parts.length === 1 ? "" : "s"}, {joints.length} joint{joints.length === 1 ? "" : "s"}.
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
      {box && (
        <p className="muted small">
          Overall {formatLength(Math.round(box[0]))} wide × {formatLength(Math.round(box[1]))} tall ×{" "}
          {formatLength(Math.round(box[2]))} deep.
        </p>
      )}
      <p className="muted small">
        Click a part to edit it. Click it again on a face to put cuts there. Shift+click or Shift+drag to select several,
        then join them.
      </p>
      <JointList joints={joints} />
    </>
  );
}

function unionWorld(parts: Part[]): [number, number, number] {
  const bs = parts.map(partWorldBox);
  const size = [0, 1, 2].map((i) => Math.max(...bs.map((b) => b.max[i])) - Math.min(...bs.map((b) => b.min[i])));
  return size as [number, number, number];
}

function jointText(j: Joint): string {
  if (j.type === "glue") return "glue";
  if (cutsParts(j.type))
    return `${{ housing: "housed", "half-lap": "half-lap", miter: "miter", "mortise-tenon": "mortise and tenon" }[j.type as string] ?? j.type}${j.glue ? ", glued" : ""}${j.count ? `, ${j.count} screws` : ""}`;
  return `${j.count} × ${getScrew(j.screwId).name}`;
}

function JointList({ joints }: { joints: Joint[] }) {
  const parts = useStore((s) => s.project.parts);
  const selectJoint = useStore((s) => s.selectJoint);
  const byId = new Map(parts.map((p) => [p.id, p]));
  if (!joints.length) return null;
  return (
    <>
      <h3>Joints</h3>
      <ul className="joint-list">
        {joints.map((j) => {
          const issues = jointIssues(j, byId);
          return (
            <li key={j.id}>
              <button onClick={() => selectJoint(j.id)} className={issues.length ? "warn" : ""}>
                {byId.get(j.a)?.name} → {byId.get(j.b)?.name}
                <span className="muted small"> {jointText(j)}</span>
                {issues.length > 0 && <span className="badge warn">!</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function PartEditor({ part }: { part: Part }) {
  const updatePart = useStore((s) => s.updatePart);
  const allJoints = useStore((s) => s.project.joints);
  const parts = useStore((s) => s.project.parts);
  const joints = allJoints.filter((j) => j.a === part.id || j.b === part.id);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const cuts = jointCuts(part, allJoints, byId);
  const stock = getStock(part.stockId);
  const limits = sizeLimits(stock);
  const issues = partIssues(part);
  const sameKind = STOCK.filter((s) => s.kind === stock.kind);

  const changeStock = (id: string) => {
    const s = getStock(id);
    const sp = getSpecies(part.speciesId).groups.includes(s.speciesGroup) ? part.speciesId : speciesFor(s.speciesGroup)[0].id;
    const nextWidth = s.kind === "board" && part.width === stock.width ? s.width : Math.min(part.width, s.width);
    updatePart(part.id, {
      stockId: id,
      speciesId: sp,
      width: nextWidth,
      name: part.name === stock.name ? s.name : part.name,
    });
  };

  return (
    <>
      <h2>Part</h2>
      <label className="field">
        Name
        <input value={part.name} onChange={(e) => updatePart(part.id, { name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
      </label>
      <label className="field">
        Stock
        <select value={part.stockId} onChange={(e) => changeStock(e.target.value)}>
          {sameKind.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({formatLength(s.thickness)} x {formatLength(s.width)})
            </option>
          ))}
        </select>
      </label>
      <SpeciesPicker
        group={stock.speciesGroup}
        value={part.speciesId}
        onChange={(speciesId) => updatePart(part.id, { speciesId })}
      />
      <FinishSelect value={part.finishId} onChange={(finishId) => updatePart(part.id, { finishId })} />

      <h3>Size</h3>
      <div className="field-row">
        <label className="field">
          Length
          <LengthInput value={part.length} min={inches(1 / 4)} max={limits.length} onChange={(length) => updatePart(part.id, { length })} aria-label="Length" />
        </label>
        <label className="field">
          Width
          <LengthInput value={part.width} min={inches(1 / 4)} max={limits.width} onChange={(width) => updatePart(part.id, { width })} aria-label="Width" />
        </label>
      </div>
      <p className="muted small">
        Thickness {formatLength(stock.thickness)} (set by the stock).{" "}
        {stock.kind === "board" && part.width < stock.width && `Ripped from ${formatLength(stock.width)}.`}
        {stock.kind === "board" && part.width < stock.width && (
          <button className="link" onClick={() => updatePart(part.id, { width: stock.width })}>
            Full width
          </button>
        )}
      </p>

      <FeatureList part={part} jointCuts={cuts} />

      <PositionFields part={part} />
      <AngleFields part={part} />

      <Actions />
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      {joints.length > 0 && <JointList joints={joints} />}
      <p className="muted small hint-block">Shift+click another part that touches or overlaps this one to join them.</p>
    </>
  );
}

function PositionFields({ part }: { part: Part }) {
  const moveSelectionBy = useStore((s) => s.moveSelectionBy);
  const updatePart = useStore((s) => s.updatePart);
  const box = partWorldBox(part);
  const size = [0, 1, 2].map((i) => box.max[i] - box.min[i]);
  return (
    <>
      <h3>Position</h3>
      <p className="muted small">Distance from the origin to the part's left, bottom, back corner.</p>
      <div className="field-row three">
        {(["X (right)", "Y (up)", "Z (toward you)"] as const).map((label, i) => (
          <label className="field" key={label}>
            {label}
            <LengthInput
              value={Math.round(box.min[i])}
              onChange={(v) => {
                if (!part.frame) {
                  const pos = [...part.pos] as Part["pos"];
                  pos[i] = v;
                  updatePart(part.id, { pos });
                } else {
                  const d: [number, number, number] = [0, 0, 0];
                  d[i] = v - box.min[i];
                  moveSelectionBy(d);
                }
              }}
              aria-label={label}
            />
          </label>
        ))}
      </div>
      <p className="muted small">
        Takes up {formatLength(Math.round(size[0]))} wide × {formatLength(Math.round(size[1]))} tall ×{" "}
        {formatLength(Math.round(size[2]))} deep.
      </p>
    </>
  );
}

function AngleFields({ part }: { part: Part }) {
  const setPartFrame = useStore((s) => s.setPartFrame);
  const a = qToAngles(partFrame(part));
  const set = (patch: Partial<Angles>) => setPartFrame(part.id, qFromAngles({ ...a, ...patch }));
  return (
    <>
      <h3>Angle</h3>
      <div className="field-row three">
        <AngleField label="Turn" value={a.turn} min={-180} max={180} onChange={(turn) => set({ turn })} />
        <AngleField label="Tilt" value={a.tilt} min={-90} max={90} onChange={(tilt) => set({ tilt })} />
        <AngleField label="Lean" value={a.lean} min={-180} max={180} onChange={(lean) => set({ lean })} />
      </div>
      <p className="muted small">
        Turn spins around the vertical, tilt tips forward or back, lean tips sideways. Or press Q (or the Rotate button)
        and drag the rings.
        {part.frame && (
          <>
            {" "}
            <button className="link" onClick={() => setPartFrame(part.id, [0, 0, 0, 1])}>
              Square it up
            </button>
          </>
        )}
      </p>
    </>
  );
}

function RotateBy() {
  const angleStep = useStore((s) => s.angleStep);
  const setOpt = useStore((s) => s.setViewOption);
  const s = useStore.getState();
  const step = angleStep || 15;
  return (
    <div className="rotate-by">
      <span className="muted small">Rotate by</span>
      <select value={angleStep} onChange={(e) => setOpt({ angleStep: Number(e.target.value) })} aria-label="Rotation step">
        {[1, 5, 7.5, 10, 15, 22.5, 30, 45].map((d) => (
          <option key={d} value={d}>
            {d}°
          </option>
        ))}
      </select>
      <button onClick={() => s.rotateSelectionBy(1, step)} title="Turn left around the vertical">⟲ Turn</button>
      <button onClick={() => s.rotateSelectionBy(1, -step)} title="Turn right around the vertical">⟳</button>
      <button onClick={() => s.rotateSelectionBy(0, step)} title="Tilt back">Tilt</button>
      <button onClick={() => s.rotateSelectionBy(0, -step)} title="Tilt forward">↺</button>
      <button onClick={() => s.rotateSelectionBy(2, step)} title="Lean left">Lean</button>
      <button onClick={() => s.rotateSelectionBy(2, -step)} title="Lean right">↻</button>
    </div>
  );
}

function Actions({ multi = false }: { multi?: boolean }) {
  const s = useStore.getState();
  return (
    <>
      <h3>Arrange</h3>
      <div className="btn-row">
        <button onClick={() => s.rotateSelection(1)} title="Rotate 90° around the vertical axis (R)">Turn 90°</button>
        <button onClick={() => s.rotateSelection(0)} title="Tip 90° forward (Shift+R)">Tip 90°</button>
        <button onClick={() => s.rotateSelection(2)} title="Stand up / lay down sideways (T)">Stand up</button>
      </div>
      <RotateBy />
      <div className="btn-row">
        <button onClick={() => s.duplicateSelection()} title="Duplicate (Ctrl/⌘+D)">Duplicate</button>
        <button onClick={() => s.mirrorSelection(0)} title={multi ? "Flip the selection left to right" : "Flip this part's cuts left to right"}>Mirror ↔</button>
        <button onClick={() => s.mirrorSelection(2)} title={multi ? "Flip the selection front to back" : "Flip this part's cuts front to back"}>Mirror ⤢</button>
        <button onClick={() => s.dropSelectionToFloor()} title="Set it down on the floor">To floor</button>
      </div>
      <div className="btn-row">
        <button onClick={() => s.isolateSelection()} title="Show only the selection (I)">Isolate</button>
        <button onClick={() => s.hideSelection()} title="Hide (H)">Hide</button>
        <button className="danger" onClick={() => s.deleteSelection()} title="Delete (Del)">Delete</button>
      </div>
    </>
  );
}

function FinishSelect({ value, onChange, mixed }: { value: string | undefined; onChange: (v: string | undefined) => void; mixed?: boolean }) {
  return (
    <label className="field">
      Finish
      <select value={mixed ? "__mixed" : (value ?? "")} onChange={(e) => onChange(e.target.value || undefined)}>
        {mixed && <option value="__mixed">Mixed</option>}
        <option value="">None (bare wood)</option>
        {FINISHES.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const CONTACT_JOINTS: Joint["type"][] = ["screw", "pocket-screw", "glue", "dowel"];

function MultiEditor({ parts }: { parts: Part[] }) {
  const updateParts = useStore((s) => s.updateParts);
  const addJoint = useStore((s) => s.addJoint);
  const groups = new Set(parts.map((p) => getStock(p.stockId).speciesGroup));
  const commonSpecies = SPECIES.filter((s) => [...groups].every((g) => s.groups.includes(g)));
  const sameSpecies = parts.every((p) => p.speciesId === parts[0].speciesId) ? parts[0].speciesId : "";
  const sameFinish = parts.every((p) => p.finishId === parts[0].finishId);
  const pair = parts.length === 2 ? jointGeometry(parts[0], parts[1]) : null;
  const overlap = parts.length === 2 ? overlapBox(parts[0], parts[1]) : null;
  const miterOk = !!overlap && !!miterCut(parts[0], parts[1], overlap, "") && !!miterCut(parts[1], parts[0], overlap, "");
  const probe = (x: Part, y: Part) => !!tenonGeometry(x, y, { id: "", type: "mortise-tenon", a: x.id, b: y.id, screwId: "", count: 0, modifiesParts: true });
  const tenonOk = parts.length === 2 && !overlap && (probe(parts[0], parts[1]) || probe(parts[1], parts[0]));
  return (
    <>
      <h2>{parts.length} parts selected</h2>
      {commonSpecies.length > 0 && (
        <label className="field">
          Species
          <select value={sameSpecies} onChange={(e) => updateParts(parts.map((p) => p.id), { speciesId: e.target.value })}>
            {!sameSpecies && <option value="">Mixed</option>}
            {commonSpecies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <FinishSelect
        value={sameFinish ? parts[0].finishId : undefined}
        mixed={!sameFinish}
        onChange={(finishId) => updateParts(parts.map((p) => p.id), { finishId })}
      />
      {parts.length === 2 && (
        <>
          <h3>Join</h3>
          {overlap ? (
            <>
              <p className="muted small">
                These parts overlap. Cut a joint where they meet: a housing cuts a dado, rabbet, notch or mortise in the
                bigger part; a half-lap cuts both halfway.
              </p>
              <div className="btn-row">
                <button className="primary" onClick={() => addJoint("housing")}>
                  Housed joint
                </button>
                <button onClick={() => addJoint("half-lap")}>Half-lap</button>
                {miterOk && (
                  <button onClick={() => addJoint("miter")} title="Both parts cut at an angle so the corner shows no end grain">
                    Miter
                  </button>
                )}
              </div>
            </>
          ) : pair ? (
            <>
              {Math.min(pair.throughDepth, pair.biteDepth) > inches(3) && (
                <p className="note small">
                  These parts meet end to end or through a thick part ({formatLength(Math.min(pair.throughDepth, pair.biteDepth))}),
                  too far for a screw to reach. Use dowels or glue, or overlap them for a joint cut.
                </p>
              )}
              <p className="muted small">Screws go through the thinner part. Swap direction on the joint to screw from the other side.</p>
              <div className="btn-row">
                {tenonOk && (
                  <button onClick={() => addJoint("mortise-tenon")} title="A tenon on the end of one part fits a mortise in the other">
                    Mortise and tenon
                  </button>
                )}
                {CONTACT_JOINTS.map((t) => (
                  <button key={t} className={t === "screw" ? "primary" : ""} onClick={() => addJoint(t)}>
                    {t === "screw" ? "Screw together" : t === "pocket-screw" ? "Pocket screws" : t === "glue" ? "Glue" : "Dowels"}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="note small">
              These parts don't touch. Move them face to face to screw, glue or dowel them, or overlap them to cut a joint.
            </p>
          )}
        </>
      )}
      <Actions multi />
    </>
  );
}

function JointEditor({ joint, parts }: { joint: Joint; parts: Part[] }) {
  const updateJoint = useStore((s) => s.updateJoint);
  const deleteJoint = useStore((s) => s.deleteJoint);
  const selectJoint = useStore((s) => s.selectJoint);
  const byId = new Map(parts.map((p) => [p.id, p]));
  const a = byId.get(joint.a);
  const b = byId.get(joint.b);
  const issues = jointIssues(joint, byId);
  const g = a && b ? jointGeometry(a, b) : null;
  const cutting = cutsParts(joint.type);
  const tenonPossible = !!a && !!b && !!tenonGeometry(a, b, { ...joint, type: "mortise-tenon" });
  const fastenerKind = joint.type === "screw" ? "wood" : joint.type === "pocket-screw" ? "pocket" : joint.type === "dowel" ? "dowel" : null;
  const fasteners = SCREWS.filter((s) => s.kind === fastenerKind);
  const types: Joint["type"][] =
    joint.type === "mortise-tenon" ? ["mortise-tenon", ...CONTACT_JOINTS] : cutting ? ["housing", "half-lap", "miter"] : [...CONTACT_JOINTS, ...(tenonPossible ? ["mortise-tenon" as const] : [])];
  return (
    <>
      <h2>Joint</h2>
      <p>
        <b>{a?.name}</b> → <b>{b?.name}</b>
      </p>
      <label className="field">
        Type
        <select
          value={joint.type}
          onChange={(e) => {
            const type = e.target.value as Joint["type"];
            if (type === "mortise-tenon" && a && b)
              return updateJoint(joint.id, { type, modifiesParts: true, count: 0, screwId: "", glue: true, tenon: joint.tenon ?? defaultTenon(a, b) ?? undefined });
            if (cutsParts(type)) return updateJoint(joint.id, { type, modifiesParts: true });
            const screwId = g && type !== "glue" ? recommendScrew(g, type).id : "";
            const count = g && type !== "glue" ? recommendCount(g, type) : 0;
            updateJoint(joint.id, { type, screwId, count, modifiesParts: false, glue: type === "glue" || type === "dowel" ? true : joint.glue });
          }}
        >
          {types.map((t) => (
            <option key={t} value={t}>
              {JOINT_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      {fastenerKind && (
        <>
          <label className="field">
            {joint.type === "dowel" ? "Dowel" : "Screw"}
            <select value={joint.screwId} onChange={(e) => updateJoint(joint.id, { screwId: e.target.value })}>
              {fasteners.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            How many
            <input
              type="number"
              min={1}
              max={50}
              value={joint.count}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                const n = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 1)));
                updateJoint(joint.id, { count: n });
              }}
            />
          </label>
        </>
      )}
      {joint.type !== "glue" && (
        <label className="check">
          <input type="checkbox" checked={!!joint.glue} onChange={(e) => updateJoint(joint.id, { glue: e.target.checked })} />
          Glue it too
        </label>
      )}
      {g && fastenerKind && (
        <p className="muted small">
          Goes through {formatLength(g.throughDepth)} of {a?.name}, into {formatLength(g.biteDepth)} of {b?.name}.
          {joint.type === "screw" && ` Suggested: ${recommendScrew(g, "screw").name}.`}
        </p>
      )}
      {joint.type === "mortise-tenon" && joint.tenon && (
        <>
          <label className="field">
            Tenon length
            <LengthInput value={joint.tenon.length} min={inches(1 / 4)} onChange={(v) => updateJoint(joint.id, { tenon: { ...joint.tenon!, length: v } })} />
          </label>
          <label className="field">
            Tenon thickness
            <LengthInput value={joint.tenon.thickness} min={inches(1 / 8)} onChange={(v) => updateJoint(joint.id, { tenon: { ...joint.tenon!, thickness: v } })} />
          </label>
          <label className="field">
            Shoulders
            <LengthInput value={joint.tenon.shoulder} min={0} onChange={(v) => updateJoint(joint.id, { tenon: { ...joint.tenon!, shoulder: v } })} />
          </label>
        </>
      )}
      {cutting && (
        <p className="muted small">
          {joint.type === "housing"
            ? `"${b?.name}" is cut where "${a?.name}" overlaps it. Move the parts and the cut follows.`
            : joint.type === "miter"
              ? "Both ends are cut at an angle from the outside corner to the inside corner, so they meet with no end grain showing."
              : joint.type === "mortise-tenon"
                ? `"${a?.name}" gets a tenon on its end (added to its cut length) and "${b?.name}" gets a mortise to fit.`
                : "Each part is cut halfway where they cross, so they lock together flush."}
        </p>
      )}
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      <div className="btn-row">
        <button onClick={() => updateJoint(joint.id, { a: joint.b, b: joint.a })} title={cutting ? "Cut the other part instead" : "Screw from the other part"}>
          {cutting && joint.type === "housing" ? "Cut the other part" : joint.type === "mortise-tenon" ? "Tenon on the other part" : "Swap direction"}
        </button>
        {joint.type === "half-lap" && <button onClick={() => updateJoint(joint.id, { flip: !joint.flip })}>Flip which is on top</button>}
        <button className="danger" onClick={() => deleteJoint(joint.id)}>
          Delete joint
        </button>
      </div>
      <div className="btn-row">
        <button onClick={() => selectJoint(null)}>Done</button>
      </div>
    </>
  );
}

export const finishName = (id: string | undefined) => findFinish(id)?.name ?? "None";
