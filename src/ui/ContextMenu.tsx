/**
 * The right-click menu on a part in the 3D view: the common edits for what
 * you clicked, right where you are.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getStock } from "../core/catalog";
import { overlappingParts } from "../core/fitCut";
import type { Axis, Vec3 } from "../core/geometry";
import { partFeatures } from "../core/joints";
import { isMade, type Part } from "../core/model";
import { useStore } from "../store";
import { canMakeRound } from "./FeatureEditor";
import { Icon, type IconName } from "./icons";

export function ContextMenu() {
  const menu = useStore((s) => s.contextMenu);
  const close = () => useStore.getState().setViewOption({ contextMenu: null });
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    const wheel = () => close();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("wheel", wheel, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("wheel", wheel, true);
    };
  }, [menu]);

  // Keep it on screen.
  useEffect(() => {
    if (!menu) return setPos(null);
    const el = ref.current;
    const w = el?.offsetWidth ?? 240;
    const h = el?.offsetHeight ?? 320;
    setPos({ left: Math.min(menu.x, window.innerWidth - w - 8), top: Math.max(8, Math.min(menu.y, window.innerHeight - h - 8)) });
  }, [menu]);

  if (!menu) return null;
  return (
    <div ref={ref} className="menu context-menu" role="menu" style={{ position: "fixed", left: pos?.left ?? menu.x, top: pos?.top ?? menu.y, visibility: pos ? "visible" : "hidden" }} onContextMenu={(e) => e.preventDefault()}>
      <MenuBody partId={menu.partId} normal={menu.normal} local={menu.local} close={close} />
    </div>
  );
}

function Item({ icon, label, hint, onClick, danger }: { icon?: IconName; label: ReactNode; hint?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button role="menuitem" className={danger ? "danger" : undefined} onClick={onClick}>
      <span className="cm-icon">{icon && <Icon name={icon} size={16} />}</span>
      {label}
      {hint && <span className="kbd-hint">{hint}</span>}
    </button>
  );
}

function MenuBody({ partId, normal, local, close }: { partId: string; normal?: Vec3; local?: Vec3; close: () => void }) {
  const st = useStore.getState();
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const editing = useStore((s) => !!s.editing);
  const part = project.parts.find((p) => p.id === partId);
  const multi = selection.length > 1;
  // Parts this one overlaps, for "cut to fit". Worked out once when the menu opens.
  const touching = useMemo(() => {
    if (!part || multi) return [] as Part[];
    const byId = new Map(project.parts.map((p) => [p.id, p]));
    return overlappingParts(project, part.id, (p) => partFeatures(p, project.joints, byId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId, multi]);
  if (!part) return null;
  const run = (fn: () => void) => () => {
    fn();
    close();
  };
  const board = !isMade(part);
  const curved = part.form?.kind === "turned" || part.form?.kind === "bent" || part.form?.kind === "tube";
  const mirror = (axis: Axis) => run(() => st.mirrorSelection(axis));
  return (
    <>
      <div className="menu-label">{multi ? `${selection.length} parts` : part.name}</div>
      {!multi && !editing && <Item icon="editPart" label="Edit part" hint="Enter" onClick={run(() => st.editPart(part.id))} />}
      {normal && <Item icon="lookAt" label="Look at this face" hint="5" onClick={run(() => st.lookAtFace(part.id, normal, local))} />}
      {(normal || (!multi && !editing)) && <hr />}
      {!multi && canMakeRound(part) && <Item icon="cylinder" label="Make round (turned)" onClick={run(() => st.turnBoardRound(part.id))} />}
      {board && getStock(part.stockId) && (
        <Item icon="roundEdge" label="Round edges" hint="drag an edge" onClick={run(() => st.setViewOption({ edgeRound: true, edgeShape: "round", gizmo: "move" }))} />
      )}
      {!multi && curved && <Item icon="smooth" label={part.form?.kind === "tube" ? "Smooth the path" : "Smooth the curve"} onClick={run(() => st.smoothShape(part.id))} />}
      {!multi && board && <Item icon="sketch" label="Sketch a cut" onClick={run(() => st.addFeature(part.id, "profile"))} />}
      {touching.length > 0 && (
        <>
          <hr />
          <div className="menu-label">Cut to fit</div>
          {touching.slice(0, 4).map((o) => (
            <div key={o.id} className="cm-pair">
              <Item icon="fit" label={`Trim to meet ${o.name}`} onClick={run(() => st.cutToPart(part.id, o.id, "butt"))} />
              <Item icon="cut" label={`Notch around ${o.name}`} onClick={run(() => st.cutToPart(part.id, o.id, "notch"))} />
            </div>
          ))}
        </>
      )}
      <hr />
      <Item icon="duplicate" label="Duplicate" hint="⌘D" onClick={run(() => st.duplicateSelection())} />
      <Item icon="mirror" label={multi ? "Mirror left to right" : "Mirror its cuts left to right"} onClick={mirror(0)} />
      <Item icon="attach" label="Attach face to face" hint="A" onClick={run(() => st.setViewOption({ attach: { step: "from" }, measuring: false }))} />
      <Item icon="print3d" label="3D print…" onClick={run(() => st.setViewOption({ dialog: { kind: "print3d", selected: true } }))} />
      <hr />
      <Item icon="isolate" label="Show only this" hint="I" onClick={run(() => st.isolateSelection())} />
      <Item icon="hide" label="Hide" hint="H" onClick={run(() => st.hideSelection())} />
      <Item icon="trash" label="Delete" hint="Del" danger onClick={run(() => st.deleteSelection())} />
    </>
  );
}
