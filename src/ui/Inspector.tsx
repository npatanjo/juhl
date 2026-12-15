import { Fragment, useMemo } from "react";
import { getStock } from "../core/catalog";
import { FINISHES, findFinish } from "../core/finishes";
import { qFromAngles, qToAngles, type Angles } from "../core/frame";
import { SCREWS, getScrew } from "../core/hardware";
import {
  cutsParts,
  defaultTenon,
  jointCuts,
  jointGeometry,
  jointIssues,
  isMetal,
  recommendCount,
  recommendScrew,
  tenonGeometry,
} from "../core/joints";
import { isMade, partFrame, partIssues, partWorldBox, sizeLimits, type BoardPart, type Joint, type Part } from "../core/model";
import { getSpecies, SPECIES } from "../core/species";
import { formatLength, inches } from "../core/units";
import type { Axis } from "../core/geometry";
import { AXIS_COLORS } from "../scene/Handles";
import { useStore } from "../store";
import { AngleField, FeatureList } from "./FeatureEditor";
import { Icon } from "./icons";
import { joinChoices } from "./joinOptions";
import { LengthInput } from "./LengthInput";
import { MadePartEditor } from "./MadeEditor";
import { SpeciesPicker } from "./SpeciesPicker";
import { maxWidthAtThickness, restock, stockForThickness, thicknessChoices } from "../core/shapes";

export const JOINT_LABEL: Record<Joint["type"], string> = {
  screw: "Screws through the face",
  "pocket-screw": "Pocket screws",
  glue: "Glue only",
  dowel: "Dowels and glue",
  housing: "Housed (dado, rabbet, notch or mortise)",
  "half-lap": "Half-lap",
  "mortise-tenon": "Mortise and tenon",
  miter: "Miter",
  hinge: "Hinges",
  weld: "Welded",
};

/** A small (i) that explains a section on hover. */
export function InfoTip({ text }: { text: string }) {
  return (
    <span className="info-tip" title={text} aria-label={text} role="img">
      <Icon name="help" size={14} />
    </span>
  );
}

export function Inspector() {
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const selection = useStore((s) => s.selection);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const selected = parts.filter((p) => selection.includes(p.id));
  const joint = joints.find((j) => j.id === selectedJoint);

  if (!joint && !selected.length) return null;
  return (
    <aside className="float right-panel" key={joint ? joint.id : selected.length === 1 ? selected[0].id : "multi"}>
      {joint && <JointEditor joint={joint} parts={parts} />}
      {!joint && selected.length === 1 && (isMade(selected[0]) ? <MadePartEditor part={selected[0]} /> : <PartEditor part={selected[0]} />)}
      {!joint && selected.length > 1 && <MultiEditor parts={selected} />}
    </aside>
  );
}

function jointText(j: Joint): string {
  if (j.type === "glue") return "glue";
  if (j.type === "weld") return "welded";
  if (cutsParts(j.type))
    return `${{ housing: "housed", "half-lap": "half-lap", miter: "miter", "mortise-tenon": "mortise and tenon" }[j.type as string] ?? j.type}${j.glue ? ", glued" : ""}${j.count ? `, ${j.count} screws` : ""}`;
  return `${j.count} × ${getScrew(j.screwId).name}`;
}

export function JointList({ joints }: { joints: Joint[] }) {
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

function PartEditor({ part }: { part: BoardPart }) {
  const updatePart = useStore((s) => s.updatePart);
  const setPartExpr = useStore((s) => s.setPartExpr);
  const allJoints = useStore((s) => s.project.joints);
  const parts = useStore((s) => s.project.parts);
  const joints = allJoints.filter((j) => j.a === part.id || j.b === part.id);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const cuts = jointCuts(part, allJoints, byId);
  const stock = getStock(part.stockId);
  const limits = sizeLimits(stock);
  const issues = partIssues(part);
  const thicknesses = thicknessChoices(part);
  const maxWidth = maxWidthAtThickness(part);

  return (
    <>
      <input
        className="title-input"
        value={part.name}
        aria-label="Part name"
        onChange={(e) => updatePart(part.id, { name: e.target.value })}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <p className="muted small sub-title">
        {formatLength(stock.thickness)} × {formatLength(part.width)} × {formatLength(part.length)} {getSpecies(part.speciesId).name.toLowerCase()}
      </p>
      <SpeciesPicker group={stock.speciesGroup} all value={part.speciesId} onChange={(wood) => updatePart(part.id, restock(part, wood))} />
      <FinishSelect value={part.finishId} onChange={(finishId) => updatePart(part.id, { finishId })} />

      <h3>Size</h3>
      <div className="field-row">
        <label className="field">
          Length
          <LengthInput
            value={part.length}
            min={inches(1 / 4)}
            max={limits.length}
            expr={part.exprs?.length}
            onExpr={(e) => setPartExpr(part.id, "length", e)}
            onChange={(length) => updatePart(part.id, { length })}
            aria-label="Length"
          />
        </label>
        <label className="field">
          Width
          <LengthInput
            value={part.width}
            min={inches(1 / 4)}
            max={maxWidth}
            expr={part.exprs?.width}
            onExpr={(e) => setPartExpr(part.id, "width", e)}
            onChange={(width) => updatePart(part.id, { width })}
            aria-label="Width"
          />
        </label>
      </div>
      <label className="field inline-field">
        Thickness
        <select
          value={stock.thickness}
          onChange={(e) => {
            const s2 = stockForThickness(part, Number(e.target.value));
            if (s2) updatePart(part.id, { stockId: s2.id, width: Math.min(part.width, s2.width) });
          }}
        >
          {thicknesses.map((t) => (
            <option key={t} value={t}>
              {formatLength(t)}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">
        Cut from {stock.kind === "sheet" ? `a ${stock.name} sheet` : `${/^[aeiou8]/i.test(stock.name) ? "an" : "a"} ${stock.name}`}. You can choose different lumber in the plan.
      </p>

      <FeatureList part={part} jointCuts={cuts} />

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
      <p className="muted small hint-block">
        Type a formula like <code>Height - 2*t</code> in any size to follow a named size. Shift+click another part to join them.
      </p>
    </>
  );
}

const FIELD = ["x", "y", "z"] as const;

export function PositionFields({ part }: { part: Part }) {
  const moveSelectionBy = useStore((s) => s.moveSelectionBy);
  const setPartExpr = useStore((s) => s.setPartExpr);
  const updatePart = useStore((s) => s.updatePart);
  const box = partWorldBox(part);
  const size = [0, 1, 2].map((i) => box.max[i] - box.min[i]);
  return (
    <>
      <h3>
        Position
        <InfoTip text="Distance from the origin to the part's left, bottom, back corner" />
      </h3>
      <div className="field-row three">
        {(["X", "Y", "Z"] as const).map((label, i) => (
          <label className="field" key={label} title={["Right", "Up", "Toward you"][i]}>
            <span>
              <span className="axis-dot" style={{ background: AXIS_COLORS[i] }} />
              {label}
            </span>
            <LengthInput
              value={Math.round(box.min[i])}
              expr={part.frame ? undefined : part.exprs?.[FIELD[i]]}
              onExpr={part.frame ? undefined : (e) => setPartExpr(part.id, FIELD[i], e)}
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

export function AngleFields({ part }: { part: Part }) {
  const setPartFrame = useStore((s) => s.setPartFrame);
  const a = qToAngles(partFrame(part));
  const set = (patch: Partial<Angles>) => setPartFrame(part.id, qFromAngles({ ...a, ...patch }));
  return (
    <>
      <h3>
        Angle
        <InfoTip text="Turn spins around the vertical, tilt tips forward or back, lean tips sideways. Or press Q and drag the rings." />
      </h3>
      <div className="field-row three">
        <AngleField label="Turn" value={a.turn} min={-180} max={180} onChange={(turn) => set({ turn })} />
        <AngleField label="Tilt" value={a.tilt} min={-90} max={90} onChange={(tilt) => set({ tilt })} />
        <AngleField label="Lean" value={a.lean} min={-180} max={180} onChange={(lean) => set({ lean })} />
      </div>
      {part.frame && (
        <p className="muted small">
          <button className="link" onClick={() => setPartFrame(part.id, [0, 0, 0, 1])}>
            Square it up
          </button>
        </p>
      )}
    </>
  );
}

function RotateBy() {
  const angleStep = useStore((s) => s.angleStep);
  const setOpt = useStore((s) => s.setViewOption);
  const s = useStore.getState();
  const step = angleStep || 15;
  const rows: [string, Axis, string][] = [
    ["Turn", 1, "around the vertical"],
    ["Tilt", 0, "forward or back"],
    ["Lean", 2, "to the side"],
  ];
  return (
    <>
      <div className="rotate-grid">
        {rows.map(([label, axis, how]) => (
          <Fragment key={label}>
            <span className="rlabel" title={`${label} ${how}`}>
              {label}
            </span>
            <button onClick={() => s.rotateSelectionBy(axis, step)}>−{step}°</button>
            <button onClick={() => s.rotateSelectionBy(axis, -step)}>+{step}°</button>
          </Fragment>
        ))}
      </div>
      <label className="field inline-field">
        Step
        <select value={angleStep} onChange={(e) => setOpt({ angleStep: Number(e.target.value) })} aria-label="Rotation step">
          {[1, 5, 7.5, 10, 15, 22.5, 30, 45, 90].map((d) => (
            <option key={d} value={d}>
              {d}°
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function FinishSelect({ value, onChange, mixed }: { value: string | undefined; onChange: (v: string | undefined) => void; mixed?: boolean }) {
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

const CONTACT_JOINTS: Joint["type"][] = ["screw", "pocket-screw", "glue", "dowel", "hinge"];

function MultiEditor({ parts }: { parts: Part[] }) {
  const updateParts = useStore((s) => s.updateParts);
  const addJoint = useStore((s) => s.addJoint);
  const assemblies = useStore((s) => s.project.assemblies);
  const allParts = useStore((s) => s.project.parts);
  const openGroup = useStore((s) => s.openGroup);
  const groups = new Set(parts.map((p) => getStock(p.stockId).speciesGroup));
  const commonSpecies = SPECIES.filter((s) => [...groups].every((g) => s.groups.includes(g)));
  const sameSpecies = parts.every((p) => p.speciesId === parts[0].speciesId) ? parts[0].speciesId : "";
  const sameFinish = parts.every((p) => p.finishId === parts[0].finishId);
  const join = parts.length === 2 ? joinChoices(parts[0], parts[1]) : null;
  const asm =
    !openGroup && parts[0].group && parts.every((p) => p.group === parts[0].group)
      ? assemblies?.find((a) => a.id === parts[0].group && allParts.filter((p) => p.group === a.id && !p.hidden).length === parts.length)
      : undefined;
  return (
    <>
      {asm ? (
        <>
          <input
            className="title-input"
            value={asm.name}
            aria-label="Assembly name"
            onChange={(e) => useStore.getState().renameAssembly(asm.id, e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <p className="muted small sub-title">Assembly of {parts.length} parts. Double-click it in the view to edit inside.</p>
        </>
      ) : (
        <h2>{parts.length} parts</h2>
      )}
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
      {join && (
        <>
          <h3>Join</h3>
          {join.kind === "overlap" && (
            <p className="muted small">
              These parts overlap. A housed joint cuts a dado, rabbet, notch or mortise in the bigger part; a half-lap cuts both halfway.
            </p>
          )}
          {join.kind === "touch" && <p className="muted small">Screws go through the thinner part. Swap direction on the joint to screw from the other side.</p>}
          {join.note && <p className="note small">{join.note}</p>}
          {join.kind === "apart" ? (
            <p className="note small">These parts don't touch. Move them face to face to screw, glue or dowel them, or overlap them to cut a joint.</p>
          ) : (
            <div className="btn-row">
              {join.options.map((o) => (
                <button key={o.type} className={o.primary ? "primary" : ""} title={o.title} onClick={() => addJoint(o.type)}>
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <h3>Rotate</h3>
      <RotateBy />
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
  const tenonHere = !!a && !!b && !!tenonGeometry(a, b, { ...joint, type: "mortise-tenon" });
  // The tenon may go on the other part (the one whose end touches).
  const tenonSwapped = !tenonHere && !!a && !!b && !!tenonGeometry(b, a, { ...joint, a: joint.b, b: joint.a, type: "mortise-tenon" });
  const tenonPossible = tenonHere || tenonSwapped;
  const fastenerKind =
    joint.type === "screw" ? "wood" : joint.type === "pocket-screw" ? "pocket" : joint.type === "dowel" ? "dowel" : joint.type === "hinge" ? "hinge" : null;
  const metal = !!a && !!b && isMetal(a) && isMetal(b);
  const fasteners = SCREWS.filter((s) => s.kind === fastenerKind);
  const types: Joint["type"][] =
    joint.type === "mortise-tenon"
      ? ["mortise-tenon", ...CONTACT_JOINTS]
      : cutting
        ? ["housing", "half-lap", "miter"]
        : [...(metal || joint.type === "weld" ? ["weld" as const] : []), ...CONTACT_JOINTS, ...(tenonPossible ? ["mortise-tenon" as const] : [])];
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
            if (type === "mortise-tenon" && a && b) {
              const [x, y] = tenonSwapped ? [b, a] : [a, b];
              return updateJoint(joint.id, { type, a: x.id, b: y.id, modifiesParts: true, count: 0, screwId: "", glue: true, tenon: joint.tenon ?? defaultTenon(x, y) ?? undefined });
            }
            if (cutsParts(type)) return updateJoint(joint.id, { type, modifiesParts: true });
            const none = type === "glue" || type === "weld";
            const screwId = g && !none ? recommendScrew(g, type).id : "";
            const count = g && !none ? recommendCount(g, type) : 0;
            const glue = type === "glue" || type === "dowel" ? true : type === "hinge" || type === "weld" ? false : joint.glue;
            updateJoint(joint.id, { type, screwId, count, modifiesParts: false, glue });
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
            {joint.type === "dowel" ? "Dowel" : joint.type === "hinge" ? "Hinge" : "Screw"}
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
      {joint.type !== "glue" && joint.type !== "hinge" && joint.type !== "weld" && (
        <label className="check">
          <input type="checkbox" checked={!!joint.glue} onChange={(e) => updateJoint(joint.id, { glue: e.target.checked })} />
          Glue it too
        </label>
      )}
      {joint.type === "hinge" && (
        <p className="muted small">
          {`"${a?.name}" swings on the hinges; the cups are bored in it and the plates screw to "${b?.name}". Swap direction if it's the other way round.`}
        </p>
      )}
      {g && fastenerKind && fastenerKind !== "hinge" && (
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
