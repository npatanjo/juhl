/**
 * The handles on the selection: arrows to move it, rings to turn it, and
 * push/pull dots on its ends and edges.
 *
 * They're flat and crisp (no lighting), the same size on screen however far
 * away the part is, light up under the pointer, and fade out while another
 * handle is being dragged. Moving and push/pull snap to the real shape of
 * other parts, cuts included (see core/snapping.ts), then to the grid.
 */
import { Billboard, Html, Line } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { faceNormal, type EndCut, type Feature } from "../core/features";
import { qFromAxisAngle, qrot, qSame, type Quat } from "../core/frame";
import {
  acrossAxis,
  applyCorner,
  cornerAtAngle,
  cornerLines,
  cornerPoint,
  dragCorner,
  faceCorners,
  LONG_FACES,
  MAX_END_ANGLE,
  resizeFeatures,
  resizePart,
  type CornerRef,
  type CornerResult,
  type LongFace,
} from "../core/reshape";
import { center, unionBoxes, worldAxisOf, type Axis, type Vec3 } from "../core/geometry";
import { partFeatures } from "../core/joints";
import { localSize, localToWorld, newId, partBox, partFrame, partSize, partWorldBox, worldToLocal, type Part, type Project } from "../core/model";
import { evaluateTicks } from "../core/params";
import { partLimits } from "../core/shapes";
import { movingEnd, roundSnap, SnapSession, warmShape, worldSolid, type SnapPart, type SnapResult } from "../core/snapping";
import { formatLength, inches, parseLength, snap, toInches, type Ticks } from "../core/units";
import { rotateParts, translateParts, useStore } from "../store";
import { dragStep, stepNote } from "./ViewRig";

/* ---------- Look ---------- */

/** x, y, z: clear but not loud. */
export const AXIS_COLORS = ["#e5484d", "#30a46c", "#3e63dd"];
const AXIS_HOVER = ["#ff6b70", "#3cc47f", "#5b7ff5"];
export const HOT = "#ff8a2a";
const RENDER_ORDER = 20;

/** Snap reach on screen: things this many pixels away pull in. */
export const SNAP_PX = 12;
/** Time (ms) a pointer move may spend checking touches against curved parts before it settles for what it has. */
export const SNAP_BUDGET_MS = 6;

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();

/** World inches per screen pixel at a point. */
export function worldPerPixel(camera: THREE.Camera, at: THREE.Vector3, heightPx: number): number {
  const ortho = camera as THREE.OrthographicCamera;
  if (ortho.isOrthographicCamera) return (ortho.top - ortho.bottom) / ortho.zoom / Math.max(1, heightPx);
  const c = camera as THREE.PerspectiveCamera;
  c.getWorldDirection(_fwd);
  const depth = Math.max(0.01, _v.copy(at).sub(c.position).dot(_fwd));
  return (2 * depth * Math.tan(THREE.MathUtils.degToRad(c.fov) / 2)) / Math.max(1, heightPx);
}

/** A group whose children are measured in screen pixels (it rescales every frame). */
export function OnScreen({
  children,
  scale = 1,
  follow,
  ...props
}: {
  children: ReactNode;
  position?: THREE.Vector3 | Vec3;
  quaternion?: THREE.Quaternion;
  scale?: number;
  /** Called every frame for where the group should be (world inches), for handles that move on their own. */
  follow?: () => THREE.Vector3;
}) {
  const ref = useRef<THREE.Group>(null);
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const at = useMemo(() => new THREE.Vector3(), []);
  const update = () => {
    const g = ref.current;
    if (!g) return;
    if (follow) g.position.copy(follow());
    g.updateWorldMatrix(true, false);
    g.getWorldPosition(at);
    const k = worldPerPixel(camera, at, height) * scale;
    if (Math.abs(g.scale.x - k) > 1e-9) g.scale.setScalar(k);
  };
  useLayoutEffect(update);
  useFrame(update);
  return (
    <group ref={ref} {...(props as any)}>
      {children}
    </group>
  );
}

/** Flat, always-on-top material settings for handles. */
const flat = { depthTest: false, depthWrite: false, transparent: true, toneMapped: false } as const;
/** Invisible but still hit by the pointer (a fat grab area around thin handles). */
const HitMaterial = () => <meshBasicMaterial {...flat} opacity={0} colorWrite={false} />;

function useHover(cursor: string) {
  const [hover, setHover] = useState(false);
  const on = useRef(false);
  // Don't leave a grab cursor behind if the handle goes away under the pointer.
  useEffect(
    () => () => {
      if (on.current) document.body.style.cursor = "";
    },
    [],
  );
  return [
    hover,
    {
      onPointerOver: (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        on.current = true;
        setHover(true);
        document.body.style.cursor = cursor;
      },
      onPointerOut: () => {
        on.current = false;
        setHover(false);
        document.body.style.cursor = "";
      },
    },
  ] as const;
}

interface DragHandlers {
  /** Return false to refuse the drag. */
  start: (e: ThreeEvent<PointerEvent>) => boolean;
  move: (e: ThreeEvent<PointerEvent>) => void;
  /** `clicked`: let go without moving. */
  end: (clicked: boolean) => void;
}

/** Pointer handling shared by every handle: capture, a little dead zone, and the camera held still. */
function useDrag(h: DragHandlers) {
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const st = useRef<{ x: number; y: number; moved: boolean; id: number; target: Element } | null>(null);
  const finish = () => {
    const s = st.current;
    if (!s) return;
    st.current = null;
    s.target.releasePointerCapture?.(s.id);
    if (controls) controls.enabled = true;
    h.end(!s.moved);
  };
  const handlers = useRef(h);
  handlers.current = h;
  // Escape puts everything back the way it was before the drag.
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      const s = st.current;
      if (ev.key !== "Escape" || !s) return;
      ev.preventDefault();
      ev.stopPropagation();
      st.current = null;
      s.target.releasePointerCapture?.(s.id);
      if (controls) controls.enabled = true;
      useStore.getState().cancelDrag();
      handlers.current.end(false);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [controls]);
  return {
    active: () => !!st.current,
    cancel: () => {
      const s = st.current;
      if (!s) return;
      st.current = null;
      s.target.releasePointerCapture?.(s.id);
      if (controls) controls.enabled = true;
    },
    bind: {
      onPointerDown: (e: ThreeEvent<PointerEvent>) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        if (!h.start(e)) return;
        const target = e.target as unknown as Element;
        target.setPointerCapture?.(e.pointerId);
        if (controls) controls.enabled = false;
        st.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, moved: false, id: e.pointerId, target };
      },
      onPointerMove: (e: ThreeEvent<PointerEvent>) => {
        const s = st.current;
        if (!s) return;
        e.stopPropagation();
        if (!s.moved && Math.hypot(e.nativeEvent.clientX - s.x, e.nativeEvent.clientY - s.y) < 3) return;
        s.moved = true;
        h.move(e);
      },
      onPointerUp: (e: ThreeEvent<PointerEvent>) => {
        if (!st.current) return;
        e.stopPropagation();
        finish();
      },
      onLostPointerCapture: () => finish(),
    },
  };
}

/* ---------- Drag math ---------- */

/** Distance along the line (origin, unit dir) of the point closest to the ray, or null when they're parallel. */
export function alongLine(ray: THREE.Ray, origin: THREE.Vector3, dir: THREE.Vector3): number | null {
  const w0 = origin.clone().sub(ray.origin);
  const b = dir.dot(ray.direction);
  const den = 1 - b * b;
  if (den < 1e-5) return null;
  const d = dir.dot(w0);
  const e = ray.direction.dot(w0);
  return (b * e - d) / den;
}

function onPlane(ray: THREE.Ray, origin: THREE.Vector3, normal: THREE.Vector3): THREE.Vector3 | null {
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
  return ray.intersectPlane(plane, new THREE.Vector3());
}

export const toVec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
export const fromVec = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);
const unit = (i: number): Vec3 => [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0];

/** Center of a part, in world inches. */
export function worldCenter(p: Part): THREE.Vector3 {
  const s = partSize(p);
  const c: Vec3 = [toInches(p.pos[0] + s[0] / 2), toInches(p.pos[1] + s[1] / 2), toInches(p.pos[2] + s[2] / 2)];
  return fromVec(p.frame ? qrot(p.frame, c) : c);
}

/** Every part's cuts (its own and from joints), and which parts can be snapped to. */
export function snapParts(project: Project, moving: Set<string>): { moving: SnapPart[]; targets: SnapPart[] } {
  const st = useStore.getState();
  const byId = new Map(project.parts.map((p) => [p.id, p]));
  const feats = (p: Part): Feature[] => partFeatures(p, project.joints, byId);
  const shown = (p: Part) => !p.hidden && (!st.isolated || st.isolated.includes(p.id));
  return {
    moving: project.parts.filter((p) => moving.has(p.id)).map((part) => ({ part, features: feats(part) })),
    targets: project.parts.filter((p) => !moving.has(p.id) && shown(p)).map((part) => ({ part, features: feats(part) })),
  };
}

/**
 * While nothing is happening, work out every part's snapping surfaces, so
 * picking up a part doesn't stall on it (curved parts have thousands of
 * facets). Runs in small slices when the browser is idle.
 */
export function SnapWarmup() {
  const project = useStore((s) => s.project);
  const dragging = useStore((s) => s.dragging);
  useEffect(() => {
    if (dragging) return;
    const idle: (cb: (d: { timeRemaining(): number }) => void) => number =
      (window as any).requestIdleCallback ?? ((cb: (d: { timeRemaining(): number }) => void) => window.setTimeout(() => cb({ timeRemaining: () => 8 }), 50));
    const cancelIdle: (id: number) => void = (window as any).cancelIdleCallback ?? window.clearTimeout;
    const byId = new Map(project.parts.map((p) => [p.id, p]));
    const queue = project.parts.filter((p) => !p.hidden);
    let id = 0;
    const work = (d: { timeRemaining(): number }) => {
      while (queue.length && d.timeRemaining() > 2) {
        const p = queue.shift()!;
        warmShape(p, partFeatures(p, project.joints, byId));
      }
      if (queue.length) id = idle(work);
    };
    // Wait for edits to settle first.
    const t = window.setTimeout(() => (id = idle(work)), 400);
    return () => {
      window.clearTimeout(t);
      cancelIdle(id);
    };
  }, [project, dragging]);
  return null;
}

/** Move the start parts by `delta` (ticks, in the primary's frame). */
export function moveBy(start: Map<string, Part>, frame: Quat, delta: Vec3) {
  const worldDelta = qrot(frame, delta);
  return (p: Project): Project => ({
    ...p,
    parts: p.parts.map((x) => {
      const p0 = start.get(x.id);
      if (!p0) return x;
      if (qSame(partFrame(p0), frame, 1e-9)) return { ...p0, pos: [p0.pos[0] + delta[0], p0.pos[1] + delta[1], p0.pos[2] + delta[2]] as Vec3 };
      return translateParts([p0], worldDelta)[0];
    }),
  });
}

/** Light up the part a drag snapped to (targets from snapParts), or none. */
export function showSnapTarget(hit: SnapResult | null, targets: SnapPart[] | undefined) {
  const id = hit && targets ? (targets[hit.target]?.part.id ?? null) : null;
  if (useStore.getState().snapTarget !== id) useStore.setState({ snapTarget: id });
}

export function hintText(hit: SnapResult | null, dist: Ticks): string {
  return hit ? `${hit.label} · ${formatLength(Math.abs(dist))}` : formatLength(Math.abs(dist));
}

/* ---------- Move ---------- */

/** How far from the middle of the view (0 = middle, 1 = edge) the move arrows may sit before they're pulled back in. */
const ANCHOR_EDGE = 0.78;

/**
 * Where the move arrows sit: the part's middle while that's on screen. Zoomed
 * in so the middle is off screen, they go to the spot where you clicked the
 * part, and they're always kept inside the view, so they can't be lost off
 * the edge. While dragging they keep their place on the part.
 *
 * Returns a vector that's updated in place every frame.
 */
function useGizmoAnchor(primary: Part): { pos: THREE.Vector3; place: () => THREE.Vector3 } {
  const camera = useThree((s) => s.camera);
  const pos = useMemo(() => worldCenter(primary), []); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef(primary);
  latest.current = primary;
  const offset = useRef<THREE.Vector3 | null>(null);
  const dragging = useStore((s) => s.dragging);
  const ndc = useMemo(() => new THREE.Vector3(), []);
  const cand = useMemo(() => new THREE.Vector3(), []);
  const onScreen = (v: THREE.Vector3, edge: number) => {
    ndc.copy(v).project(camera);
    return ndc.z < 1 && Math.abs(ndc.x) <= edge && Math.abs(ndc.y) <= edge;
  };
  const place = () => {
    const p = latest.current;
    const c = worldCenter(p);
    if (offset.current) return pos.copy(c).add(offset.current);
    if (onScreen(c, ANCHOR_EDGE)) return pos.copy(c);
    const g = useStore.getState().grabPoint;
    cand.copy(c);
    if (g && g.partId === p.id) cand.copy(fromVec(localToWorld(p, g.local).map(toInches) as Vec3));
    ndc.copy(cand).project(camera);
    if (ndc.z < 1 && (Math.abs(ndc.x) > ANCHOR_EDGE || Math.abs(ndc.y) > ANCHOR_EDGE)) {
      // Pull it back inside the view at the same depth.
      ndc.x = THREE.MathUtils.clamp(ndc.x, -ANCHOR_EDGE, ANCHOR_EDGE);
      ndc.y = THREE.MathUtils.clamp(ndc.y, -ANCHOR_EDGE, ANCHOR_EDGE);
      cand.copy(ndc).unproject(camera);
    }
    return pos.copy(cand);
  };
  // Keep the arrows where they are on the part while a drag runs.
  useEffect(() => {
    offset.current = dragging ? pos.clone().sub(worldCenter(latest.current)) : null;
  }, [dragging, pos]);
  useLayoutEffect(() => void place());
  return { pos, place };
}

type MoveKind = { axis: Axis } | { plane: [Axis, Axis] };

interface MoveDrag {
  kind: MoveKind;
  origin: THREE.Vector3;
  dirs: THREE.Vector3[];
  from: number | THREE.Vector3;
  start: Map<string, Part>;
  frame: Quat;
  session: SnapSession;
  targets: SnapPart[];
  /** Last move, ticks in the frame. */
  delta: Vec3;
}

/** Arrows along the part's three directions and squares for sliding in a plane. */
export function MoveHandles({ primary }: { primary: Part }) {
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const frame = partFrame(primary);
  const quat = useMemo(() => new THREE.Quaternion(frame[0], frame[1], frame[2], frame[3]), [frame[0], frame[1], frame[2], frame[3]]);
  const { pos: origin, place: placeGizmo } = useGizmoAnchor(primary);
  const drag = useRef<MoveDrag | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [typing, setTyping] = useState<{ initial: string; axis: Axis } | null>(null);
  const dragging = useStore((s) => s.dragging);

  const begin = (kind: MoveKind, e: ThreeEvent<PointerEvent>) => {
    const st = useStore.getState();
    const prim = st.project.parts.find((p) => p.id === primary.id);
    if (!prim) return false;
    const f = partFrame(prim);
    const o = origin.clone();
    const axes = "axis" in kind ? [kind.axis] : kind.plane;
    const dirs = axes.map((a) => fromVec(qrot(f, unit(a))));
    let from: number | THREE.Vector3 | null;
    if ("axis" in kind) from = alongLine(e.ray, o, dirs[0]);
    else from = onPlane(e.ray, o, dirs[0].clone().cross(dirs[1]).normalize());
    if (from === null) return false;
    const sel = new Set(st.selection);
    const { moving, targets } = snapParts(st.project, sel);
    drag.current = {
      kind,
      origin: o,
      dirs,
      from,
      start: new Map(moving.map((m) => [m.part.id, m.part])),
      frame: f,
      session: new SnapSession(moving, targets),
      targets,
      delta: [0, 0, 0],
    };
    st.beginDrag();
    setActive("axis" in kind ? `a${kind.axis}` : `p${kind.plane.join("")}`);
    return true;
  };

  const update = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d || typing) return;
    const st = useStore.getState();
    const step = dragStep();
    const free = e.nativeEvent.altKey; // hold Alt (Option) to move without snapping
    const reach = Math.min(1.5, Math.max(1 / 32, SNAP_PX * worldPerPixel(camera, d.origin, height)));
    const delta: Vec3 = [0, 0, 0];
    let hit: SnapResult | null = null;
    const solve = (dir: THREE.Vector3, raw: number, base: Vec3): number => {
      const h = free ? null : d.session.along(toVec(dir), base, raw, reach, SNAP_BUDGET_MS);
      if (h) hit = h;
      return h ? roundSnap(h.s * 64, h.kind) : free ? Math.round(raw * 64) : snap(Math.round(raw * 64), step);
    };
    if ("axis" in d.kind) {
      const t = alongLine(e.ray, d.origin, d.dirs[0]);
      if (t === null) return;
      delta[d.kind.axis] = solve(d.dirs[0], t - (d.from as number), [0, 0, 0]);
    } else {
      const n = d.dirs[0].clone().cross(d.dirs[1]).normalize();
      const p = onPlane(e.ray, d.origin, n);
      if (!p) return;
      const off = p.sub(d.from as THREE.Vector3);
      const [a0, a1] = d.kind.plane;
      const r0 = off.dot(d.dirs[0]);
      const r1 = off.dot(d.dirs[1]);
      delta[a0] = solve(d.dirs[0], r0, [0, 0, 0]);
      const base = toVec(d.dirs[0].clone().multiplyScalar(delta[a0] / 64));
      delta[a1] = solve(d.dirs[1], r1, base);
    }
    d.delta = delta;
    st.dragUpdate(moveBy(d.start, d.frame, delta));
    setHint(hintText(hit, Math.hypot(...delta)) + (hit || free ? "" : stepNote()));
    showSnapTarget(hit, d.targets);
  };

  const finish = () => {
    drag.current?.session.dispose();
    drag.current = null;
    setActive(null);
    setHint(null);
    useStore.getState().endDrag();
  };

  // While dragging an arrow, typing a number switches to typing the distance.
  useEffect(() => {
    if (!active?.startsWith("a")) return;
    const key = (ev: KeyboardEvent) => {
      const d = drag.current;
      if (!d || !("axis" in d.kind) || !/^[0-9.\-]$/.test(ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation();
      setTyping({ initial: ev.key, axis: d.kind.axis });
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [active]);

  const typedDone = (v: Ticks | null) => {
    const d = drag.current;
    setTyping(null);
    if (!d || !("axis" in d.kind)) return finish();
    if (v === null) {
      d.session.dispose();
      drag.current = null;
      setActive(null);
      setHint(null);
      useStore.getState().cancelDrag();
      return;
    }
    const delta: Vec3 = [0, 0, 0];
    delta[d.kind.axis] = v;
    useStore.getState().dragUpdate(moveBy(d.start, d.frame, delta));
    finish();
  };

  const drags = {
    axes: [0, 1, 2].map((i) => {
      const a = i as Axis;
      return useDrag({ start: (e) => begin({ axis: a }, e), move: update, end: () => !typing && finish() });
    }),
    planes: ([[0, 2], [0, 1], [1, 2]] as [Axis, Axis][]).map((pl) =>
      useDrag({ start: (e) => begin({ plane: pl }, e), move: update, end: () => finish() }),
    ),
  };

  const d = drag.current;
  if (dragging && active === null && !typing) return null;
  return (
    <>
      {d && "axis" in d.kind && <GuideLine origin={d.origin} dir={d.dirs[0]} color={AXIS_COLORS[d.kind.axis]} />}
      <OnScreen follow={placeGizmo} quaternion={quat} scale={0.85}>
        {[0, 1, 2].map((i) => (
          <Arrow
            key={i}
            axis={i as Axis}
            hidden={active !== null && active !== `a${i}`}
            dragging={active === `a${i}`}
            bind={drags.axes[i].bind}
          />
        ))}
        {([[0, 2], [0, 1], [1, 2]] as [Axis, Axis][]).map((pl, k) => (
          <PlaneSquare
            key={pl.join("")}
            plane={pl}
            hidden={active !== null && active !== `p${pl.join("")}`}
            dragging={active === `p${pl.join("")}`}
            bind={drags.planes[k].bind}
          />
        ))}
        <mesh renderOrder={RENDER_ORDER + 2}>
          <sphereGeometry args={[3.2, 16, 12]} />
          <meshBasicMaterial {...flat} color="#ffffff" opacity={active ? 0 : 0.95} />
        </mesh>
        <mesh renderOrder={RENDER_ORDER + 1}>
          <sphereGeometry args={[4.4, 16, 12]} />
          <meshBasicMaterial {...flat} color="#1c2026" opacity={active ? 0 : 0.55} />
        </mesh>
        {(hint || typing) && (
          <Html position={[0, -26, 0]} center zIndexRange={[30, 20]} style={{ pointerEvents: typing ? "auto" : "none" }}>
            {typing ? (
              <TypedSize label="Move" value={0} initial={typing.initial} min={-inches(240)} max={inches(240)} onDone={typedDone} />
            ) : (
              <div className="snap-hint">
                {hint} <span className="hint-sub">type to enter</span>
              </div>
            )}
          </Html>
        )}
      </OnScreen>
    </>
  );
}

/** Points along the drag direction while dragging, so it's clear which way things will go. */
function GuideLine({ origin, dir, color }: { origin: THREE.Vector3; dir: THREE.Vector3; color: string }) {
  const pts = useMemo(() => [origin.clone().addScaledVector(dir, -2000), origin.clone().addScaledVector(dir, 2000)], [origin, dir]);
  return <Line points={pts} color={color} lineWidth={1} transparent opacity={0.55} depthTest={false} renderOrder={RENDER_ORDER - 1} dashed dashSize={1.2} gapSize={0.8} />;
}

/**
 * Turn the arrow group to point at the camera's side of the part, and fade it
 * out when it points almost straight at the camera (it can't be dragged well
 * then).
 */
function useFacing(mats: React.RefObject<(THREE.Material | null)[]>, base: () => number) {
  const ref = useRef<THREE.Group>(null);
  const camera = useThree((s) => s.camera);
  const dir = useMemo(() => new THREE.Vector3(), []);
  const toCam = useMemo(() => new THREE.Vector3(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const p = useMemo(() => new THREE.Vector3(), []);
  const sign = useRef(1);
  useFrame(() => {
    const g = ref.current;
    if (!g?.parent) return;
    g.parent.getWorldQuaternion(q);
    g.parent.getWorldPosition(p);
    // The arrow is built along +y in its parent.
    dir.set(0, 1, 0).applyQuaternion(q);
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) camera.getWorldDirection(toCam).negate();
    else toCam.copy(camera.position).sub(p).normalize();
    const c = dir.dot(toCam);
    // Flip only past a margin, so it doesn't flicker side to side.
    if (c < -0.15) sign.current = -1;
    else if (c > 0.15) sign.current = 1;
    g.scale.set(1, sign.current, 1);
    const fade = THREE.MathUtils.clamp((0.985 - Math.abs(c)) / 0.06, 0, 1);
    for (const m of mats.current ?? []) if (m) (m as THREE.MeshBasicMaterial).opacity = base() * fade;
  });
  return ref;
}

/** Rotation that turns +y onto an axis. */
const AXIS_TURN: Record<Axis, [number, number, number]> = { 0: [0, 0, -Math.PI / 2], 1: [0, 0, 0], 2: [Math.PI / 2, 0, 0] };

function Arrow({ axis, hidden, dragging, bind }: { axis: Axis; hidden: boolean; dragging: boolean; bind: ReturnType<typeof useDrag>["bind"] }) {
  const [hover, hoverBind] = useHover("grab");
  const hot = hover || dragging;
  const mats = useRef<(THREE.Material | null)[]>([]);
  const ref = useFacing(mats, () => (hidden ? 0 : 1));
  const color = dragging ? HOT : hot ? AXIS_HOVER[axis] : AXIS_COLORS[axis];
  const w = hot ? 1.9 : 1.3;
  return (
    <group rotation={AXIS_TURN[axis]}>
      <group ref={ref}>
        <mesh position={[0, 44, 0]} renderOrder={RENDER_ORDER}>
          <cylinderGeometry args={[w, w, 52, 12]} />
          <meshBasicMaterial ref={(m) => void (mats.current[0] = m)} {...flat} color={color} />
        </mesh>
        <mesh position={[0, 76, 0]} renderOrder={RENDER_ORDER}>
          <coneGeometry args={[hot ? 6.5 : 5.5, 15, 28]} />
          <meshBasicMaterial ref={(m) => void (mats.current[1] = m)} {...flat} color={color} />
        </mesh>
        {!hidden && (
          <mesh position={[0, 50, 0]} {...hoverBind} {...bind} userData={{ handle: true }}>
            <cylinderGeometry args={[9, 9, 64, 8]} />
            <HitMaterial />
          </mesh>
        )}
      </group>
    </group>
  );
}

function PlaneSquare({ plane, hidden, dragging, bind }: { plane: [Axis, Axis]; hidden: boolean; dragging: boolean; bind: ReturnType<typeof useDrag>["bind"] }) {
  const [hover, hoverBind] = useHover("move");
  const normal = ([0, 1, 2] as Axis[]).find((a) => !plane.includes(a))!;
  // A square sitting between the two arrows, in their plane.
  const pos: Vec3 = [0, 0, 0];
  pos[plane[0]] = 22;
  pos[plane[1]] = 22;
  const rot: [number, number, number] = normal === 0 ? [0, Math.PI / 2, 0] : normal === 1 ? [-Math.PI / 2, 0, 0] : [0, 0, 0];
  const color = dragging ? HOT : AXIS_COLORS[normal];
  if (hidden) return null;
  return (
    <group position={pos} rotation={rot}>
      <mesh renderOrder={RENDER_ORDER} {...hoverBind} {...bind} userData={{ handle: true }}>
        <planeGeometry args={[12, 12]} />
        <meshBasicMaterial {...flat} side={THREE.DoubleSide} color={color} opacity={hover || dragging ? 0.85 : 0.32} />
      </mesh>
    </group>
  );
}

/* ---------- Rotate ---------- */

/** Rings for turning the selection about its center, snapping to the angle step (hold Alt for any angle). */
export function RotateHandles() {
  const selection = useStore((s) => s.selection);
  const parts = useStore((s) => s.project.parts);
  const sel = parts.filter((p) => selection.includes(p.id));
  const box = unionBoxes(sel.map(partWorldBox));
  const c = box ? center(box) : ([0, 0, 0] as Vec3);
  const origin = useMemo(() => new THREE.Vector3(toInches(c[0]), toInches(c[1]), toInches(c[2])), [c[0], c[1], c[2]]);
  const drag = useRef<{ axis: Axis; parts: Part[]; pivot: Vec3; origin: THREE.Vector3; v0: THREE.Vector3; angle: number; last: number } | null>(null);
  const [active, setActive] = useState<Axis | null>(null);
  const [sweep, setSweep] = useState<{ start: number; angle: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const normalOf = (a: Axis) => fromVec(unit(a));
  const begin = (axis: Axis, e: ThreeEvent<PointerEvent>) => {
    const st = useStore.getState();
    const p = onPlane(e.ray, origin, normalOf(axis));
    if (!p) return false;
    const v0 = p.sub(origin);
    if (v0.lengthSq() < 1e-8) return false;
    drag.current = { axis, parts: st.project.parts.filter((x) => st.selection.includes(x.id)), pivot: c, origin: origin.clone(), v0, angle: 0, last: 0 };
    st.beginDrag();
    setActive(axis);
    setSweep({ start: ringAngle(axis, v0), angle: 0 });
    return true;
  };
  const update = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    const n = normalOf(d.axis);
    const p = onPlane(e.ray, d.origin, n);
    if (!p) return;
    const v = p.sub(d.origin);
    const a = Math.atan2(d.v0.clone().cross(v).dot(n), d.v0.dot(v));
    // Keep turning past half a turn without jumping back.
    let step = a - d.last;
    if (step > Math.PI) step -= 2 * Math.PI;
    if (step < -Math.PI) step += 2 * Math.PI;
    d.last = a;
    d.angle += step;
    const st = useStore.getState();
    let deg = THREE.MathUtils.radToDeg(d.angle);
    if (st.angleStep > 0 && !e.nativeEvent.altKey) deg = Math.round(deg / st.angleStep) * st.angleStep;
    deg = Math.round(deg * 100) / 100;
    setSweep((s) => (s ? { ...s, angle: THREE.MathUtils.degToRad(deg) } : s));
    setHint(`${Math.round(deg * 10) / 10}°`);
    const rotated = rotateParts(d.parts, qFromAxisAngle(unit(d.axis), deg), d.pivot);
    const byId = new Map(rotated.map((x) => [x.id, x]));
    st.dragUpdate((pr) => ({ ...pr, parts: pr.parts.map((x) => byId.get(x.id) ?? x) }));
  };
  const finish = () => {
    drag.current = null;
    setActive(null);
    setSweep(null);
    setHint(null);
    useStore.getState().endDrag();
  };
  const drags = [0, 1, 2].map((i) => useDrag({ start: (e) => begin(i as Axis, e), move: update, end: finish }));
  const dragging = useStore((s) => s.dragging);
  if (!box || (dragging && active === null)) return null;
  const at = drag.current?.origin ?? origin;
  return (
    <OnScreen position={at}>
      {[0, 1, 2].map((i) => (
        <Ring
          key={i}
          axis={i as Axis}
          hidden={active !== null && active !== i}
          dragging={active === i}
          sweep={active === i ? sweep : null}
          label={active === i ? hint : null}
          bind={drags[i].bind}
        />
      ))}
    </OnScreen>
  );
}

/** Rotation that lays a ring (made in the xy plane) square to an axis. */
// Each turn takes the ring's own +z onto the +axis, so angles in the ring run the same way as the drag.
const RING_TURN: Record<Axis, [number, number, number]> = { 0: [0, Math.PI / 2, 0], 1: [-Math.PI / 2, 0, 0], 2: [0, 0, 0] };

/** Angle of a vector within a ring's own plane (after RING_TURN), for drawing the swept wedge. */
function ringAngle(axis: Axis, v: THREE.Vector3): number {
  const inv = new THREE.Quaternion().setFromEuler(new THREE.Euler(...RING_TURN[axis])).invert();
  const l = v.clone().applyQuaternion(inv);
  return Math.atan2(l.y, l.x);
}

const RING_R = 62;

function Ring({
  axis,
  hidden,
  dragging,
  sweep,
  label,
  bind,
}: {
  axis: Axis;
  hidden: boolean;
  dragging: boolean;
  sweep: { start: number; angle: number } | null;
  label: string | null;
  bind: ReturnType<typeof useDrag>["bind"];
}) {
  const [hover, hoverBind] = useHover("grab");
  if (hidden) return null;
  const hot = hover || dragging;
  const color = dragging ? HOT : hot ? AXIS_HOVER[axis] : AXIS_COLORS[axis];
  // The wedge turns the other way for negative angles; Three's circles only go counter-clockwise.
  const spoke = (a: number) => [
    [0, 0, 0],
    [Math.cos(a) * RING_R, Math.sin(a) * RING_R, 0],
  ] as [number, number, number][];
  const wedge = sweep && (
    <>
      {Math.abs(sweep.angle) > 1e-4 && (
        <mesh renderOrder={RENDER_ORDER - 1} rotation={[0, 0, sweep.angle >= 0 ? sweep.start : sweep.start + sweep.angle]}>
          <circleGeometry args={[RING_R, 64, 0, Math.min(Math.abs(sweep.angle), Math.PI * 2)]} />
          <meshBasicMaterial {...flat} side={THREE.DoubleSide} color={HOT} opacity={0.38} />
        </mesh>
      )}
      <Line points={spoke(sweep.start)} color="#1c2026" lineWidth={1.25} transparent opacity={0.5} depthTest={false} renderOrder={RENDER_ORDER + 1} />
      <Line points={spoke(sweep.start + sweep.angle)} color={HOT} lineWidth={2.25} depthTest={false} renderOrder={RENDER_ORDER + 1} />
      {label && (
        // The angle rides just outside the ring, at the edge being turned.
        <Html
          position={[Math.cos(sweep.start + sweep.angle) * (RING_R + 26), Math.sin(sweep.start + sweep.angle) * (RING_R + 26), 0]}
          center
          zIndexRange={[30, 20]}
          style={{ pointerEvents: "none" }}
        >
          <div className="snap-hint">{label}</div>
        </Html>
      )}
    </>
  );
  return (
    <group rotation={RING_TURN[axis]}>
      <mesh renderOrder={RENDER_ORDER}>
        <torusGeometry args={[RING_R, hot ? 1.9 : 1.25, 8, 128]} />
        <meshBasicMaterial {...flat} color={color} opacity={0.95} />
      </mesh>
      {wedge}
      <mesh {...hoverBind} {...bind} userData={{ handle: true }}>
        <torusGeometry args={[RING_R, 8, 6, 64]} />
        <HitMaterial />
      </mesh>
    </group>
  );
}

/* ---------- Push and pull ---------- */

/**
 * Dots on the ends (length) and edges (width) of the selected part: drag to
 * push or pull that end, or click to type the size. Thickness is the stock's.
 */
export function ResizeHandles({ part }: { part: Part }) {
  const limits = partLimits(part);
  const box = partBox(part);
  const frame = partFrame(part);
  const frameQ = useMemo(() => new THREE.Quaternion(frame[0], frame[1], frame[2], frame[3]), [frame[0], frame[1], frame[2], frame[3]]);
  const handles: { localAxis: 0 | 2; end: 1 | -1 }[] = [
    { localAxis: 0, end: 1 },
    { localAxis: 0, end: -1 },
    { localAxis: 2, end: 1 },
    { localAxis: 2, end: -1 },
  ];
  const c = center(box);
  return (
    <group quaternion={frameQ}>
      {handles.map((h) => {
        const { axis, sign } = worldAxisOf(part.rot, h.localAxis);
        const atMax = sign * h.end > 0;
        const p = [...c] as Vec3;
        p[axis] = atMax ? box.max[axis] : box.min[axis];
        return (
          <PushPull
            key={`${h.localAxis}${h.end}`}
            part={part}
            axis={axis}
            atMax={atMax}
            localAxis={h.localAxis}
            localAtMax={h.end > 0}
            position={p.map(toInches) as Vec3}
            maxExtent={h.localAxis === 0 ? limits.length : limits.width}
          />
        );
      })}
    </group>
  );
}

function PushPull(props: { part: Part; axis: Axis; atMax: boolean; localAxis: 0 | 2; localAtMax: boolean; position: Vec3; maxExtent: number }) {
  const { part, axis, atMax, localAxis, localAtMax, position, maxExtent } = props;
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const [hover, hoverBind] = useHover("grab");
  const drag = useRef<{ part: Part; origin: THREE.Vector3; dir: THREE.Vector3; from: number; session: SnapSession; targets: SnapPart[] } | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  const dragging = useStore((s) => s.dragging);
  const extentNow = localAxis === 0 ? part.length : part.width;

  const clampExtent = (extent: Ticks) => Math.max(inches(1 / 4), Math.min(maxExtent, extent));
  /** The part with this end moved so the size is `extent`; the other end and every other cut stay put. */
  const resized = (p0: Part, extent: Ticks): Part => resizePart(p0, localAxis, localAtMax, clampExtent(extent));
  const apply = (p0: Part, extent: Ticks, live: boolean) => {
    const next = resized(p0, extent);
    const fn = (p: Project) => ({ ...p, parts: p.parts.map((x) => (x.id === p0.id ? next : x)) });
    if (live) useStore.getState().dragUpdate(fn);
    else useStore.getState().commit(fn);
    return localAxis === 0 ? next.length : next.width;
  };

  const dir = () => {
    const d = fromVec(unit(axis)).multiplyScalar(atMax ? 1 : -1);
    return d.applyQuaternion(new THREE.Quaternion(...partFrame(part)));
  };
  const worldPos = () => fromVec(position).applyQuaternion(new THREE.Quaternion(...partFrame(part)));

  const { bind, cancel } = useDrag({
    start: (e) => {
      const st = useStore.getState();
      const p0 = st.project.parts.find((x) => x.id === part.id);
      if (!p0) return false;
      const origin = worldPos();
      const d = dir();
      const from = alongLine(e.ray, origin, d);
      if (from === null) return false;
      const { moving, targets } = snapParts(st.project, new Set([p0.id]));
      const feats = moving[0]?.features ?? [];
      const dims = localSize(p0);
      const start0 = localAxis === 0 ? p0.length : p0.width;
      const session = new SnapSession(
        [{ part: p0, features: feats, keep: movingEnd(dims, feats, localAxis, localAtMax) }],
        targets,
        (s) => {
          const e = clampExtent(start0 + Math.round(s * 64));
          return worldSolid(resized(p0, e), resizeFeatures(feats, dims, localAxis, localAtMax, e));
        },
      );
      drag.current = { part: p0, origin, dir: d, from, session, targets };
      setTyping(null);
      setMine(true);
      st.beginDrag();
      return true;
    },
    move: (e) => {
      const d = drag.current;
      if (!d) return;
      const t = alongLine(e.ray, d.origin, d.dir);
      if (t === null) return;
      const raw = t - d.from;
      const start0 = localAxis === 0 ? d.part.length : d.part.width;
      const reach = Math.min(1.5, Math.max(1 / 32, SNAP_PX * worldPerPixel(camera, d.origin, height)));
      const hit = e.nativeEvent.altKey ? null : d.session.along(toVec(d.dir), [0, 0, 0], raw, reach, SNAP_BUDGET_MS);
      showSnapTarget(hit, d.targets);
      let extent: Ticks;
      if (hit) extent = start0 + roundSnap(hit.s * 64, hit.kind);
      else {
        // Snap the face itself to the grid.
        const face0 = atMax ? partBox(d.part).max[axis] : partBox(d.part).min[axis];
        const face = snap(face0 + Math.round(raw * 64) * (atMax ? 1 : -1), e.nativeEvent.altKey ? 1 : dragStep());
        extent = start0 + (face - face0) * (atMax ? 1 : -1);
      }
      const got = apply(d.part, extent, true);
      setLabel(hit ? `${hit.label} · ${formatLength(got)}` : formatLength(got) + (e.nativeEvent.altKey ? "" : stepNote()));
    },
    end: (clicked) => {
      drag.current?.session.dispose();
      drag.current = null;
      setLabel(null);
      setMine(false);
      useStore.getState().endDrag();
      if (clicked) setTyping("");
    },
  });

  // While dragging, typing a number switches to typing the size.
  useEffect(() => {
    if (!label) return;
    const key = (ev: KeyboardEvent) => {
      if (!/^[0-9.]$/.test(ev.key) || !drag.current) return;
      ev.preventDefault();
      ev.stopPropagation();
      drag.current.session.dispose();
      drag.current = null;
      cancel();
      setLabel(null);
      setMine(false);
      useStore.getState().cancelDrag();
      setTyping(ev.key);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [label, cancel]);

  const out: Vec3 = [0, 0, 0];
  out[axis] = atMax ? 1 : -1;
  const hot = hover || mine;
  // Other handles step aside while one is dragged.
  if (dragging && !mine) return null;
  return (
    <group position={position}>
      <OnScreen>
        <group>
          <Line points={[[0, 0, 0], out.map((x) => x * 14) as Vec3]} color={hot ? HOT : "#1c2026"} lineWidth={1.5} transparent opacity={hot ? 1 : 0.55} depthTest={false} renderOrder={RENDER_ORDER} />
          <Billboard position={out.map((x) => x * 20) as Vec3}>
            <mesh renderOrder={RENDER_ORDER + 1} scale={hot ? 1.3 : 1}>
              <circleGeometry args={[4.6, 32]} />
              <meshBasicMaterial {...flat} color={hot ? HOT : "#ffffff"} />
            </mesh>
            <mesh renderOrder={RENDER_ORDER} scale={hot ? 1.3 : 1}>
              <ringGeometry args={[4.4, 6.4, 40]} />
              <meshBasicMaterial {...flat} color={hot ? "#ffffff" : localAxis === 0 ? "#2b6fd6" : "#22945c"} />
            </mesh>
            <mesh {...hoverBind} {...bind} userData={{ handle: true }}>
              <circleGeometry args={[12, 16]} />
              <HitMaterial />
            </mesh>
          </Billboard>
          {label && (
            <Html center style={{ pointerEvents: "none" }} position={out.map((x) => x * 46) as Vec3} zIndexRange={[30, 20]}>
              <div className="snap-hint">
                {label} <span className="hint-sub">type to enter</span>
              </div>
            </Html>
          )}
          {typing !== null && (
            <Html center position={out.map((x) => x * 52) as Vec3} zIndexRange={[30, 20]}>
              <TypedSize
                label={localAxis === 0 ? "Length" : "Width"}
                value={extentNow}
                initial={typing}
                min={inches(1 / 4)}
                max={maxExtent}
                onDone={(v) => {
                  setTyping(null);
                  const p0 = useStore.getState().project.parts.find((x) => x.id === part.id);
                  if (p0 && v !== null && v !== extentNow) apply(p0, v, false);
                }}
              />
            </Html>
          )}
        </group>
      </OnScreen>
    </group>
  );
}

/* ---------- Corners ---------- */

/** A line the pointer stays this many pixels from is left as it was while dragging a corner. */
const STICK_PX = 9;

const fmtDeg = (a: number) => `${Math.abs(a) % 1 ? Math.abs(a).toFixed(1) : Math.abs(a)}°`;

function cornerLabel(face: LongFace, r: CornerResult): string | null {
  const parts: string[] = [];
  if (r.endAngle !== null) parts.push(`${face.startsWith("face") ? "Miter" : "Bevel"} ${fmtDeg(r.endAngle)}`);
  if (r.taperAngle !== null) parts.push(`Taper ${fmtDeg(r.taperAngle)}`);
  return parts.length ? parts.join(" · ") : null;
}

/** World direction (unit) of a part's outward face normal. */
function worldNormal(p: Part, face: LongFace): THREE.Vector3 {
  const n = faceNormal(face);
  const a = localToWorld(p, [0, 0, 0]);
  const b = localToWorld(p, [n[0] * 64, n[1] * 64, n[2] * 64]);
  return new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
}

const toWorldInches = (p: Part, v: Vec3) => fromVec(localToWorld(p, v).map(toInches) as Vec3);

/**
 * Squares on the corners of the long face turned most toward you. Drag one
 * along its side to angle the end (a miter, or a bevel seen from an edge),
 * across to taper the side, or anywhere for both. Shift snaps to common
 * angles; click one to type the end's angle.
 */
export function CornerHandles({ part }: { part: Part }) {
  const camera = useThree((s) => s.camera);
  const project = useStore((s) => s.project);
  const [face, setFace] = useState<LongFace | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const normals = useMemo(() => Object.fromEntries(LONG_FACES.map((f) => [f, worldNormal(part, f)])) as Record<LongFace, THREE.Vector3>, [part]);
  const middle = useMemo(() => worldCenter(part), [part]);
  const faceNow = useRef(face);
  faceNow.current = face;
  const activeNow = useRef(active);
  activeNow.current = active;

  // Follow the camera: show the corners of the long face that looks biggest on screen, with a little
  // give so it doesn't flicker. A board lying flat shows its top; turn to look at an edge for bevels.
  const view = useMemo(() => new THREE.Vector3(), []);
  const [L, T, W] = localSize(part);
  useFrame(() => {
    if (activeNow.current) return;
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) camera.getWorldDirection(view).negate();
    else view.copy(camera.position).sub(middle).normalize();
    const seen = (f: LongFace) => {
      const d = normals[f].dot(view);
      // Faces seen nearly side-on are too squashed to grab corners on.
      return d < 0.25 ? 0 : d * L * (f.startsWith("face") ? W : T);
    };
    let best: LongFace | null = null;
    let bestSeen = 0;
    for (const f of LONG_FACES) {
      const a = seen(f);
      if (a > bestSeen) {
        best = f;
        bestSeen = a;
      }
    }
    const cur = faceNow.current;
    if (cur && best !== cur && seen(cur) > bestSeen * 0.8) return;
    if (best !== cur) setFace(best);
  });

  const byId = useMemo(() => new Map(project.parts.map((p) => [p.id, p])), [project.parts]);
  if (!face) return null;
  // An end shaped by a joint (a mitered frame corner) is the joint's to change.
  const jointEnds = new Set(
    partFeatures(part, project.joints, byId)
      .filter((f): f is EndCut => f.type === "end-cut" && f.id.startsWith("joint:"))
      .map((f) => f.end),
  );
  const corners = faceCorners(localSize(part), part.features ?? [], face).filter((c) => !jointEnds.has(c.ref.end));
  return (
    <>
      {corners.map((c) => {
        const key = `${c.ref.end}-${c.ref.side}`;
        return <CornerDot key={key} id={key} part={part} corner={c.ref} point={c.point} active={active} setActive={setActive} />;
      })}
    </>
  );
}

interface CornerDrag {
  p0: Part;
  feats: Feature[];
  origin: THREE.Vector3;
  normal: THREE.Vector3;
  last: [number, number] | null;
  result: CornerResult | null;
  lines: { end: [THREE.Vector3, THREE.Vector3]; side: [THREE.Vector3, THREE.Vector3] };
}

function CornerDot(props: {
  id: string;
  part: Part;
  corner: CornerRef;
  point: Vec3;
  active: string | null;
  setActive: (id: string | null) => void;
}) {
  const { id, part, corner, point, active, setActive } = props;
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const [hover, hoverBind] = useHover("grab");
  const drag = useRef<CornerDrag | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [locks, setLocks] = useState<{ end: boolean; side: boolean }>({ end: false, side: false });
  const [typing, setTyping] = useState<string | null>(null);
  const dragging = useStore((s) => s.dragging);
  const mine = active === id;
  const across = acrossAxis(corner.face);
  const maxLength = partLimits(part).length;
  const newFeatureId = () => newId("cut");

  /** Reshape for the pointer at `t` (part coordinates of the drag's start). */
  const solve = (t: [number, number], shift: boolean, alt: boolean) => {
    const d = drag.current;
    if (!d) return;
    const st = useStore.getState();
    const ticksPerPx = worldPerPixel(camera, d.origin, height) * 64;
    const r = dragCorner(localSize(d.p0), d.feats, corner, t, {
      snapAngles: shift,
      stick: STICK_PX * ticksPerPx,
      step: alt ? 1 : dragStep(),
      newId: newFeatureId,
    });
    // Past what can be cut: stay at the last shape that could.
    if (!r || r.length > maxLength) return;
    d.result = r;
    const next = applyCorner(d.p0, r);
    st.dragUpdate((p) => ({ ...p, parts: p.parts.map((x) => (x.id === next.id ? next : x)) }));
    setLabel(cornerLabel(corner.face, r));
    setLocks({ end: r.endAngle === null, side: r.taperAngle === null });
  };

  const target = (e: ThreeEvent<PointerEvent>): [number, number] | null => {
    const d = drag.current;
    if (!d) return null;
    const hit = onPlane(e.ray, d.origin, d.normal);
    if (!hit) return null;
    const l = worldToLocal(d.p0, [hit.x * 64, hit.y * 64, hit.z * 64]);
    return [l[0], l[across]];
  };

  const { bind, cancel } = useDrag({
    start: () => {
      const st = useStore.getState();
      const p0 = st.project.parts.find((x) => x.id === part.id);
      if (!p0) return false;
      const feats = p0.features ?? [];
      const dims = localSize(p0);
      const at = cornerPoint(dims, feats, corner);
      const ln = cornerLines(dims, feats, corner);
      const w = (v: Vec3) => toWorldInches(p0, v);
      // Guides: the end carried a little past both corners, the side along the whole part and a bit beyond.
      const [q, c] = [w(ln.end[0]), w(ln.end[1])];
      const endSpan = c.clone().sub(q);
      const inward = w(ln.side[1]).sub(c).normalize();
      const lines: CornerDrag["lines"] = {
        end: [q.clone().addScaledVector(endSpan, -0.6), c.clone().addScaledVector(endSpan, 0.6)],
        side: [c.clone().addScaledVector(inward, -2), c.clone().addScaledVector(inward, toInches(p0.length) + 1)],
      };
      drag.current = {
        p0,
        feats,
        origin: w(at),
        normal: worldNormal(p0, corner.face),
        last: null,
        result: null,
        lines,
      };
      setTyping(null);
      setActive(id);
      st.beginDrag();
      return true;
    },
    move: (e) => {
      const t = target(e);
      if (!t || !drag.current) return;
      drag.current.last = t;
      solve(t, e.nativeEvent.shiftKey, e.nativeEvent.altKey);
    },
    end: (clicked) => {
      drag.current = null;
      setActive(null);
      setLabel(null);
      useStore.getState().endDrag();
      if (clicked) setTyping("");
    },
  });

  // Shift snaps (or lets go) at once, without waiting for the pointer to move; a number switches to typing the angle.
  useEffect(() => {
    if (!mine) return;
    const key = (ev: KeyboardEvent) => {
      const d = drag.current;
      if (!d) return;
      if (ev.key === "Shift") {
        if (d.last) solve(d.last, ev.type === "keydown", ev.altKey);
        return;
      }
      if (ev.type !== "keydown" || !/^[0-9.]$/.test(ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation();
      drag.current = null;
      cancel();
      setActive(null);
      setLabel(null);
      useStore.getState().cancelDrag();
      setTyping(ev.key);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
    };
  }, [mine, cancel]);

  const typedDone = (angle: number | null) => {
    setTyping(null);
    if (angle === null) return;
    const st = useStore.getState();
    const p0 = st.project.parts.find((x) => x.id === part.id);
    if (!p0) return;
    const r = cornerAtAngle(localSize(p0), p0.features ?? [], corner, angle, newFeatureId);
    if (!r || r.length > maxLength) return;
    const next = applyCorner(p0, r);
    st.commit((p) => ({ ...p, parts: p.parts.map((x) => (x.id === next.id ? next : x)) }));
  };

  // Other handles step aside while one is dragged.
  if (dragging && !mine) return null;
  if (active && !mine) return null;
  const hot = hover || mine;
  const d = drag.current;
  const pos = toWorldInches(part, point);
  return (
    <>
      {mine && d && (
        <>
          <GuideSegment points={d.lines.end} hot={locks.end} />
          <GuideSegment points={d.lines.side} hot={locks.side} />
        </>
      )}
      <group position={pos}>
        <OnScreen>
          <Billboard>
            <mesh renderOrder={RENDER_ORDER + 1} scale={hot ? 1.25 : 1}>
              <planeGeometry args={[7, 7]} />
              <meshBasicMaterial {...flat} color={hot ? HOT : "#ffffff"} />
            </mesh>
            <mesh renderOrder={RENDER_ORDER} scale={hot ? 1.25 : 1}>
              <planeGeometry args={[10, 10]} />
              <meshBasicMaterial {...flat} color={hot ? "#ffffff" : "#1c2026"} opacity={hot ? 1 : 0.8} />
            </mesh>
            <mesh {...hoverBind} {...bind} userData={{ handle: true }}>
              <circleGeometry args={[11, 16]} />
              <HitMaterial />
            </mesh>
          </Billboard>
          {label && (
            <Html center style={{ pointerEvents: "none" }} position={[0, 30, 0]} zIndexRange={[30, 20]}>
              <div className="snap-hint">
                {label} <span className="hint-sub">{locks.end && locks.side ? "" : "⇧ common angles · type an angle"}</span>
              </div>
            </Html>
          )}
          {typing !== null && (
            <Html center position={[0, 34, 0]} zIndexRange={[30, 20]}>
              <TypedAngle label={corner.face.startsWith("face") ? "Miter" : "Bevel"} initial={typing} onDone={typedDone} />
            </Html>
          )}
        </OnScreen>
      </group>
    </>
  );
}

/** One of the lines that met at a dragged corner; bright while the drag keeps to it. */
function GuideSegment({ points, hot }: { points: [THREE.Vector3, THREE.Vector3]; hot: boolean }) {
  return (
    <Line
      points={points}
      color={hot ? HOT : "#1c2026"}
      lineWidth={hot ? 1.5 : 1}
      transparent
      opacity={hot ? 0.9 : 0.35}
      depthTest={false}
      renderOrder={RENDER_ORDER - 1}
      dashed
      dashSize={0.6}
      gapSize={0.45}
    />
  );
}

/** The little box for typing an end's angle at a corner. */
function TypedAngle({ label, initial, onDone }: { label: string; initial: string; onDone: (deg: number | null) => void }) {
  const [text, setText] = useState(initial);
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = (v: number | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  const apply = () => {
    const v = parseFloat(text.replace(/°/g, ""));
    if (!Number.isFinite(v) || v < 0 || v > MAX_END_ANGLE) {
      setBad(true);
      return false;
    }
    finish(v);
    return true;
  };
  return (
    <div className="drag-input" onPointerDown={(e) => e.stopPropagation()}>
      {label}
      <input
        ref={ref}
        className={bad ? "bad angle" : "angle"}
        value={text}
        aria-label={`${label} angle in degrees`}
        placeholder="45"
        inputMode="decimal"
        spellCheck={false}
        title={bad ? `Enter an angle from 0° to ${MAX_END_ANGLE}°` : "Degrees off square. Enter to apply, Esc to cancel"}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") apply();
          if (e.key === "Escape") finish(null);
        }}
        onBlur={() => {
          if (!apply()) finish(null);
        }}
      />
      <span className="unit">°</span>
    </div>
  );
}

/** The little box for typing a size or distance at a handle. Formulas with named sizes work too. */
export function TypedSize({
  label,
  value,
  initial,
  min,
  max,
  onDone,
}: {
  label: string;
  value: Ticks;
  initial: string;
  min: Ticks;
  max: Ticks;
  onDone: (v: Ticks | null) => void;
}) {
  const [text, setText] = useState(initial || formatLength(value));
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (!initial) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, [initial]);
  const finish = (v: Ticks | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  const apply = () => {
    let v = parseLength(text);
    if (v === null) {
      try {
        v = evaluateTicks(text.replace(/^=\s*/, ""), useStore.getState().project.params);
      } catch {
        v = null;
      }
    }
    if (v === null || v < min || v > max) {
      setBad(true);
      return false;
    }
    finish(v);
    return true;
  };
  return (
    <div className="drag-input" onPointerDown={(e) => e.stopPropagation()}>
      {label}
      <input
        ref={ref}
        className={bad ? "bad" : ""}
        value={text}
        aria-label={label}
        spellCheck={false}
        title={bad ? `Enter a length from ${formatLength(min)} to ${formatLength(max)}` : "Enter to apply, Esc to cancel"}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") apply();
          if (e.key === "Escape") finish(null);
        }}
        onBlur={() => {
          if (!apply()) finish(null);
        }}
      />
    </div>
  );
}
