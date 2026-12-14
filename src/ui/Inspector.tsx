import { STOCK, getStock } from "../core/catalog";
import { SCREWS, getScrew } from "../core/hardware";
import { jointGeometry, jointIssues, recommendScrew } from "../core/joints";
import { partIssues, partSize, sizeLimits, type Joint, type Part } from "../core/model";
import { getSpecies, speciesFor, SPECIES } from "../core/species";
import { formatLength, inches } from "../core/units";
import { useStore } from "../store";
import { LengthInput } from "./LengthInput";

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
  return (
    <>
      <h2>Design</h2>
      <p className="muted">
        {parts.length} part{parts.length === 1 ? "" : "s"}, {joints.length} joint{joints.length === 1 ? "" : "s"}.
      </p>
      <p className="muted small">
        Click a part to edit it. Shift+click a second part that touches it to join them with screws.
      </p>
      <JointList joints={joints} />
    </>
  );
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
                <span className="muted small">
                  {" "}
                  {j.count} × {getScrew(j.screwId).name}
                </span>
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
  const joints = useStore((s) => s.project.joints).filter((j) => j.a === part.id || j.b === part.id);
  const stock = getStock(part.stockId);
  const limits = sizeLimits(stock);
  const size = partSize(part);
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
      <label className="field">
        Species
        <select value={part.speciesId} onChange={(e) => updatePart(part.id, { speciesId: e.target.value })}>
          {SPECIES.filter((s) => s.groups.includes(stock.speciesGroup)).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {getSpecies(part.speciesId).notes && <p className="note small">{getSpecies(part.speciesId).notes}</p>}

      <h3>Size</h3>
      <div className="field-row">
        <label className="field">
          Length
          <LengthInput
            value={part.length}
            min={inches(1 / 4)}
            max={limits.length}
            onChange={(length) => updatePart(part.id, { length })}
            aria-label="Length"
          />
        </label>
        <label className="field">
          Width
          <LengthInput
            value={part.width}
            min={inches(1 / 4)}
            max={limits.width}
            onChange={(width) => updatePart(part.id, { width })}
            aria-label="Width"
          />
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

      <h3>Position</h3>
      <p className="muted small">Distance from the origin to the part's left, bottom, back corner.</p>
      <div className="field-row three">
        {(["X (right)", "Y (up)", "Z (toward you)"] as const).map((label, i) => (
          <label className="field" key={label}>
            {label}
            <LengthInput
              value={part.pos[i]}
              onChange={(v) => {
                const pos = [...part.pos] as Part["pos"];
                pos[i] = v;
                updatePart(part.id, { pos });
              }}
              aria-label={label}
            />
          </label>
        ))}
      </div>
      <p className="muted small">
        Takes up {formatLength(size[0])} wide × {formatLength(size[1])} tall × {formatLength(size[2])} deep.
      </p>

      <Actions />
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      {joints.length > 0 && <JointList joints={joints} />}
      <p className="muted small hint-block">Shift+click another part that touches this one to join them.</p>
    </>
  );
}

function Actions({ multi = false }: { multi?: boolean }) {
  const s = useStore.getState();
  return (
    <>
      <h3>Arrange</h3>
      <div className="btn-row">
        <button onClick={() => s.rotateSelection(1)} title="Rotate 90° around the vertical axis (R)">Turn ⟲</button>
        <button onClick={() => s.rotateSelection(0)} title="Tip 90° forward (Shift+R)">Tip forward</button>
        <button onClick={() => s.rotateSelection(2)} title="Stand up / lay down sideways (T)">Stand up</button>
      </div>
      <div className="btn-row">
        <button onClick={() => s.duplicateSelection()} title="Duplicate (Ctrl/⌘+D)">Duplicate</button>
        {multi && (
          <>
            <button onClick={() => s.mirrorSelection(0)} title="Flip the selection left to right">Mirror ↔</button>
            <button onClick={() => s.mirrorSelection(2)} title="Flip the selection front to back">Mirror ⤢</button>
          </>
        )}
        <button className="danger" onClick={() => s.deleteSelection()} title="Delete (Del)">Delete</button>
      </div>
    </>
  );
}

function MultiEditor({ parts }: { parts: Part[] }) {
  const updateParts = useStore((s) => s.updateParts);
  const addJoint = useStore((s) => s.addJoint);
  const groups = new Set(parts.map((p) => getStock(p.stockId).speciesGroup));
  const commonSpecies = SPECIES.filter((s) => [...groups].every((g) => s.groups.includes(g)));
  const sameSpecies = parts.every((p) => p.speciesId === parts[0].speciesId) ? parts[0].speciesId : "";
  const pair = parts.length === 2 ? jointGeometry(parts[0], parts[1]) : null;
  return (
    <>
      <h2>{parts.length} parts selected</h2>
      {commonSpecies.length > 0 && (
        <label className="field">
          Species
          <select
            value={sameSpecies}
            onChange={(e) => updateParts(parts.map((p) => p.id), { speciesId: e.target.value })}
          >
            {!sameSpecies && <option value="">Mixed</option>}
            {commonSpecies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {parts.length === 2 && (
        <>
          <h3>Join</h3>
          {pair && Math.min(pair.throughDepth, pair.biteDepth) > inches(3) ? (
            <p className="note small">
              These parts meet end to end or through a thick part ({formatLength(Math.min(pair.throughDepth, pair.biteDepth))}),
              too far for a screw to reach. Overlap them, or add a cleat to screw both into.
            </p>
          ) : pair ? (
            <>
              <p className="muted small">
                Screws go through the thinner part. Use Swap direction on the joint to screw from the other side.
              </p>
              <div className="btn-row">
                <button className="primary" onClick={() => addJoint("screw")}>
                  Screw together
                </button>
                <button onClick={() => addJoint("pocket-screw")}>Pocket screws</button>
              </div>
            </>
          ) : (
            <p className="note small">These parts don't touch. Move them face to face to join them.</p>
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
  const screws = SCREWS.filter((s) => s.kind === (joint.type === "screw" ? "wood" : "pocket"));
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
            const screwId = g ? recommendScrew(g, type).id : joint.screwId;
            updateJoint(joint.id, { type, screwId });
          }}
        >
          <option value="screw">Screws through the face (butt joint)</option>
          <option value="pocket-screw">Pocket screws</option>
        </select>
      </label>
      <label className="field">
        Screw
        <select value={joint.screwId} onChange={(e) => updateJoint(joint.id, { screwId: e.target.value })}>
          {screws.map((s) => (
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
      {g && (
        <p className="muted small">
          Goes through {formatLength(g.throughDepth)} of {a?.name}, into {formatLength(g.biteDepth)} of {b?.name}.
          {joint.type === "screw" && ` Suggested: ${recommendScrew(g, "screw").name}.`}
        </p>
      )}
      <p className="muted small">Phase one joints don't cut into the parts.</p>
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      <div className="btn-row">
        <button onClick={() => updateJoint(joint.id, { a: joint.b, b: joint.a })} title="Screw from the other part">
          Swap direction
        </button>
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
