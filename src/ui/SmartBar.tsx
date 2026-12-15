import { Fragment, useMemo, type ReactNode } from "react";
import { overlappingParts } from "../core/fitCut";
import { partFeatures } from "../core/joints";
import { FACE_LABEL, FEATURE_MENU } from "../core/features";
import type { Axis } from "../core/geometry";
import type { Part } from "../core/model";
import { useStore } from "../store";
import { Icon, type IconName } from "./icons";
import { canMakeRound } from "./FeatureEditor";
import { JOINT_LABEL } from "./Inspector";
import { joinChoices } from "./joinOptions";
import { MenuButton } from "./Popover";

/**
 * The bar at the bottom of the viewport. It offers the next things you're
 * likely to do with whatever is selected, so the common moves are one click
 * away and the panels can stay quiet.
 */
export function SmartBar() {
  const parts = useStore((s) => s.project.parts);
  const assemblies = useStore((s) => s.project.assemblies);
  const selection = useStore((s) => s.selection);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const openGroup = useStore((s) => s.openGroup);
  const measuring = useStore((s) => s.measuring);
  const isolated = useStore((s) => s.isolated);
  if (!parts.length || measuring) return null;
  const selected = parts.filter((p) => selection.includes(p.id));

  let body: ReactNode;
  if (selectedJoint) body = <JointBar />;
  else if (!selected.length) body = <IdleBar isolated={!!isolated} />;
  else {
    const groups = new Set(selected.map((p) => p.group));
    const asm =
      !openGroup && groups.size === 1 && selected[0].group
        ? assemblies?.find((a) => a.id === selected[0].group && parts.filter((p) => p.group === a.id && !p.hidden).every((p) => selection.includes(p.id)))
        : undefined;
    if (asm) body = <AssemblyBar id={asm.id} name={asm.name} count={selected.length} />;
    else if (selected.length === 1) body = <PartBar part={selected[0]} />;
    else body = <ManyBar parts={selected} />;
  }
  return (
    <div className="float smartbar" role="toolbar" aria-label="Actions">
      {body}
    </div>
  );
}

function Sb({ icon, label, title, onClick, primary, danger, disabled }: { icon?: IconName; label?: string; title?: string; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <button className={`sb${primary ? " primary" : ""}${danger ? " danger" : ""}${label ? "" : " icon-only"}`} title={title ?? label} onClick={onClick} disabled={disabled}>
      {icon && <Icon name={icon} />}
      {label && <span>{label}</span>}
    </button>
  );
}

const Sep = () => <div className="sb-sep" />;

function IdleBar({ isolated }: { isolated: boolean }) {
  const set = useStore((s) => s.setViewOption);
  return (
    <>
      <span className="sb-tip">Click a part to select it, or drag it to move it. Drag across empty space to select several.</span>
      <Sep />
      <Sb
        icon="board"
        label="Add a board"
        onClick={() => set({ leftTab: "add", leftOpen: true })}
      />
      <Sb icon="wizard" label="Template" onClick={() => set({ dialog: { kind: "wizard" } })} />
      {isolated && <Sb icon="eye" label="Show everything" onClick={() => useStore.getState().isolateSelection()} />}
    </>
  );
}

function JointBar() {
  const joint = useStore((s) => s.project.joints.find((j) => j.id === s.selectedJoint));
  if (!joint) return null;
  return (
    <>
      <span className="sb-title">{JOINT_LABEL[joint.type]}</span>
      <Sep />
      <Sb icon="trash" title="Delete the joint" danger onClick={() => useStore.getState().deleteJoint(joint.id)} />
      <Sb icon="check" label="Done" primary onClick={() => useStore.getState().selectJoint(null)} />
    </>
  );
}

function AddCutMenu({ part }: { part: Part }) {
  const picked = useStore((s) => (s.pickedFace?.partId === part.id ? s.pickedFace.face : null));
  return (
    <MenuButton
      above
      className="sb primary"
      title="Cut a joint, shape or hole into this part"
      button={() => (
        <>
          <Icon name="cut" />
          <span>{picked ? `Cut on ${FACE_LABEL[picked]}` : "Add a cut"}</span>
          <Icon name="chevronDown" size={14} />
        </>
      )}
    >
      {(close) => (
        <>
          <FitChoices part={part} close={close} />
          <div className="menu-label">{picked ? `On ${FACE_LABEL[picked]} (the face you clicked)` : "Click the part again to choose a face"}</div>
          {FEATURE_MENU.map((m) => (
            <button
              key={m.type}
              title={m.hint}
              onClick={() => {
                useStore.getState().addFeature(part.id, m.type);
                close();
              }}
            >
              {m.label}
            </button>
          ))}
          {canMakeRound(part) && (
            <>
              <hr />
              <button
                title="Turn this board into a cylinder you can reshape, like a lathe would. The board becomes its turning blank."
                onClick={() => {
                  useStore.getState().turnBoardRound(part.id);
                  close();
                }}
              >
                Make round (turned)
              </button>
            </>
          )}
        </>
      )}
    </MenuButton>
  );
}

/** "Cut to fit" entries for the parts this one overlaps (worked out when the menu opens). */
function FitChoices({ part, close }: { part: Part; close: () => void }) {
  const touching = useMemo(() => {
    const { project } = useStore.getState();
    const byId = new Map(project.parts.map((p) => [p.id, p]));
    return overlappingParts(project, part.id, (p) => partFeatures(p, project.joints, byId)).slice(0, 4);
  }, [part.id]);
  if (!touching.length) return null;
  const st = useStore.getState();
  return (
    <>
      <div className="menu-label">Cut to fit the part it overlaps</div>
      {touching.map((o) => (
        <Fragment key={o.id}>
          <button
            title={`Trim ${part.name} back flat to ${o.name}'s face, at whatever angle they meet`}
            onClick={() => {
              st.cutToPart(part.id, o.id, "butt");
              close();
            }}
          >
            Trim to meet {o.name}
          </button>
          <button
            title={`Cut ${o.name}'s shape out of ${part.name} where they overlap`}
            onClick={() => {
              st.cutToPart(part.id, o.id, "notch");
              close();
            }}
          >
            Notch around {o.name}
          </button>
        </Fragment>
      ))}
      <hr />
    </>
  );
}

function TurnMenu() {
  const s = useStore.getState();
  return (
    <MenuButton
      above
      className="sb"
      title="Turn, tip or stand it up"
      button={() => (
        <>
          <Icon name="rotate" />
          <span>Turn</span>
        </>
      )}
    >
      {(close) => (
        <>
          {(
            [
              ["Turn 90° around the vertical", () => s.rotateSelection(1), "R"],
              ["Tip 90° forward", () => s.rotateSelection(0), "⇧R"],
              ["Stand up or lay down", () => s.rotateSelection(2), "T"],
              ["Set down on the floor", () => s.dropSelectionToFloor(), ""],
              ["Free rotate with handles", () => s.setViewOption({ gizmo: "rotate" }), "Q"],
            ] as const
          ).map(([label, fn, key]) => (
            <button
              key={label}
              onClick={() => {
                fn();
                close();
              }}
            >
              {label}
              {key && <span className="kbd-hint">{key}</span>}
            </button>
          ))}
        </>
      )}
    </MenuButton>
  );
}

function MirrorMenu({ multi }: { multi: boolean }) {
  return (
    <MenuButton above className="sb icon-only" title={multi ? "Mirror the selection" : "Mirror this part's cuts"} button={() => <Icon name="mirror" />}>
      {(close) =>
        (
          [
            [0, "Left to right"],
            [2, "Front to back"],
            [1, "Top to bottom"],
          ] as [Axis, string][]
        ).map(([axis, label]) => (
          <button
            key={axis}
            onClick={() => {
              useStore.getState().mirrorSelection(axis);
              close();
            }}
          >
            Mirror {label.toLowerCase()}
          </button>
        ))
      }
    </MenuButton>
  );
}

const AXES: [Axis, string][] = [
  [0, "Left to right"],
  [1, "Bottom to top"],
  [2, "Back to front"],
];

function AlignMenu({ distribute }: { distribute: boolean }) {
  return (
    <MenuButton
      above
      className="sb"
      title="Line parts up"
      button={() => (
        <>
          <Icon name="align" />
          <span>Align</span>
        </>
      )}
    >
      {(close) => {
        const s = useStore.getState();
        const run = (fn: () => void) => () => {
          fn();
          close();
        };
        return (
          <>
            <div className="menu-label">Line up</div>
            <button onClick={run(() => s.alignSelection(0, "min"))}>Left sides</button>
            <button onClick={run(() => s.alignSelection(0, "center"))}>Centers, left to right</button>
            <button onClick={run(() => s.alignSelection(0, "max"))}>Right sides</button>
            <button onClick={run(() => s.alignSelection(1, "min"))}>Bottoms</button>
            <button onClick={run(() => s.alignSelection(1, "max"))}>Tops</button>
            <button onClick={run(() => s.alignSelection(2, "min"))}>Backs</button>
            <button onClick={run(() => s.alignSelection(2, "max"))}>Fronts</button>
            {distribute && (
              <>
                <hr />
                <div className="menu-label">Space evenly</div>
                {AXES.map(([axis, label]) => (
                  <button key={axis} onClick={run(() => s.distributeSelection(axis))}>
                    {label}
                  </button>
                ))}
              </>
            )}
          </>
        );
      }}
    </MenuButton>
  );
}

function CommonTail({ multi }: { multi: boolean }) {
  const s = useStore.getState();
  return (
    <>
      <Sb icon="array" title="Make a row of copies" onClick={() => s.setViewOption({ dialog: { kind: "array" } })} />
      <Sb icon="duplicate" title="Duplicate (⌘D)" onClick={() => s.duplicateSelection()} />
      <MirrorMenu multi={multi} />
      <Sep />
      <Sb icon="isolate" title="Show only this (I)" onClick={() => s.isolateSelection()} />
      <Sb icon="hide" title="Hide (H)" onClick={() => s.hideSelection()} />
      <Sb icon="trash" title="Delete (Del)" danger onClick={() => s.deleteSelection()} />
    </>
  );
}

/** Attach face to face: pick a face on the selection, then the face it should sit on. */
function AttachButton() {
  return (
    <Sb
      icon="attach"
      label="Attach"
      title="Attach face to face: click a face here, then the face it should sit against, even an angled cut (A)"
      onClick={() => useStore.getState().setViewOption({ attach: { step: "from" }, measuring: false })}
    />
  );
}

/** Round edges in the 3D view: on, then drag edges in. */
function RoundEdgesButton() {
  const on = useStore((s) => s.edgeRound);
  return (
    <button
      className={`sb${on ? " primary" : ""}`}
      title={on ? "Done rounding edges (Esc)" : "Round edges: drag an edge in to round it over, sized to your router bits. An edge that runs on across a joint is rounded all the way along"}
      onClick={() => useStore.getState().setViewOption({ edgeRound: !on, edgeShape: "round" })}
    >
      <Icon name="roundEdge" />
      <span>{on ? "Done" : "Round"}</span>
    </button>
  );
}

function PartBar({ part }: { part: Part }) {
  return (
    <>
      <span className="sb-title" title={part.name}>
        {part.name}
      </span>
      <Sb icon="editPart" label="Edit part" title="Model this part on its own, full screen, with every tool (Enter)" onClick={() => useStore.getState().editPart(part.id)} />
      <AddCutMenu part={part} />
      {!part.form && <RoundEdgesButton />}
      {(part.form?.kind === "turned" || part.form?.kind === "bent" || part.form?.kind === "tube") && (
        <Sb icon="smooth" label="Smooth" title="Even out the curve. Points marked sharp stay put. Click again to smooth more." onClick={() => useStore.getState().smoothShape(part.id)} />
      )}
      <Sep />
      <AttachButton />
      <TurnMenu />
      <CommonTail multi={false} />
    </>
  );
}

function ManyBar({ parts }: { parts: Part[] }) {
  const s = useStore.getState();
  const join = parts.length === 2 ? joinChoices(parts[0], parts[1]) : null;
  return (
    <>
      <span className="sb-title">{parts.length} parts</span>
      {join && join.kind !== "apart" && (
        <>
          {join.options.slice(0, 4).map((o) => (
            <Sb key={o.type} icon={o === join.options[0] ? "join" : undefined} label={o.label} title={o.title} primary={o.primary} onClick={() => s.addJoint(o.type)} />
          ))}
          {join.options.length > 4 && (
            <MenuButton above className="sb icon-only" title="More ways to join them" button={() => <Icon name="chevronDown" size={14} />}>
              {(close) =>
                join.options.slice(4).map((o) => (
                  <button
                    key={o.type}
                    title={o.title}
                    onClick={() => {
                      s.addJoint(o.type);
                      close();
                    }}
                  >
                    {o.label}
                  </button>
                ))
              }
            </MenuButton>
          )}
          <Sep />
        </>
      )}
      {join?.kind === "apart" && <span className="sb-tip">Touch or overlap them to join.</span>}
      <Sb icon="group" label="Group" title="Make an assembly (⌘G)" onClick={() => s.makeAssembly()} />
      <AlignMenu distribute={parts.length > 2} />
      {parts.some((p) => !p.form) && <RoundEdgesButton />}
      <AttachButton />
      <TurnMenu />
      <CommonTail multi />
    </>
  );
}

function AssemblyBar({ id, name, count }: { id: string; name: string; count: number }) {
  const s = useStore.getState();
  return (
    <>
      <span className="sb-title" title={`${name}, ${count} parts`}>
        <Icon name="group" size={15} /> {name}
      </span>
      <Sb
        icon="cube"
        label="Edit inside"
        title="Pick single parts in this assembly (or double-click it)"
        onClick={() => {
          s.select(null);
          s.setViewOption({ openGroup: id });
        }}
      />
      <Sb icon="ungroup" title="Ungroup (⇧⌘G)" onClick={() => s.ungroupSelection()} />
      <Sb icon="library" title="Save to your library" onClick={() => s.setViewOption({ dialog: { kind: "save-library" } })} />
      <Sep />
      <AttachButton />
      <TurnMenu />
      <CommonTail multi />
    </>
  );
}
