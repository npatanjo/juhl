import { GizmoHelper, GizmoViewport, Grid, Html, OrbitControls, OrthographicCamera, PerspectiveCamera, TransformControls } from "@react-three/drei";
import { Canvas, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { getStock } from "../core/catalog";
import { center, size, snapToFaces, unionBoxes, worldAxisOf, type Axis, type Box, type Vec3 } from "../core/geometry";
import { getScrew } from "../core/hardware";
import { screwPlacements } from "../core/joints";
import { partBox, partSize, sizeLimits, type Part } from "../core/model";
import { formatLength, inches, snap, toInches } from "../core/units";
import { useStore } from "../store";
import { PartMesh } from "./PartMesh";

/** Faces within this distance pull together while moving or resizing. */
const FACE_SNAP = inches(3 / 8);

export function Scene() {
  const select = useStore((s) => s.select);
  const view = useStore((s) => s.view);
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      onPointerMissed={(e) => {
        if (e.type === "click" && !e.shiftKey) select(null);
      }}
      gl={{ preserveDrawingBuffer: true, antialias: true }}
    >
      <color attach="background" args={["#eef0f3"]} />
      <PerspectiveCamera makeDefault={view === "3d"} position={[60, 50, 80]} fov={40} near={0.5} far={5000} />
      <OrthographicCamera makeDefault={view !== "3d"} position={[0, 200, 0]} zoom={6} near={-5000} far={5000} />
      <hemisphereLight args={["#ffffff", "#b9a88f", 0.9]} />
      <directionalLight
        position={[80, 140, 60]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-150}
        shadow-camera-right={150}
        shadow-camera-top={150}
        shadow-camera-bottom={-150}
        shadow-bias={-0.0005}
      />
      <directionalLight position={[-60, 40, -80]} intensity={0.4} />
      <Floor />
      <Parts />
      <Screws />
      <ViewController />
      <DebugHook />
      <OrbitControls makeDefault enableRotate={view === "3d"} enableDamping={false} />
      <GizmoHelper alignment="bottom-right" margin={[70, 70]}>
        <GizmoViewport labelColor="white" axisHeadScale={0.9} />
      </GizmoHelper>
    </Canvas>
  );
}

function Floor() {
  return (
    <group>
      <Grid
        args={[600, 600]}
        cellSize={1}
        cellThickness={0.5}
        cellColor="#c9ced6"
        sectionSize={12}
        sectionThickness={1}
        sectionColor="#9aa3b0"
        fadeDistance={500}
        fadeStrength={1.5}
        infiniteGrid
        position={[0, -0.01, 0]}
      />
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[2000, 2000]} />
        <shadowMaterial opacity={0.18} />
      </mesh>
    </group>
  );
}

/** Moves the camera when a view button is pressed, framing the whole design. */
function ViewController() {
  const view = useStore((s) => s.view);
  const nonce = useStore((s) => s.viewNonce);
  const { camera, controls, size: viewport } = useThree() as any;
  useEffect(() => {
    const parts = useStore.getState().project.parts;
    const box: Box = unionBoxes(parts.map(partBox)) ?? { min: [0, 0, 0], max: [inches(36), inches(30), inches(18)] };
    const c = center(box).map(toInches);
    const s = size(box).map(toInches);
    const radius = Math.max(12, Math.hypot(s[0], s[1], s[2]) / 2);
    const target = new THREE.Vector3(c[0], c[1], c[2]);
    const dir =
      view === "top"
        ? new THREE.Vector3(0, 1, 0.0001)
        : view === "front"
          ? new THREE.Vector3(0, 0, 1)
          : view === "side"
            ? new THREE.Vector3(1, 0, 0)
            : new THREE.Vector3(0.75, 0.6, 1).normalize();
    if (camera instanceof THREE.PerspectiveCamera) {
      const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15;
      camera.position.copy(target.clone().add(dir.multiplyScalar(dist)));
    } else if (camera instanceof THREE.OrthographicCamera) {
      camera.position.copy(target.clone().add(dir.multiplyScalar(1000)));
      const [w, h] =
        view === "top" ? [s[0], s[2]] : view === "front" ? [s[0], s[1]] : view === "side" ? [s[2], s[1]] : [s[0], s[1]];
      camera.zoom = Math.min(viewport.width / Math.max(w, 12), viewport.height / Math.max(h, 12)) * 0.75;
    }
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.copy(target);
      controls.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, nonce, camera, controls]);
  return null;
}

function Parts() {
  const parts = useStore((s) => s.project.parts);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const [primaryObj, setPrimaryObj] = useState<THREE.Group | null>(null);
  const primaryId = selection[selection.length - 1];

  const onSelect = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 4) return; // it was an orbit drag, not a click
    select(id, e.shiftKey || e.metaKey || e.ctrlKey);
  };

  const primary = parts.find((p) => p.id === primaryId);
  return (
    <>
      {parts.map((p) => (
        <PartMesh
          key={p.id}
          ref={p.id === primaryId ? setPrimaryObj : undefined}
          part={p}
          selected={selection.includes(p.id)}
          primary={p.id === primaryId}
          onSelect={onSelect(p.id)}
        />
      ))}
      {primary && primaryObj && <MoveGizmo object={primaryObj} primary={primary} />}
      {primary && selection.length === 1 && <ResizeHandles part={primary} />}
      {primary && <DimensionLabel part={primary} />}
    </>
  );
}

/** Arrow gizmo that moves the selection, snapping to fractions and other parts' faces. */
function MoveGizmo({ object, primary }: { object: THREE.Group; primary: Part }) {
  const start = useRef<{ pos: Map<string, Vec3>; others: Box[]; primary: Part } | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const onDown = () => {
    const st = useStore.getState();
    const sel = new Set(st.selection);
    start.current = {
      pos: new Map(st.project.parts.filter((p) => sel.has(p.id)).map((p) => [p.id, [...p.pos] as Vec3])),
      others: st.project.parts.filter((p) => !sel.has(p.id)).map(partBox),
      primary: st.project.parts.find((p) => p.id === primary.id)!,
    };
    st.beginDrag();
  };
  const onChange = () => {
    const s0 = start.current;
    if (!s0) return;
    const st = useStore.getState();
    const step = st.project.settings.snap;
    const sz = partSize(s0.primary);
    const rawMin: Vec3 = [0, 1, 2].map((i) => Math.round(object.position.getComponent(i) * 64 - sz[i] / 2)) as Vec3;
    // Whole selection as one box, so any selected part can snap to a face.
    const startMin = s0.pos.get(s0.primary.id)!;
    const selBoxes = st.project.parts.filter((p) => s0.pos.has(p.id)).map((p) => {
      const b = partBox({ ...p, pos: s0.pos.get(p.id)! });
      return b;
    });
    const group = unionBoxes(selBoxes)!;
    const groupOffset = [0, 1, 2].map((i) => group.min[i] - startMin[i]);
    const gSize = size(group);
    const gMin: Vec3 = [0, 1, 2].map((i) => rawMin[i] + groupOffset[i]) as Vec3;
    const faces = snapToFaces(gMin, gSize, s0.others, FACE_SNAP);
    const newMin: Vec3 = [0, 1, 2].map((i) =>
      faces.snapped[i] ? faces.min[i] - groupOffset[i] : snap(rawMin[i], step),
    ) as Vec3;
    const delta = [0, 1, 2].map((i) => newMin[i] - startMin[i]);
    object.position.set(...(newMin.map((v, i) => toInches(v + sz[i] / 2)) as [number, number, number]));
    setHint(faces.snapped.some(Boolean) ? "On face" : null);
    st.dragUpdate((p) => ({
      ...p,
      parts: p.parts.map((x) => {
        const p0 = s0.pos.get(x.id);
        return p0 ? { ...x, pos: [p0[0] + delta[0], p0[1] + delta[1], p0[2] + delta[2]] as Vec3 } : x;
      }),
    }));
  };
  const onUp = () => {
    start.current = null;
    setHint(null);
    useStore.getState().endDrag();
  };
  return (
    <>
      <TransformControls
        object={object}
        mode="translate"
        size={0.8}
        onMouseDown={onDown}
        onObjectChange={onChange}
        onMouseUp={onUp}
      />
      {hint && (
        <Html position={object.position} center style={{ pointerEvents: "none" }}>
          <div className="snap-hint">{hint}</div>
        </Html>
      )}
    </>
  );
}

/**
 * Push/pull handles on the ends (length) and sides (width) of the selected
 * part, as in SketchUp. Thickness is fixed by the stock.
 */
function ResizeHandles({ part }: { part: Part }) {
  const stock = getStock(part.stockId);
  const box = partBox(part);
  const handles: { localAxis: Axis; end: 1 | -1 }[] = [
    { localAxis: 0, end: 1 },
    { localAxis: 0, end: -1 },
    { localAxis: 2, end: 1 },
    { localAxis: 2, end: -1 },
  ];
  return (
    <>
      {handles.map((h) => {
        const { axis, sign } = worldAxisOf(part.rot, h.localAxis);
        const atMax = sign * h.end > 0;
        const c = center(box);
        const p = [...c] as Vec3;
        p[axis] = atMax ? box.max[axis] : box.min[axis];
        return (
          <ResizeHandle
            key={`${h.localAxis}${h.end}`}
            part={part}
            axis={axis}
            atMax={atMax}
            localAxis={h.localAxis}
            position={p.map(toInches) as Vec3}
            maxExtent={h.localAxis === 0 ? sizeLimits(stock).length : sizeLimits(stock).width}
          />
        );
      })}
    </>
  );
}

function ResizeHandle(props: {
  part: Part;
  axis: Axis;
  atMax: boolean;
  localAxis: Axis;
  position: Vec3;
  maxExtent: number;
}) {
  const { part, axis, atMax, localAxis, position, maxExtent } = props;
  const { camera, controls, raycaster } = useThree() as any;
  const [hover, setHover] = useState(false);
  const drag = useRef<{ box: Box; others: Box[] } | null>(null);
  const [label, setLabel] = useState<string | null>(null);

  const axisDir = useMemo(() => {
    const v = new THREE.Vector3();
    v.setComponent(axis, 1);
    return v;
  }, [axis]);

  // Closest point on the handle's axis line to the mouse ray.
  const hitOnAxis = (e: ThreeEvent<PointerEvent>): number => {
    raycaster.setFromCamera(e.pointer, camera);
    const ray: THREE.Ray = raycaster.ray;
    const p0 = new THREE.Vector3(...position);
    const w0 = p0.clone().sub(ray.origin);
    const a = axisDir.dot(axisDir);
    const b = axisDir.dot(ray.direction);
    const c = ray.direction.dot(ray.direction);
    const d = axisDir.dot(w0);
    const e2 = ray.direction.dot(w0);
    const den = a * c - b * b;
    const t = Math.abs(den) < 1e-6 ? 0 : (b * e2 - c * d) / den;
    return p0.getComponent(axis) + t;
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    (e.target as any).setPointerCapture(e.pointerId);
    if (controls) controls.enabled = false;
    const st = useStore.getState();
    drag.current = { box: partBox(part), others: st.project.parts.filter((p) => p.id !== part.id).map(partBox) };
    st.beginDrag();
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    const st = useStore.getState();
    const { box, others } = drag.current;
    const raw = Math.round(hitOnAxis(e) * 64);
    // face snapping for the moving face, else fraction snapping
    let face = snap(raw, st.project.settings.snap);
    let best = FACE_SNAP + 1;
    for (const o of others)
      for (const f of [o.min[axis], o.max[axis]])
        if (Math.abs(f - raw) < best) {
          best = Math.abs(f - raw);
          face = f;
        }
    const fixed = atMax ? box.min[axis] : box.max[axis];
    let extent = atMax ? face - fixed : fixed - face;
    extent = Math.max(inches(1 / 4), Math.min(maxExtent, extent));
    const pos = [...box.min] as Vec3;
    if (!atMax) pos[axis] = fixed - extent;
    const patch = localAxis === 0 ? { length: extent } : { width: extent };
    setLabel(formatLength(extent));
    st.dragUpdate((p) => ({ ...p, parts: p.parts.map((x) => (x.id === part.id ? { ...x, ...patch, pos } : x)) }));
  };
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    (e.target as any).releasePointerCapture?.(e.pointerId);
    drag.current = null;
    setLabel(null);
    if (controls) controls.enabled = true;
    useStore.getState().endDrag();
  };

  const rot = useMemo(() => {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axisDir.clone().multiplyScalar(atMax ? 1 : -1));
    return q;
  }, [axisDir, atMax]);

  return (
    <group position={position}>
      <mesh
        quaternion={rot}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = "grab";
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = "";
        }}
        userData={{ handle: true }}
      >
        <coneGeometry args={[0.9, 2.2, 16]} />
        <meshBasicMaterial color={hover || label ? "#ff7a00" : localAxis === 0 ? "#2f6fdf" : "#2aa76a"} depthTest={false} transparent opacity={0.9} />
      </mesh>
      {label && (
        <Html center style={{ pointerEvents: "none" }} position={[0, 3, 0]}>
          <div className="snap-hint">{label}</div>
        </Html>
      )}
    </group>
  );
}

function DimensionLabel({ part }: { part: Part }) {
  const dragging = useStore((s) => s.dragging);
  const stock = getStock(part.stockId);
  const box = partBox(part);
  const c = center(box).map(toInches);
  const top = toInches(box.max[1]);
  if (dragging) return null;
  return (
    <Html position={[c[0], top + 2, c[2]]} center style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
      <div className="dim-label">
        <b>{part.name}</b> · {formatLength(part.length)} × {formatLength(part.width)} × {formatLength(stock.thickness)}
      </div>
    </Html>
  );
}

function Screws() {
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const selectJoint = useStore((s) => s.selectJoint);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const up = new THREE.Vector3(0, 1, 0);
  return (
    <group>
      {joints.map((j) => {
        const a = byId.get(j.a);
        const b = byId.get(j.b);
        if (!a || !b) return null;
        const screw = getScrew(j.screwId);
        const r = (0.06 + 0.013 * screw.gauge) / 2;
        const selected = selectedJoint === j.id;
        return screwPlacements(j, a, b).map((s, i) => {
          const len = toInches(s.length);
          const dir = new THREE.Vector3(...s.dir);
          const head = new THREE.Vector3(...s.head.map(toInches));
          const mid = head.clone().add(dir.clone().multiplyScalar(len / 2));
          const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
          return (
            <group key={`${j.id}-${i}`} position={mid} quaternion={q}>
              <mesh
                onClick={(e) => {
                  e.stopPropagation();
                  selectJoint(j.id);
                }}
              >
                <cylinderGeometry args={[r * 0.4, r, len, 10]} />
                <meshStandardMaterial
                  color={selected ? "#ff7a00" : s.pocket ? "#6b5a2a" : "#8a8f98"}
                  metalness={0.7}
                  roughness={0.35}
                  depthTest={false}
                  transparent
                  opacity={0.95}
                />
              </mesh>
              <mesh position={[0, -len / 2, 0]}>
                <cylinderGeometry args={[r * 2.2, r * 2.2, 0.06, 16]} />
                <meshStandardMaterial color={selected ? "#ff7a00" : "#6d727a"} metalness={0.7} roughness={0.35} depthTest={false} transparent />
              </mesh>
            </group>
          );
        });
      })}
    </group>
  );
}

/** With ?debug in the URL, exposes helpers that automated UI tests use. */
function DebugHook() {
  const { camera, gl } = useThree();
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("debug")) return;
    const w = window as any;
    w.__furnature = {
      store: useStore,
      toScreen: (x: number, y: number, z: number) => {
        const v = new THREE.Vector3(x, y, z).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
    };
  }, [camera, gl]);
  return null;
}
