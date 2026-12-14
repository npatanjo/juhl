import {
  AccumulativeShadows,
  Environment,
  GizmoHelper,
  GizmoViewport,
  Grid,
  Html,
  Lightformer,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
  RandomizedLight,
  TransformControls,
} from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { getStock } from "../core/catalog";
import { faceFromNormal, type Feature } from "../core/features";
import { qrot, qSame, type Quat } from "../core/frame";
import { center, size, snapToFaces, unionBoxes, worldAxisOf, type Axis, type Box, type Vec3 } from "../core/geometry";
import { partFeatures, screwPlacements } from "../core/joints";
import { buildCutList } from "../core/plan";
import { partBox, partFrame, partSize, partWorldBox, sizeLimits, type Part, type Project } from "../core/model";
import { evaluateTicks } from "../core/params";
import { formatLength, inches, parseLength, snap, toInches, type Ticks } from "../core/units";
import { rotateParts, translateParts, useStore } from "../store";
import { frameQuaternion, PartMesh } from "./PartMesh";

/** Faces within this distance pull together while moving or resizing. */
const FACE_SNAP = inches(3 / 8);

/** Camera and canvas, shared with the box-select overlay outside the canvas. */
export const viewRef: { camera: THREE.Camera | null; canvas: HTMLCanvasElement | null; controls: { enabled: boolean } | null } = {
  camera: null,
  canvas: null,
  controls: null,
};

export function Scene() {
  const select = useStore((s) => s.select);
  const view = useStore((s) => s.view);
  const renderMode = useStore((s) => s.renderMode);
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      onPointerMissed={(e) => {
        if (e.type === "click" && !e.shiftKey && !useStore.getState().measuring) select(null);
      }}
      gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true }}
    >
      {renderMode && <color attach="background" args={["#f3efe9"]} />}
      <PerspectiveCamera makeDefault={view === "3d"} position={[60, 50, 80]} fov={40} near={0.5} far={5000} />
      <OrthographicCamera makeDefault={view !== "3d"} position={[0, 200, 0]} zoom={6} near={-5000} far={5000} />
      {renderMode ? <RenderLighting /> : <WorkLighting />}
      {!renderMode && <Floor />}
      <Parts />
      <Screws />
      <PartLabels />
      <MeasureTool />
      <ViewController />
      <SectionPlane />
      <ViewBridge />
      <OrbitControls makeDefault enableRotate={view === "3d"} enableDamping dampingFactor={0.14} rotateSpeed={0.8} zoomSpeed={0.9} />
      {!renderMode && (
        <GizmoHelper alignment="bottom-right" margin={[70, 70]}>
          <GizmoViewport labelColor="white" axisHeadScale={0.9} />
        </GizmoHelper>
      )}
    </Canvas>
  );
}

function WorkLighting() {
  return (
    <>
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
    </>
  );
}

/** Softer, more photographic light: a studio environment and soft contact shadows. Works offline. */
function RenderLighting() {
  const parts = useStore((s) => s.project.parts);
  const box = unionBoxes(parts.filter((p) => !p.hidden).map(partWorldBox)) ?? { min: [0, 0, 0], max: [inches(36), inches(30), inches(18)] };
  const c = center(box).map(toInches);
  const s = size(box).map(toInches);
  const radius = Math.max(24, Math.hypot(s[0], s[2]));
  const key = parts.map((p) => `${p.id}${p.pos.join()}${p.length}${p.width}${p.rot.join()}${p.frame?.join() ?? ""}${p.hidden ? 1 : 0}`).join("|");
  return (
    <>
      <ambientLight intensity={0.25} />
      <directionalLight position={[c[0] + 60, 120, c[2] + 80]} intensity={1.1} />
      <Environment resolution={256} background={false}>
        <Lightformer form="rect" intensity={2.2} position={[0, 60, 0]} rotation-x={Math.PI / 2} scale={[120, 120, 1]} />
        <Lightformer form="rect" intensity={1.2} position={[-80, 30, 40]} rotation-y={Math.PI / 2} scale={[60, 40, 1]} color="#fff3e2" />
        <Lightformer form="rect" intensity={0.9} position={[80, 30, -40]} rotation-y={-Math.PI / 2} scale={[60, 40, 1]} color="#e8f0ff" />
        <Lightformer form="ring" intensity={0.8} position={[0, 20, 100]} scale={30} />
      </Environment>
      <AccumulativeShadows
        key={key}
        temporal
        frames={60}
        alphaTest={0.75}
        opacity={0.75}
        scale={radius * 3}
        position={[c[0], 0.01, c[2]]}
        color="#3d2b1c"
      >
        <RandomizedLight amount={8} radius={radius / 2} ambient={0.5} intensity={1} position={[c[0] + 40, 120, c[2] + 60]} bias={0.001} />
      </AccumulativeShadows>
    </>
  );
}

function Floor() {
  return (
    <group>
      <Grid
        args={[600, 600]}
        cellSize={1}
        cellThickness={0.5}
        cellColor="#d3d8de"
        sectionSize={12}
        sectionThickness={1}
        sectionColor="#adb5c0"
        fadeDistance={420}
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

/** Moves the camera when a view button is pressed, framing the design, with a short eased glide. */
function ViewController() {
  const view = useStore((s) => s.view);
  const nonce = useStore((s) => s.viewNonce);
  const { camera, controls, size: viewport } = useThree() as any;
  const anim = useRef<{
    camera: THREE.Camera;
    p0: THREE.Vector3;
    p1: THREE.Vector3;
    t0v: THREE.Vector3;
    t1v: THREE.Vector3;
    z0: number;
    z1: number;
    start: number;
  } | null>(null);
  const lastCamera = useRef<THREE.Camera | null>(null);

  useEffect(() => {
    const st = useStore.getState();
    const sel = st.selection.length ? st.project.parts.filter((p) => st.selection.includes(p.id)) : [];
    const parts = (sel.length && st.isolated ? sel : st.project.parts).filter((p) => !p.hidden);
    const box: Box = unionBoxes(parts.map(partWorldBox)) ?? { min: [0, 0, 0], max: [inches(36), inches(30), inches(18)] };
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
    let pos: THREE.Vector3;
    let zoom = (camera as THREE.OrthographicCamera).zoom ?? 1;
    if (camera instanceof THREE.PerspectiveCamera) {
      const dist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.3;
      pos = target.clone().add(dir.multiplyScalar(dist));
    } else {
      pos = target.clone().add(dir.multiplyScalar(1000));
      const [w, h] =
        view === "top" ? [s[0], s[2]] : view === "front" ? [s[0], s[1]] : view === "side" ? [s[2], s[1]] : [s[0], s[1]];
      zoom = Math.min(viewport.width / Math.max(w, 12), viewport.height / Math.max(h, 12)) * 0.68;
    }
    const sameCamera = lastCamera.current === camera;
    lastCamera.current = camera;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!sameCamera || reduced || !controls) {
      // A different camera (3D <-> flat views) jumps straight there.
      anim.current = null;
      camera.position.copy(pos);
      if (camera instanceof THREE.OrthographicCamera) camera.zoom = zoom;
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      if (controls) {
        controls.target.copy(target);
        controls.update();
      }
      return;
    }
    anim.current = {
      camera,
      p0: camera.position.clone(),
      p1: pos,
      t0v: controls.target.clone(),
      t1v: target,
      z0: (camera as THREE.OrthographicCamera).zoom ?? 1,
      z1: zoom,
      start: performance.now(),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, nonce, camera, controls]);

  // Grabbing the view stops the glide.
  useEffect(() => {
    if (!controls) return;
    const stop = () => (anim.current = null);
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener("start", stop);
  }, [controls]);

  useFrame(() => {
    const a = anim.current;
    if (!a || a.camera !== camera || !controls) return;
    const t = Math.min(1, (performance.now() - a.start) / 420);
    const k = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(a.p0, a.p1, k);
    controls.target.lerpVectors(a.t0v, a.t1v, k);
    if (camera instanceof THREE.OrthographicCamera) camera.zoom = a.z0 + (a.z1 - a.z0) * k;
    camera.up.set(0, 1, 0);
    camera.lookAt(controls.target);
    camera.updateProjectionMatrix();
    controls.update();
    if (t >= 1) anim.current = null;
  });
  return null;
}

/** Section view: clip everything past a plane, and show the plane faintly. */
function SectionPlane() {
  const section = useStore((s) => s.section);
  const parts = useStore((s) => s.project.parts);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!section) {
      gl.clippingPlanes = [];
      return;
    }
    const n = new THREE.Vector3();
    n.setComponent(section.axis, section.flip ? 1 : -1);
    const at = toInches(section.at);
    gl.clippingPlanes = [new THREE.Plane(n, section.flip ? -at : at)];
    return () => {
      gl.clippingPlanes = [];
    };
  }, [section, gl]);
  const box = useMemo(() => unionBoxes(parts.filter((p) => !p.hidden).map(partWorldBox)), [parts]);
  if (!section || !box) return null;
  const s = size(box).map(toInches);
  const c = center(box).map(toInches) as Vec3;
  const pad = 2;
  const dims: [number, number, number] = [s[0] + pad * 2, s[1] + pad * 2, s[2] + pad * 2];
  dims[section.axis] = 0.01;
  const pos = [...c] as Vec3;
  pos[section.axis] = toInches(section.at) + (section.flip ? 0.02 : -0.02);
  return (
    <mesh position={pos} renderOrder={3}>
      <boxGeometry args={dims} />
      <meshBasicMaterial color="#e0772e" transparent opacity={0.07} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Parts() {
  const project = useStore((s) => s.project);
  const { parts, joints } = project;
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const xray = useStore((s) => s.xray);
  const isolated = useStore((s) => s.isolated);
  const renderMode = useStore((s) => s.renderMode);
  const selectedFeature = useStore((s) => s.selectedFeature);
  const pickedFace = useStore((s) => s.pickedFace);
  const hoverFace = useStore((s) => s.hoverFace);
  const gizmo = useStore((s) => s.gizmo);
  const [primaryObj, setPrimaryObj] = useState<THREE.Group | null>(null);
  const primaryId = selection[selection.length - 1];
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);

  const onSelect = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 4) return; // it was an orbit drag, not a click
    const st = useStore.getState();
    if (st.measuring) return;
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    // Double-click a part in a closed assembly: open the assembly and pick that part.
    const part = st.project.parts.find((p) => p.id === id);
    if (e.nativeEvent.detail >= 2 && part?.group && st.openGroup !== part.group && !additive) {
      st.selectMany([id]);
      st.setViewOption({ openGroup: part.group, pickedFace: null });
      return;
    }
    // Clicking the part that's already selected picks the face that was clicked (for adding cuts).
    if (!additive && st.selection.length === 1 && st.selection[0] === id && e.face) {
      const n = e.face.normal;
      st.setViewOption({ pickedFace: { partId: id, face: faceFromNormal([n.x, n.y, n.z]) } });
      return;
    }
    select(id, additive);
  };

  const visible = parts.filter((p) => !p.hidden && (!isolated || isolated.includes(p.id)));
  const primary = visible.find((p) => p.id === primaryId);
  const showHandles = !renderMode;
  return (
    <>
      {visible.map((p) => {
        const features = partFeatures(p, joints, byId);
        const isPrimary = p.id === primaryId;
        const highlight =
          selectedFeature?.partId === p.id ? features.filter((f) => f.id === selectedFeature.featureId) : undefined;
        const face = hoverFace?.partId === p.id ? hoverFace.face : pickedFace?.partId === p.id && isPrimary ? pickedFace.face : null;
        return (
          <PartMesh
            key={p.id}
            ref={isPrimary ? setPrimaryObj : undefined}
            part={p}
            features={features}
            selected={selection.includes(p.id)}
            primary={isPrimary}
            xray={xray}
            render={renderMode}
            highlight={highlight as Feature[] | undefined}
            face={showHandles ? face : null}
            onSelect={onSelect(p.id)}
          />
        );
      })}
      {showHandles && primary && primaryObj && gizmo === "move" && <MoveGizmo object={primaryObj} primary={primary} />}
      {showHandles && primary && gizmo === "rotate" && <RotateGizmo />}
      {showHandles && primary && selection.length === 1 && gizmo === "move" && <ResizeHandles part={primary} />}
      {showHandles && primary && <DimensionLabel part={primary} />}
    </>
  );
}

/** Arrow gizmo that moves the selection, snapping to fractions and other parts' faces. */
function MoveGizmo({ object, primary }: { object: THREE.Group; primary: Part }) {
  const start = useRef<{ parts: Map<string, Part>; others: Box[]; primary: Part } | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const onDown = () => {
    const st = useStore.getState();
    const sel = new Set(st.selection);
    const prim = st.project.parts.find((p) => p.id === primary.id)!;
    const f = partFrame(prim);
    start.current = {
      parts: new Map(st.project.parts.filter((p) => sel.has(p.id)).map((p) => [p.id, p])),
      // Only parts square to the same frame can line up face to face.
      others: st.project.parts.filter((p) => !sel.has(p.id) && !p.hidden && qSame(partFrame(p), f, 1e-9)).map(partBox),
      primary: prim,
    };
    st.beginDrag();
  };
  const onChange = () => {
    const s0 = start.current;
    if (!s0) return;
    const st = useStore.getState();
    const step = st.project.settings.snap;
    const f = partFrame(s0.primary);
    const sz = partSize(s0.primary);
    // The handle moves the part's center within its frame.
    const rawMin: Vec3 = [0, 1, 2].map((i) => Math.round(object.position.getComponent(i) * 64 - sz[i] / 2)) as Vec3;
    const startMin = s0.primary.pos;
    const sameFrame = [...s0.parts.values()].filter((p) => qSame(partFrame(p), f, 1e-9));
    const group = unionBoxes(sameFrame.map(partBox))!;
    const groupOffset = [0, 1, 2].map((i) => group.min[i] - startMin[i]);
    const gMin: Vec3 = [0, 1, 2].map((i) => rawMin[i] + groupOffset[i]) as Vec3;
    const faces = snapToFaces(gMin, size(group), s0.others, FACE_SNAP);
    const newMin: Vec3 = [0, 1, 2].map((i) => (faces.snapped[i] ? faces.min[i] - groupOffset[i] : snap(rawMin[i], step))) as Vec3;
    const delta: Vec3 = [0, 1, 2].map((i) => newMin[i] - startMin[i]) as Vec3;
    object.position.set(...(newMin.map((v, i) => toInches(v + sz[i] / 2)) as [number, number, number]));
    setHint(faces.snapped.some(Boolean) ? "On face" : formatLength(Math.hypot(...delta)));
    const worldDelta = qrot(f, delta);
    st.dragUpdate((p) => ({
      ...p,
      parts: p.parts.map((x) => {
        const p0 = s0.parts.get(x.id);
        if (!p0) return x;
        if (qSame(partFrame(p0), f, 1e-9)) return { ...p0, pos: [p0.pos[0] + delta[0], p0.pos[1] + delta[1], p0.pos[2] + delta[2]] as Vec3 };
        return translateParts([p0], worldDelta)[0];
      }),
    }));
  };
  const onUp = () => {
    start.current = null;
    setHint(null);
    useStore.getState().endDrag();
  };
  const hintPos = useMemo(() => new THREE.Vector3(), []);
  object.getWorldPosition(hintPos);
  return (
    <>
      <TransformControls
        object={object}
        mode="translate"
        space="local"
        size={0.8}
        onMouseDown={onDown}
        onObjectChange={onChange}
        onMouseUp={onUp}
      />
      {hint && (
        <Html position={hintPos} center style={{ pointerEvents: "none" }}>
          <div className="snap-hint">{hint}</div>
        </Html>
      )}
    </>
  );
}

/** Rings that turn the selection to any angle about its center, snapping to the angle step. */
function RotateGizmo() {
  const selection = useStore((s) => s.selection);
  const parts = useStore((s) => s.project.parts);
  const angleStep = useStore((s) => s.angleStep);
  const pivotObj = useMemo(() => new THREE.Object3D(), []);
  const start = useRef<{ parts: Part[]; pivot: Vec3 } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const sel = parts.filter((p) => selection.includes(p.id));
  const box = unionBoxes(sel.map(partWorldBox));
  const c = box ? center(box) : ([0, 0, 0] as Vec3);
  useEffect(() => {
    if (!start.current) {
      pivotObj.position.set(toInches(c[0]), toInches(c[1]), toInches(c[2]));
      pivotObj.quaternion.identity();
    }
  });
  const { scene } = useThree();
  useEffect(() => {
    scene.add(pivotObj);
    return () => {
      scene.remove(pivotObj);
    };
  }, [scene, pivotObj]);
  if (!box) return null;
  const onDown = () => {
    const st = useStore.getState();
    start.current = { parts: st.project.parts.filter((p) => st.selection.includes(p.id)), pivot: c };
    pivotObj.quaternion.identity();
    st.beginDrag();
  };
  const onChange = () => {
    const s0 = start.current;
    if (!s0) return;
    const q = pivotObj.quaternion;
    const qq: Quat = [q.x, q.y, q.z, q.w];
    const deg = (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
    setHint(`${Math.round(deg * 10) / 10}°`);
    const rotated = rotateParts(s0.parts, qq, s0.pivot);
    const byId = new Map(rotated.map((p) => [p.id, p]));
    useStore.getState().dragUpdate((p) => ({ ...p, parts: p.parts.map((x) => byId.get(x.id) ?? x) }));
  };
  const onUp = () => {
    start.current = null;
    setHint(null);
    pivotObj.quaternion.identity();
    useStore.getState().endDrag();
  };
  return (
    <>
      <TransformControls
        object={pivotObj}
        mode="rotate"
        space="world"
        size={0.9}
        rotationSnap={angleStep > 0 ? THREE.MathUtils.degToRad(angleStep) : null}
        onMouseDown={onDown}
        onObjectChange={onChange}
        onMouseUp={onUp}
      />
      {hint && (
        <Html position={pivotObj.position} center style={{ pointerEvents: "none" }}>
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
  const frameQ = useMemo(() => frameQuaternion(part), [part.frame]);
  const handles: { localAxis: Axis; end: 1 | -1 }[] = [
    { localAxis: 0, end: 1 },
    { localAxis: 0, end: -1 },
    { localAxis: 2, end: 1 },
    { localAxis: 2, end: -1 },
  ];
  return (
    <group quaternion={frameQ}>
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
    </group>
  );
}

function ResizeHandle(props: { part: Part; axis: Axis; atMax: boolean; localAxis: Axis; position: Vec3; maxExtent: number }) {
  const { part, axis, atMax, localAxis, position, maxExtent } = props;
  const { camera, controls, raycaster } = useThree() as any;
  const [hover, setHover] = useState(false);
  const drag = useRef<{ box: Box; others: Box[]; moved: boolean; x: number; y: number } | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  /** Typing a size: open after a click on the handle, or when a digit is typed mid-drag. */
  const [typing, setTyping] = useState<string | null>(null);
  const extentNow = localAxis === 0 ? part.length : part.width;

  /** Set the size along this handle, keeping the opposite face where it is. */
  const resizeTo = (extent: Ticks, live: boolean) => {
    const box = drag.current?.box ?? partBox(part);
    const fixed = atMax ? box.min[axis] : box.max[axis];
    const e = Math.max(inches(1 / 4), Math.min(maxExtent, extent));
    const pos = [...box.min] as Vec3;
    if (!atMax) pos[axis] = fixed - e;
    const patch = localAxis === 0 ? { length: e } : { width: e };
    const fn = (p: Project) => ({ ...p, parts: p.parts.map((x) => (x.id === part.id ? { ...x, ...patch, pos } : x)) });
    if (live) useStore.getState().dragUpdate(fn);
    else useStore.getState().commit(fn);
    return e;
  };

  // While dragging, typing a number switches to typing the size.
  useEffect(() => {
    if (!label) return;
    const key = (ev: KeyboardEvent) => {
      if (!/^[0-9.]$/.test(ev.key) || !drag.current) return;
      ev.preventDefault();
      ev.stopPropagation();
      drag.current = null;
      setLabel(null);
      if (controls) controls.enabled = true;
      useStore.getState().endDrag();
      setTyping(ev.key);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [label, controls]);

  const axisDir = useMemo(() => {
    const v = new THREE.Vector3();
    v.setComponent(axis, 1);
    return v;
  }, [axis]);

  // Closest point on the handle's axis line to the mouse ray, in the part's frame.
  const hitOnAxis = (e: ThreeEvent<PointerEvent>): number => {
    raycaster.setFromCamera(e.pointer, camera);
    const inv = frameQuaternion(part).invert();
    const origin = raycaster.ray.origin.clone().applyQuaternion(inv);
    const direction = raycaster.ray.direction.clone().applyQuaternion(inv);
    const p0 = new THREE.Vector3(...position);
    const w0 = p0.clone().sub(origin);
    const a = axisDir.dot(axisDir);
    const b = axisDir.dot(direction);
    const c = direction.dot(direction);
    const d = axisDir.dot(w0);
    const e2 = direction.dot(w0);
    const den = a * c - b * b;
    const t = Math.abs(den) < 1e-6 ? 0 : (b * e2 - c * d) / den;
    return p0.getComponent(axis) + t;
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    (e.target as any).setPointerCapture(e.pointerId);
    if (controls) controls.enabled = false;
    const st = useStore.getState();
    const f = partFrame(part);
    drag.current = {
      box: partBox(part),
      others: st.project.parts.filter((p) => p.id !== part.id && !p.hidden && qSame(partFrame(p), f, 1e-9)).map(partBox),
      moved: false,
      x: e.nativeEvent.clientX,
      y: e.nativeEvent.clientY,
    };
    setTyping(null);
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
    const extent = atMax ? face - fixed : fixed - face;
    if (!drag.current.moved && Math.hypot(e.nativeEvent.clientX - drag.current.x, e.nativeEvent.clientY - drag.current.y) < 4) return;
    drag.current.moved = true;
    setLabel(formatLength(resizeTo(extent, true)));
  };
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    (e.target as any).releasePointerCapture?.(e.pointerId);
    const clicked = !drag.current.moved;
    drag.current = null;
    setLabel(null);
    if (controls) controls.enabled = true;
    useStore.getState().endDrag();
    // A click without dragging: type the size instead.
    if (clicked) setTyping("");
  };

  const rot = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axisDir.clone().multiplyScalar(atMax ? 1 : -1)),
    [axisDir, atMax],
  );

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
        <meshBasicMaterial
          color={hover || label ? "#ff7a00" : localAxis === 0 ? "#2f6fdf" : "#2aa76a"}
          depthTest={false}
          transparent
          opacity={0.9}
        />
      </mesh>
      {label && (
        <Html center style={{ pointerEvents: "none" }} position={[0, 3, 0]}>
          <div className="snap-hint">
            {label} <span className="hint-sub">type to enter</span>
          </div>
        </Html>
      )}
      {typing !== null && (
        <Html center position={[0, 3.4, 0]} zIndexRange={[30, 20]}>
          <TypedSize
            label={localAxis === 0 ? "Length" : "Width"}
            value={extentNow}
            initial={typing}
            max={maxExtent}
            onDone={(v) => {
              setTyping(null);
              if (v !== null && v !== extentNow) resizeTo(v, false);
            }}
          />
        </Html>
      )}
    </group>
  );
}

/** The little box for typing a size at a handle (push and pull by numbers). */
function TypedSize({ label, value, initial, max, onDone }: { label: string; value: Ticks; initial: string; max: Ticks; onDone: (v: Ticks | null) => void }) {
  const [text, setText] = useState(initial || formatLength(value));
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (!initial) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, [initial]);
  const apply = () => {
    let v = parseLength(text);
    if (v === null) {
      try {
        v = evaluateTicks(text.replace(/^=\s*/, ""), useStore.getState().project.params);
      } catch {
        v = null;
      }
    }
    if (v === null || v < inches(1 / 4) || v > max) {
      setBad(true);
      return false;
    }
    onDone(v);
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
        title={bad ? `Enter a length up to ${formatLength(max)}` : "Enter to apply, Esc to cancel"}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") apply();
          if (e.key === "Escape") onDone(null);
        }}
        onBlur={() => {
          if (!apply()) onDone(null);
        }}
      />
    </div>
  );
}

/** Cut list letters floating on each part (the same letters as the plan). */
function PartLabels() {
  const show = useStore((s) => s.showLabels);
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const tools = useStore((s) => s.tools);
  const isolated = useStore((s) => s.isolated);
  const dragging = useStore((s) => s.dragging);
  const labels = useMemo(() => {
    if (!show) return null;
    const m = new Map<string, string>();
    for (const g of buildCutList(parts, tools, joints)) for (const p of g.parts) m.set(p.id, g.label);
    return m;
  }, [show, parts, joints, tools]);
  if (!labels || dragging) return null;
  return (
    <group>
      {parts
        .filter((p) => !p.hidden && (!isolated || isolated.includes(p.id)))
        .map((p) => {
          const c = center(partWorldBox(p)).map(toInches) as Vec3;
          return (
            <Html key={p.id} position={c} center style={{ pointerEvents: "none" }} zIndexRange={[9, 0]}>
              <div className="part-tag" title={p.name}>
                {labels.get(p.id)}
              </div>
            </Html>
          );
        })}
    </group>
  );
}

function DimensionLabel({ part }: { part: Part }) {
  const dragging = useStore((s) => s.dragging);
  const selection = useStore((s) => s.selection);
  const parts = useStore((s) => s.project.parts);
  const assemblies = useStore((s) => s.project.assemblies);
  const stock = getStock(part.stockId);
  if (dragging) return null;
  const many = selection.length > 1 ? parts.filter((p) => selection.includes(p.id)) : null;
  const box = many ? unionBoxes(many.map(partWorldBox))! : partWorldBox(part);
  const c = center(box).map(toInches);
  const top = toInches(box.max[1]);
  let text: ReactNode;
  if (many) {
    const sz = size(box).map((x) => formatLength(Math.round(x)));
    const g = many[0].group && many.every((p) => p.group === many[0].group) ? assemblies?.find((a) => a.id === many[0].group) : undefined;
    text = (
      <>
        <b>{g ? g.name : `${many.length} parts`}</b> · {sz[0]} W × {sz[1]} H × {sz[2]} D
      </>
    );
  } else
    text = (
      <>
        <b>{part.name}</b> · {formatLength(part.length)} × {formatLength(part.width)} × {formatLength(stock.thickness)}
      </>
    );
  return (
    <Html position={[c[0], top + 2, c[2]]} center style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
      <div className="dim-label">{text}</div>
    </Html>
  );
}

function Screws() {
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const selectJoint = useStore((s) => s.selectJoint);
  const isolated = useStore((s) => s.isolated);
  const renderMode = useStore((s) => s.renderMode);
  const xray = useStore((s) => s.xray);
  const selection = useStore((s) => s.selection);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const up = new THREE.Vector3(0, 1, 0);
  if (renderMode) return null;
  const shown = (p: Part | undefined) => p && !p.hidden && (!isolated || isolated.includes(p.id));
  return (
    <group>
      {joints.map((j) => {
        const a = byId.get(j.a);
        const b = byId.get(j.b);
        if (!a || !b || !shown(a) || !shown(b)) return null;
        const selected = selectedJoint === j.id;
        // Screws show through the wood only when you're looking at them: the joint or one of its parts is
        // selected, or X-ray is on. Otherwise only the heads show, like the real thing.
        const through = selected || xray || (selection.length === 1 && (selection[0] === a.id || selection[0] === b.id));
        return screwPlacements(j, a, b).map((s, i) => {
          const len = toInches(s.length);
          const r = toInches(s.diameter) / 2;
          const dir = new THREE.Vector3(...s.dir);
          const head = new THREE.Vector3(...s.head.map(toInches));
          const mid = head.clone().add(dir.clone().multiplyScalar(len / 2));
          const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
          const color = selected ? "#e0772e" : s.dowel ? "#d9b98a" : s.pocket ? "#6b5a2a" : "#8a8f98";
          return (
            <group key={`${j.id}-${i}`} position={mid} quaternion={q}>
              <mesh
                onClick={(e) => {
                  e.stopPropagation();
                  selectJoint(j.id);
                }}
              >
                <cylinderGeometry args={[s.dowel ? r : r * 0.4, r, len, 10]} />
                <meshStandardMaterial color={color} metalness={s.dowel ? 0 : 0.7} roughness={s.dowel ? 0.8 : 0.35} depthTest={!through} transparent opacity={0.95} />
              </mesh>
              {!s.dowel && (
                <mesh position={[0, -len / 2, 0]}>
                  <cylinderGeometry args={[r * 2.2, r * 2.2, 0.06, 16]} />
                  <meshStandardMaterial color={selected ? "#e0772e" : "#6d727a"} metalness={0.7} roughness={0.35} depthTest={!through} transparent />
                </mesh>
              )}
            </group>
          );
        });
      })}
    </group>
  );
}

/**
 * Tape measure: click two points on parts. Points snap to the corners of the
 * part's box when close.
 */
function MeasureTool() {
  const measuring = useStore((s) => s.measuring);
  const parts = useStore((s) => s.project.parts);
  const [pts, setPts] = useState<THREE.Vector3[]>([]);
  const { gl, camera, scene, raycaster, pointer } = useThree();
  useEffect(() => {
    if (!measuring) {
      setPts([]);
      return;
    }
    const onClick = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(scene.children, true).filter((h) => h.object.userData?.partId && (h.object as THREE.Mesh).isMesh);
      if (!hits.length) return;
      const h = hits[0];
      const part = parts.find((p) => p.id === h.object.userData.partId);
      let p = h.point.clone();
      if (part) {
        // Snap to the nearest box corner within 3/4".
        const box = partWorldBox(part);
        let best = 0.75;
        for (const x of [box.min[0], box.max[0]])
          for (const y of [box.min[1], box.max[1]])
            for (const z of [box.min[2], box.max[2]]) {
              const v = new THREE.Vector3(toInches(x), toInches(y), toInches(z));
              const d = v.distanceTo(h.point);
              if (d < best) {
                best = d;
                p = v;
              }
            }
      }
      setPts((old) => (old.length >= 2 ? [p] : [...old, p]));
    };
    const el = gl.domElement;
    let down = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) onClick(e);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
    };
  }, [measuring, gl, camera, scene, raycaster, pointer, parts]);
  if (!measuring || !pts.length) return null;
  const [a, b] = pts;
  const line = b ? new THREE.BufferGeometry().setFromPoints([a, b]) : null;
  const d = b ? b.clone().sub(a) : null;
  const t = (n: number) => formatLength(Math.round(Math.abs(n) * 64));
  return (
    <group>
      {[a, b].filter(Boolean).map((p, i) => (
        <mesh key={i} position={p}>
          <sphereGeometry args={[0.35, 12, 12]} />
          <meshBasicMaterial color="#d63a1e" depthTest={false} />
        </mesh>
      ))}
      {line && (
        <lineSegments geometry={line} renderOrder={10}>
          <lineBasicMaterial color="#d63a1e" depthTest={false} />
        </lineSegments>
      )}
      {d && (
        <Html position={a.clone().add(b!).multiplyScalar(0.5)} center style={{ pointerEvents: "none" }}>
          <div className="measure-label">
            <b>{t(d.length())}</b>
            <span>
              x {t(d.x)} · y {t(d.y)} · z {t(d.z)}
            </span>
          </div>
        </Html>
      )}
    </group>
  );
}

/** Shares the camera with code outside the canvas, and exposes test helpers with ?debug. */
function ViewBridge() {
  const { camera, gl, controls } = useThree() as any;
  useEffect(() => {
    viewRef.camera = camera;
    viewRef.canvas = gl.domElement;
    viewRef.controls = controls;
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
  }, [camera, gl, controls]);
  return null;
}

/** Project a world point (ticks) to client pixels. */
export function projectToScreen(p: Vec3): { x: number; y: number } | null {
  const { camera, canvas } = viewRef;
  if (!camera || !canvas) return null;
  const v = new THREE.Vector3(toInches(p[0]), toInches(p[1]), toInches(p[2])).project(camera);
  const r = canvas.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}
