/**
 * Direct manipulation, the way modeling apps work: grab the selected part
 * itself and drag it to move it, or grab a face you've picked and drag it to
 * push or pull that face. No need to find the arrows.
 *
 * - Drag a selected part: it slides on the floor plane (or, looking from the
 *   front or side, on the wall plane facing you), snapping to other parts and
 *   the grid like the move arrows do. Alt (Option) moves freely.
 * - Click a selected part again to pick a face (it tints orange), then drag
 *   that face: an end or edge changes the length or width, a wide face
 *   changes the thickness, which snaps to thicknesses sold in that wood.
 * - Press and drag any part, selected or not, and it moves (it gets
 *   selected as it goes), as in Shapr3D. The view turns with the right
 *   button, so a left drag is always an edit.
 * - Hold Ctrl (⌘ on a Mac) as you start dragging to drag a copy instead.
 * - In the part editor the part stays put and a drag on any face pushes or
 *   pulls that face, no picking first.
 * - While moving, type a number for an exact distance in the direction
 *   you're dragging; Enter applies it, Esc cancels.
 */
import { Html } from "@react-three/drei";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { getStock } from "../core/catalog";
import { faceFromNormal, type FaceId } from "../core/features";
import { QUAT_IDENTITY } from "../core/frame";
import type { Vec3 } from "../core/geometry";
import { isMade, localSize, localToWorld, partBox, type BoardPart, type Part, type Project } from "../core/model";
import { resizeFeatures, resizePart } from "../core/reshape";
import { partLimits, setBoardThickness, snapThickness } from "../core/shapes";
import { movingEnd, roundSnap, SnapSession, worldSolid, type SnapPart, type SnapResult } from "../core/snapping";
import { formatLength, inches, snap, toInches, type Ticks } from "../core/units";
import { useStore } from "../store";
import { alongLine, fromVec, hintText, moveBy, showSnapTarget, snapParts, SNAP_BUDGET_MS, SNAP_PX, toVec, TypedSize, worldPerPixel } from "./Handles";
import { dragStep, stepNote } from "./ViewRig";

/** The part a press just selected: the click that ends that press shouldn't also pick a face. */
export const pressSelected: { id: string | null } = { id: null };

/** Set by <DirectDrag/>: parts call it when pressed. */
export const grabHandler: { current: ((id: string, e: ThreeEvent<PointerEvent>) => void) | null } = { current: null };

/** Pixels the pointer must travel before a press becomes a drag (less is a click). */
const DEAD_ZONE = 4;

type Mode =
  | { kind: "move"; plane: THREE.Plane; axes: [THREE.Vector3, THREE.Vector3]; from: THREE.Vector3 }
  | { kind: "size"; localAxis: 0 | 2; localAtMax: boolean; dir: THREE.Vector3; from: number; face0: number; worldAxis: number; atMax: boolean }
  | { kind: "thick"; face: "face1" | "face2"; dir: THREE.Vector3; from: number };

interface Press {
  id: string;
  x: number;
  y: number;
  pointerId: number;
  origin: THREE.Vector3;
  face: FaceId | null;
  started: boolean;
  mode?: Mode;
  start?: Map<string, Part>;
  part?: Part;
  session?: SnapSession;
  /** Drag a copy: the selection before the copy was made (to restore on cancel). */
  copy?: boolean;
  before?: string[];
  /** The last move, for typing a distance along it. */
  last?: Vec3;
  targets?: SnapPart[];
}

/** The world direction of a part's own axis (unit). */
function worldDir(p: Part, local: Vec3): THREE.Vector3 {
  const a = localToWorld(p, [0, 0, 0]);
  const b = localToWorld(p, [local[0] * 64, local[1] * 64, local[2] * 64]);
  return new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
}

export function DirectDrag() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const height = useThree((s) => s.size.height);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const press = useRef<Press | null>(null);
  const [hint, setHint] = useState<{ at: THREE.Vector3; text: string } | null>(null);
  /** Typing an exact distance mid-move: the key that started it. */
  const [typing, setTyping] = useState<string | null>(null);
  const typed = useRef<((v: Ticks | null) => void) | null>(null);

  useEffect(() => {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const rayAt = (x: number, y: number) => {
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      return ray.ray;
    };

    const stop = (commit: boolean) => {
      const p = press.current;
      press.current = null;
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("keydown", key, true);
      if (controls) controls.enabled = true;
      document.body.style.cursor = "";
      setHint(null);
      setTyping(null);
      typed.current = null;
      if (!p?.started) return;
      p.session?.dispose();
      const st = useStore.getState();
      if (commit) st.endDrag();
      else {
        st.cancelDrag();
        if (p.before) useStore.setState({ selection: p.before });
      }
    };

    /** Work out the drag once the pointer has really moved. */
    const begin = (p: Press): boolean => {
      let st = useStore.getState();
      // Pressed a part that isn't selected: select it (or its assembly) and move that.
      if (!st.selection.includes(p.id)) {
        st.select(p.id);
        st = useStore.getState();
      }
      const part = st.project.parts.find((x) => x.id === p.id);
      if (!part) return false;
      p.part = part;
      // The part editor never moves the part, only its faces.
      if (st.editing && (!p.face || isMade(part))) return false;
      if (p.face && st.selection.length === 1 && !isMade(part)) {
        const f = p.face;
        if (f === "face1" || f === "face2") {
          const dir = worldDir(part, f === "face1" ? [0, 1, 0] : [0, -1, 0]);
          const from = alongLine(rayAt(p.x, p.y), p.origin, dir);
          if (from === null) return false;
          p.mode = { kind: "thick", face: f, dir, from };
        } else {
          const localAxis: 0 | 2 = f === "end1" || f === "end2" ? 0 : 2;
          const localAtMax = f === "end2" || f === "edge2";
          const out: Vec3 = [0, 0, 0];
          out[localAxis] = localAtMax ? 1 : -1;
          const dir = worldDir(part, out);
          const from = alongLine(rayAt(p.x, p.y), p.origin, dir);
          if (from === null) return false;
          const { moving, targets } = snapParts(st.project, new Set([part.id]));
          p.targets = targets;
          const feats = moving[0]?.features ?? [];
          const dims = localSize(part);
          const start0 = localAxis === 0 ? part.length : part.width;
          const max = localAxis === 0 ? partLimits(part).length : partLimits(part).width;
          const clamp = (e: number) => Math.max(inches(1 / 4), Math.min(max, e));
          p.session = new SnapSession([{ part, features: feats, keep: movingEnd(dims, feats, localAxis, localAtMax) }], targets, (s) => {
            const e = clamp(start0 + Math.round(s * 64));
            return worldSolid(resizePart(part, localAxis, localAtMax, e), resizeFeatures(feats, dims, localAxis, localAtMax, e));
          });
          // For snapping the face itself to the grid (parts square to the world).
          const box = partBox(part);
          const wa = [0, 1, 2].reduce((best, i) => (Math.abs(dir.getComponent(i)) > Math.abs(dir.getComponent(best)) ? i : best), 0);
          const atMax = dir.getComponent(wa) > 0;
          p.mode = { kind: "size", localAxis, localAtMax, dir, from, face0: atMax ? box.max[wa] : box.min[wa], worldAxis: wa, atMax };
        }
      } else {
        // Slide on the floor, or on the wall facing you when looking from the front or side.
        const look = new THREE.Vector3();
        camera.getWorldDirection(look);
        let axes: [THREE.Vector3, THREE.Vector3];
        let normal: THREE.Vector3;
        if (Math.abs(look.y) > 0.35) {
          axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)];
          normal = new THREE.Vector3(0, 1, 0);
        } else if (Math.abs(look.x) > Math.abs(look.z)) {
          axes = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)];
          normal = new THREE.Vector3(1, 0, 0);
        } else {
          axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)];
          normal = new THREE.Vector3(0, 0, 1);
        }
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, p.origin);
        const from = rayAt(p.x, p.y).intersectPlane(plane, new THREE.Vector3());
        if (!from) return false;
        if (p.copy) {
          // Copies go right on top of the originals, then the copies move.
          p.before = st.selection;
          st.beginDrag();
          st.copySelectionInPlace();
          st = useStore.getState();
        }
        const { moving, targets } = snapParts(st.project, new Set(st.selection));
        p.targets = targets;
        p.start = new Map(moving.map((m) => [m.part.id, m.part]));
        p.session = new SnapSession(moving, targets);
        p.mode = { kind: "move", plane, axes, from };
        if (p.copy) return true;
      }
      st.beginDrag();
      return true;
    };

    const update = (p: Press, x: number, y: number, free: boolean) => {
      const st = useStore.getState();
      const m = p.mode!;
      const r = rayAt(x, y);
      const reach = Math.min(1.5, Math.max(1 / 32, SNAP_PX * worldPerPixel(camera, p.origin, height)));
      if (m.kind === "move") {
        const at = r.intersectPlane(m.plane, new THREE.Vector3());
        if (!at) return;
        const off = at.clone().sub(m.from);
        const step = dragStep();
        let hit: SnapResult | null = null;
        const solve = (dir: THREE.Vector3, raw: number, base: Vec3): number => {
          const h = free ? null : p.session!.along(toVec(dir), base, raw, reach, SNAP_BUDGET_MS);
          if (h) hit = h;
          return h ? roundSnap(h.s * 64, h.kind) : free ? Math.round(raw * 64) : snap(Math.round(raw * 64), step);
        };
        const d0 = solve(m.axes[0], off.dot(m.axes[0]), [0, 0, 0]);
        const base = toVec(m.axes[0].clone().multiplyScalar(d0 / 64));
        const d1 = solve(m.axes[1], off.dot(m.axes[1]), base);
        const delta = m.axes[0].clone().multiplyScalar(d0).add(m.axes[1].clone().multiplyScalar(d1));
        const dv: Vec3 = [Math.round(delta.x), Math.round(delta.y), Math.round(delta.z)];
        st.dragUpdate(moveBy(p.start!, QUAT_IDENTITY, dv));
        p.last = dv;
        showSnapTarget(hit, p.targets);
        setHint({ at: at.clone(), text: `${p.copy ? "Copy · " : ""}${hintText(hit, Math.hypot(...dv))}${hit || free ? "" : stepNote()}` });
        return;
      }
      const t = alongLine(r, p.origin, m.dir);
      if (t === null) return;
      const raw = t - m.from;
      const part = p.part!;
      if (m.kind === "thick") {
        const b = part as BoardPart;
        const T0 = getStock(b.stockId).thickness;
        const want = snapThickness(b, T0 + raw * 64);
        const next = setBoardThickness(b, want, m.face);
        st.dragUpdate((pr: Project) => ({ ...pr, parts: pr.parts.map((x) => (x.id === part.id ? next : x)) }));
        const stock = getStock(next.stockId);
        setHint({ at: p.origin.clone().addScaledVector(m.dir, raw), text: `${formatLength(stock.thickness)} thick · ${stock.name}` });
        return;
      }
      const start0 = m.localAxis === 0 ? part.length : part.width;
      const max = m.localAxis === 0 ? partLimits(part).length : partLimits(part).width;
      const clamp = (e: number) => Math.max(inches(1 / 4), Math.min(max, e));
      const hit = free ? null : p.session!.along(toVec(m.dir), [0, 0, 0], raw, reach, SNAP_BUDGET_MS);
      showSnapTarget(hit, p.targets);
      let extent: Ticks;
      if (hit) extent = start0 + roundSnap(hit.s * 64, hit.kind);
      else {
        const face = snap(m.face0 + Math.round(raw * 64) * (m.atMax ? 1 : -1), free ? 1 : dragStep());
        extent = start0 + (face - m.face0) * (m.atMax ? 1 : -1);
      }
      const next = resizePart(part, m.localAxis, m.localAtMax, clamp(extent));
      st.dragUpdate((pr: Project) => ({ ...pr, parts: pr.parts.map((x) => (x.id === part.id ? next : x)) }));
      const got = m.localAxis === 0 ? next.length : next.width;
      const what = m.localAxis === 0 ? "Length" : "Width";
      setHint({ at: p.origin.clone().addScaledVector(m.dir, raw), text: hit ? `${hit.label} · ${what} ${formatLength(got)}` : `${what} ${formatLength(got)}${free ? "" : stepNote()}` });
    };

    const move = (ev: PointerEvent) => {
      const p = press.current;
      if (!p || ev.pointerId !== p.pointerId || typed.current) return;
      if (!p.started) {
        if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < DEAD_ZONE) return;
        p.started = true;
        if (!begin(p)) {
          p.started = false;
          return stop(false);
        }
        document.body.style.cursor = p.mode?.kind === "move" ? "move" : "grabbing";
      }
      ev.preventDefault();
      update(p, ev.clientX, ev.clientY, ev.altKey);
    };
    const up = (ev: PointerEvent) => {
      // While a distance is being typed, the drag waits for Enter or Esc.
      if (press.current && ev.pointerId === press.current.pointerId && !typed.current) stop(true);
    };
    const key = (ev: KeyboardEvent) => {
      const p = press.current;
      if (!p || typed.current) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        return stop(false);
      }
      // Typing a number mid-move: an exact distance in the direction of the drag.
      if (p.started && p.mode?.kind === "move" && /^[0-9.\-]$/.test(ev.key)) {
        ev.preventDefault();
        ev.stopPropagation();
        const m = p.mode;
        const last = p.last && Math.hypot(...p.last) > 0 ? new THREE.Vector3(...p.last).normalize() : m.axes[0].clone();
        typed.current = (v) => {
          if (v === null) return stop(false);
          const dv: Vec3 = [Math.round(last.x * v), Math.round(last.y * v), Math.round(last.z * v)];
          useStore.getState().dragUpdate(moveBy(p.start!, QUAT_IDENTITY, dv));
          stop(true);
        };
        setTyping(ev.key);
      }
    };

    grabHandler.current = (id, e) => {
      // Shift and Ctrl+Shift/Alt presses are for selecting and for turning the view (Windows trackpads).
      if (e.button !== 0 || e.shiftKey || (e.ctrlKey && e.altKey)) return;
      const st = useStore.getState();
      if (st.measuring || st.attach || st.renderMode || st.dragging || st.edgeRound || press.current) return;
      // In the part editor only the Select tool pushes and pulls faces.
      if (st.editing && st.editing.tool !== "select") return;
      // In the part editor the part stays put: a drag on any face pushes or pulls that face.
      const editing = !!st.editing;
      const copy = !editing && (e.metaKey || e.ctrlKey);
      // A touch selects, right away, without waiting for the button to come up.
      if (!copy && !st.selection.includes(id)) {
        st.select(id);
        pressSelected.id = id;
      } else pressSelected.id = null;
      const face = e.face ? faceFromNormal([e.face.normal.x, e.face.normal.y, e.face.normal.z]) : null;
      const picked = editing ? face : !copy && st.selection.includes(id) && st.pickedFace?.partId === id && st.pickedFace.face === face ? face : null;
      // Hold the view still: this press belongs to the part.
      if (controls) controls.enabled = false;
      press.current = { id, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, pointerId: e.pointerId, origin: e.point.clone(), face: picked, started: false, copy };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("keydown", key, true);
    };
    return () => {
      grabHandler.current = null;
      stop(false);
    };
  }, [camera, gl, height, controls]);

  if (!hint) return null;
  return (
    <Html position={hint.at} center zIndexRange={[30, 20]} style={{ pointerEvents: typing ? "auto" : "none", transform: "translateY(-34px)" }}>
      {typing ? (
        <TypedSize label="Move" value={0} initial={typing} min={-inches(240)} max={inches(240)} onDone={(v) => typed.current?.(v)} />
      ) : (
        <div className="snap-hint">
          {hint.text} {press.current?.mode?.kind === "move" && <span className="hint-sub">type to enter</span>}
        </div>
      )}
    </Html>
  );
}

/** World inches of a part-local point, for tests and handles. */
export const toWorldInches = (p: Part, v: Vec3) => fromVec(localToWorld(p, v).map(toInches) as Vec3);
