import {
  AccumulativeShadows,
  Environment,
  GizmoHelper,
  GizmoViewcube,
  Grid,
  Html,
  Lightformer,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
  RandomizedLight,
} from "@react-three/drei";
import { Canvas, events as pointerEvents, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { logLine } from "../io/log";
import { getStock } from "../core/catalog";
import { faceFromNormal, featuresKey, type FaceId, type Feature } from "../core/features";
import { center, size, unionBoxes, type Box, type Vec3 } from "../core/geometry";
import { partFeatures, screwPlacements } from "../core/joints";
import { partLabels } from "../core/plan";
import { isMade, localSize, localToWorld, partWorldBox, worldToLocal, type BoardPart, type Joint, type Part } from "../core/model";
import { faceAt, worldSolid, type FacePick } from "../core/snapping";
import { formatLength, inches, toInches } from "../core/units";
import { useStore } from "../store";
import { TEMPLATES, templateDefaults } from "../core/templates";
import { EXAMPLES } from "../examples";
import { CornerHandles, MoveHandles, ResizeHandles, RotateHandles, SnapWarmup } from "./Handles";
import { PartMesh, useShapesReady } from "./PartMesh";
import { DirectDrag, grabHandler, pressSelected } from "./DirectDrag";
import { FaceTools } from "./FaceTools";
import { pointHover, PointTools } from "./PointTools";
import { isPlaceTool, isSketchTool } from "../core/partEdit";
import { EdgeRoundHandles } from "./EdgeHandles";
import { hasShapeDots, ShapeDots } from "./ShapeDots";
import { BuildMarkers } from "./BuildMarkers";
import { Navigation } from "./Navigation";
import { VIEW_COLORS } from "../ui/theme";

/** Camera and canvas, shared with the box-select overlay outside the canvas. */
export const viewRef: { camera: THREE.Camera | null; canvas: HTMLCanvasElement | null; controls: { enabled: boolean } | null; scene: THREE.Scene | null; pressHits: () => number } = {
  camera: null,
  canvas: null,
  controls: null,
  scene: null,
  /** How many parts or handles the last press landed on (0: empty space). */
  pressHits: () => 0,
};

/** The part under a screen point, if any (for Space: zoom to it). */
export function partAtScreen(x: number, y: number): string | null {
  const { camera, canvas, scene } = viewRef;
  if (!camera || !canvas || !scene) return null;
  const r = canvas.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
  for (const hit of ray.intersectObjects(scene.children, true)) {
    if (!(hit.object as THREE.Mesh).isMesh || !hit.object.visible) continue;
    let o: THREE.Object3D | null = hit.object;
    while (o && !o.userData?.partId) o = o.parent;
    if (o) return o.userData.partId as string;
  }
  return null;
}

/** Pointer events with drawn-on-top handles (dots, edge grabs) ahead of the parts behind them. */
const handlesFirst: typeof pointerEvents = (store) => ({
  ...pointerEvents(store),
  filter: (items) => {
    const isHandle = (i: THREE.Intersection) => !!i.object.userData?.handle;
    return items.some(isHandle) ? [...items.filter(isHandle), ...items.filter((i) => !isHandle(i))] : items;
  },
});

export function Scene() {
  const select = useStore((s) => s.select);
  const view = useStore((s) => s.view);
  const renderMode = useStore((s) => s.renderMode);
  const theme = useStore((s) => s.theme);
  return (
    <Canvas
      // Draw only when something changes (moving the view, editing), not 60 times a second while idle.
      // The photo render accumulates soft shadows over many frames, so it keeps drawing.
      frameloop={renderMode ? "always" : "demand"}
      events={handlesFirst}
      shadows
      dpr={[1, 2]}
      onPointerMissed={(e) => {
        const st = useStore.getState();
        if (e.type !== "click" || e.shiftKey || st.measuring) return;
        // In the part editor the part stays selected; a click off it just drops the picked cut or face.
        if (st.editing) return st.setViewOption({ pickedFace: null }), st.selectFeature(null);
        select(null);
      }}
      gl={{ preserveDrawingBuffer: true, antialias: true }}
      onCreated={({ gl }) => {
        // Neutral tone mapping keeps wood colors true (ACES shifts warm colors toward orange and darkens them).
        gl.toneMapping = THREE.NeutralToneMapping;
        gl.toneMappingExposure = 1;
        // A lost graphics context (out of GPU memory, a driver reset) is a common cause of a blank window: log it.
        gl.domElement.addEventListener("webglcontextlost", () => logLine("error", "3D view: graphics context lost"));
        gl.domElement.addEventListener("webglcontextrestored", () => logLine("info", "3D view: graphics context restored"));
      }}
    >
      <color attach="background" args={[renderMode ? (theme === "dark" ? "#24221f" : "#f3efe9") : VIEW_COLORS[theme].background]} />
      <PerspectiveCamera makeDefault={view === "3d"} position={[60, 50, 80]} fov={40} near={0.5} far={5000} />
      <OrthographicCamera makeDefault={view !== "3d"} position={[0, 200, 0]} zoom={6} near={-5000} far={5000} />
      {renderMode ? <RenderLighting /> : <WorkLighting />}
      {!renderMode && <Floor />}
      <Parts />
      <ShadowUpdates />
      {!renderMode && <SnapWarmup />}
      {!renderMode && <DirectDrag />}
      {!renderMode && <EditorHover />}
      <Screws />
      <PartLabels />
      <MeasureTool />
      <ViewController />
      <SectionPlane />
      <ViewBridge />
      <OrbitControls makeDefault enableRotate={view === "3d"} enableDamping dampingFactor={0.14} rotateSpeed={0.8} zoomSpeed={0.9} />
      <Navigation />
      {!renderMode && (
        <GizmoHelper alignment="bottom-right" margin={[74, 74]}>
          <ViewCube />
        </GizmoHelper>
      )}
    </Canvas>
  );
}

/**
 * Light for modeling. Calibrated so a face turned up shows the wood's true
 * color (total light on it is about pi, which a matte surface turns back into
 * its own color), while sides fall off to about two thirds for shape.
 */
function WorkLighting() {
  return (
    <>
      <hemisphereLight args={["#ffffff", "#c9bba6", 1.45]} />
      <directionalLight
        position={[80, 140, 60]}
        intensity={1.75}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-150}
        shadow-camera-right={150}
        shadow-camera-top={150}
        shadow-camera-bottom={-150}
        shadow-bias={-0.0005}
        shadow-normalBias={0.02}
      />
      <directionalLight position={[-60, 40, -80]} intensity={0.45} />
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
  const c = VIEW_COLORS[useStore((s) => s.theme)];
  // The grid and the shadow catcher are both see-through planes; give them a fixed drawing order
  // (shadow first, grid on top) so they don't trade places and flicker as the camera moves.
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.03, 0]} receiveShadow renderOrder={-2}>
        <planeGeometry args={[2000, 2000]} />
        <shadowMaterial opacity={c.shadow} depthWrite={false} />
      </mesh>
      <Grid
        args={[600, 600]}
        cellSize={1}
        cellThickness={0.6}
        cellColor={c.cell}
        sectionSize={12}
        sectionThickness={1}
        sectionColor={c.section}
        fadeDistance={360}
        fadeStrength={2}
        infiniteGrid
        renderOrder={-1}
        frustumCulled={false}
        position={[0, -0.01, 0]}
      />
    </group>
  );
}

/** Moves the camera when a view button is pressed, framing the design, with a short eased glide. */
/**
 * The light doesn't move, so its shadow map only needs drawing again when the
 * design changes, not every time the view turns.
 */
function ShadowUpdates() {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const project = useStore((s) => s.project);
  const isolated = useStore((s) => s.isolated);
  const section = useStore((s) => s.section);
  const ready = useShapesReady();
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    return () => {
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);
  // After each change is on screen (effects run after the parts have updated).
  useEffect(() => {
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [gl, invalidate, project, isolated, section, ready]);
  return null;
}

function ViewController() {
  const view = useStore((s) => s.view);
  const nonce = useStore((s) => s.viewNonce);
  const { camera, controls, size: viewport, invalidate } = useThree() as any;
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
    const aim = st.viewAim;
    if (aim) useStore.setState({ viewAim: null });
    const sel = st.selection.length ? st.project.parts.filter((p) => st.selection.includes(p.id)) : [];
    const only = aim?.ids ? st.project.parts.filter((p) => aim.ids!.includes(p.id)) : [];
    const parts = (only.length ? only : sel.length && st.isolated ? sel : st.project.parts).filter((p) => !p.hidden);
    const box: Box = unionBoxes(parts.map(partWorldBox)) ?? { min: [0, 0, 0], max: [inches(36), inches(30), inches(18)] };
    const c = center(box).map(toInches);
    const s = size(box).map(toInches);
    const radius = Math.max(12, Math.hypot(s[0], s[1], s[2]) / 2);
    const target = new THREE.Vector3(c[0], c[1], c[2]);
    const dir = aim?.dir
      ? new THREE.Vector3(...aim.dir).normalize()
      : aim?.keepDir && view === "3d" && controls
        ? camera.position.clone().sub(controls.target).normalize()
        : view === "top"
        ? new THREE.Vector3(0, 1, 0.0001)
        : view === "front"
          ? new THREE.Vector3(0, 0, 1)
          : view === "side"
            ? new THREE.Vector3(1, 0, 0)
            : new THREE.Vector3(0.75, 0.6, 1).normalize();
    let pos: THREE.Vector3;
    let zoom = (camera as THREE.OrthographicCamera).zoom ?? 1;
    if (camera instanceof THREE.PerspectiveCamera) {
      // Frame the parts in the part of the view the panels leave open, not behind them.
      const fit = fitView(camera, box, target, dir, radius, viewInsets());
      target.copy(fit.target);
      pos = fit.target.clone().add(dir.multiplyScalar(fit.distance));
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
      invalidate();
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
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, nonce, camera, controls]);

  // Grabbing the view stops the glide.
  useEffect(() => {
    if (!controls) return;
    const stop = () => (anim.current = null);
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener("start", stop);
  }, [controls]);

  useFrame((state) => {
    const a = anim.current;
    if (!a || a.camera !== camera || !controls) return;
    state.invalidate(); // keep drawing until the glide ends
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

/**
 * The view cube in the corner: click a face, edge or corner to look from
 * there (it glides, and frames the design). Colors follow light and dark.
 */
const CUBE_BOX = new THREE.BoxGeometry(1, 1, 1);

function ViewCube() {
  const theme = useStore((s) => s.theme);
  const c = VIEW_COLORS[theme].cube;
  const look = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const at = e.object.position;
    const n = at.lengthSq() > 0 ? at.clone() : (e.face?.normal.clone() ?? new THREE.Vector3(0, 0, 1));
    n.normalize();
    // Straight down or up needs a nudge so "up" stays defined.
    if (Math.abs(n.y) > 0.999) n.z = 0.0001;
    useStore.getState().aimView({ dir: [n.x, n.y, n.z] });
    return null;
  };
  return (
    <group scale={0.88}>
      <lineSegments scale={60.5} raycast={() => null}>
        <edgesGeometry args={[CUBE_BOX]} />
        <lineBasicMaterial color={c.stroke} transparent opacity={0.9} />
      </lineSegments>
      <GizmoViewcube
        key={theme}
        font="600 21px Inter, -apple-system, system-ui, sans-serif"
        color={c.face}
        textColor={c.text}
        strokeColor={c.stroke}
        hoverColor={c.hover}
        opacity={0.94}
        onClick={look}
      />
    </group>
  );
}

/** Section view: clip everything past a plane, and show the plane faintly. */
function SectionPlane() {
  const section = useStore((s) => s.section);
  const parts = useStore((s) => s.project.parts);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    invalidate();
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
  }, [section, gl, invalidate]);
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

const NO_JOINTS: Joint[] = [];

/** The same array for a part's cuts while they don't change, so its mesh can skip redrawing. */
const featureCache = new Map<string, { key: string; features: Feature[] }>();
function stableFeatures(p: Part, features: Feature[]): Feature[] {
  const key = featuresKey(features);
  const hit = featureCache.get(p.id);
  if (hit && hit.key === key) return hit.features;
  if (featureCache.size > 2000) featureCache.clear();
  featureCache.set(p.id, { key, features });
  return features;
}

/** Where the right button went down, while it's down (for telling a right-click from a right-drag). */
const rightButton = { down: false, x: 0, y: 0 };
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button === 2) Object.assign(rightButton, { down: true, x: e.clientX, y: e.clientY });
    },
    true,
  );
  window.addEventListener("pointerup", (e) => void (e.button === 2 && (rightButton.down = false)), true);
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
  const snapTarget = useStore((s) => s.snapTarget);
  const gizmo = useStore((s) => s.gizmo);
  const attach = useStore((s) => s.attach);
  const edgeRound = useStore((s) => s.edgeRound);
  const editTool = useStore((s) => s.editing?.tool ?? null);
  const primaryId = selection[selection.length - 1];
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  // Each part's joints, so working out a part's cuts doesn't scan every joint in the design.
  const jointsOf = useMemo(() => {
    const m = new Map<string, Joint[]>();
    for (const j of joints) for (const id of [j.a, j.b]) m.set(id, [...(m.get(id) ?? []), j]);
    return m;
  }, [joints]);

  // One handler for every part, so unchanged parts don't redraw when others change.
  const onSelect = useCallback((id: string, e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 4) return; // it was an orbit drag, not a click
    const st = useStore.getState();
    if (st.measuring) return;
    if (st.attach) return pickAttachFace(id, e);
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    // Double-click a part in a closed assembly: open the assembly and pick that part.
    const part = st.project.parts.find((p) => p.id === id);
    if (e.nativeEvent.detail >= 2 && part?.group && st.openGroup !== part.group && !additive) {
      st.selectMany([id]);
      st.setViewOption({ openGroup: part.group, pickedFace: null });
      return;
    }
    // Remember where it was clicked: the move arrows go there when the part's middle is off screen.
    if (part) st.setViewOption({ grabPoint: { partId: id, local: worldToLocal(part, [e.point.x * 64, e.point.y * 64, e.point.z * 64]) } });
    // The press already selected it: this click is that same touch, not a second click.
    if (pressSelected.id === id && !additive) {
      pressSelected.id = null;
      return;
    }
    // Clicking the part that's already selected picks the face that was clicked (for adding cuts).
    if (!additive && st.selection.length === 1 && st.selection[0] === id && e.face) {
      const n = e.face.normal;
      st.setViewOption({ pickedFace: { partId: id, face: faceFromNormal([n.x, n.y, n.z]) } });
      return;
    }
    select(id, additive);
  }, [select]);

  const onGrab = useCallback((id: string, e: ThreeEvent<PointerEvent>) => grabHandler.current?.(id, e), []);
  const onMenu = useCallback((id: string, e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    const st = useStore.getState();
    if (st.measuring || st.attach || st.dragging) return;
    const x = e.nativeEvent.clientX;
    const y = e.nativeEvent.clientY;
    const open = () => {
      const s2 = useStore.getState();
      // Right-clicking a part that isn't selected selects it first (keeping a selection it's part of).
      if (!s2.selection.includes(id)) s2.select(id);
      s2.setViewOption({ contextMenu: { x, y, partId: id } });
    };
    // On a Mac the menu event comes as the button goes down: wait for it to come up, and
    // don't open the menu if the right button was dragged (that turns the view).
    if (!rightButton.down) return open();
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointerup", up, true);
      if (Math.hypot(ev.clientX - rightButton.x, ev.clientY - rightButton.y) < 5) open();
    };
    window.addEventListener("pointerup", up, true);
  }, []);

  const visible = parts.filter((p) => !p.hidden && (!isolated || isolated.includes(p.id)));
  const primary = visible.find((p) => p.id === primaryId);
  const showHandles = !renderMode;
  // The part editor's drawing and placing tools take the pointer; the handles step aside.
  const faceTool = !!editTool && (isSketchTool(editTool) || isPlaceTool(editTool)) && !!primary && !isMade(primary);
  const handles = showHandles && !faceTool;
  const pointTools = showHandles && (editTool === "select" || editTool === "point") && !!primary && !isMade(primary) && !attach;
  return (
    <>
      {visible.map((p) => {
        const features = stableFeatures(p, partFeatures(p, jointsOf.get(p.id) ?? NO_JOINTS, byId));
        const isPrimary = p.id === primaryId;
        const highlight =
          selectedFeature?.partId === p.id ? features.filter((f) => f.id === selectedFeature.featureId) : undefined;
        const face = hoverFace?.partId === p.id ? hoverFace.face : pickedFace?.partId === p.id && isPrimary ? pickedFace.face : null;
        return (
          <PartMesh
            key={p.id}
            part={p}
            features={features}
            selected={selection.includes(p.id)}
            snapped={snapTarget === p.id}
            primary={isPrimary}
            xray={xray}
            render={renderMode}
            highlight={highlight as Feature[] | undefined}
            face={showHandles ? face : null}
            onSelect={onSelect}
            onGrab={showHandles ? onGrab : undefined}
            onMenu={showHandles ? onMenu : undefined}
          />
        );
      })}
      {handles && primary && !attach && edgeRound && <EdgeRoundHandles parts={visible.filter((p) => selection.includes(p.id) && !p.form)} />}
      {handles && primary && !attach && !edgeRound && !editTool && gizmo === "move" && <MoveHandles primary={primary} />}
      {handles && primary && !attach && !editTool && gizmo === "rotate" && <RotateHandles />}
      {handles && primary && !attach && !edgeRound && selection.length === 1 && gizmo === "move" && editTool !== "point" && <ResizeHandles part={primary} />}
      {/* In the part editor the corners are points you drag (PointTools), so the corner squares step aside. */}
      {handles && primary && !attach && !edgeRound && selection.length === 1 && gizmo === "move" && !primary.form && !pointTools && <CornerHandles part={primary} />}
      {handles && primary && !attach && selection.length === 1 && gizmo === "move" && hasShapeDots(primary) && <ShapeDots part={primary} />}
      {showHandles && faceTool && primary && !isMade(primary) && <FaceTools part={primary as BoardPart} tool={editTool!} />}
      {pointTools && <PointTools part={primary as BoardPart} tool={editTool as "select" | "point"} />}
      {!renderMode && <BuildMarkers />}
      {showHandles && primary && !attach && <DimensionLabel part={primary} />}
      {attach?.step === "to" && <AttachMarker point={attach.from.point} normal={attach.from.normal} />}
    </>
  );
}

/** Attach face to face: the first click picks a face on the selection, the second a face on another part. */
function pickAttachFace(id: string, e: ThreeEvent<MouseEvent>) {
  const st = useStore.getState();
  const a = st.attach;
  if (!a || !e.face) return;
  const n = e.face.normal.clone().transformDirection(e.object.matrixWorld).normalize();
  const pick: FacePick = { point: [e.point.x, e.point.y, e.point.z], normal: [n.x, n.y, n.z] };
  if (a.step === "from") {
    // The part picked first is the one that moves (with its assembly): pick it alone, even if
    // both parts were selected, so the second face can be on the other one.
    st.select(id);
    st.setViewOption({ attach: { step: "to", partId: id, from: withFace(id, pick) } });
    return;
  }
  // The second face must be on a part that isn't moving.
  if (st.selection.includes(id) || id === a.partId) return;
  st.attachFaces(withFace(id, pick));
}

/** Add the whole flat face under a pick, so Attach can line faces up edge to edge. */
function withFace(id: string, pick: FacePick): FacePick {
  const { project } = useStore.getState();
  const part = project.parts.find((p) => p.id === id);
  if (!part) return pick;
  const byId = new Map(project.parts.map((p) => [p.id, p]));
  const solid = worldSolid(part, partFeatures(part, project.joints, byId));
  if (!solid) return pick;
  try {
    const o = localToWorld(part, [0, 0, 0]);
    const axes = [0, 1, 2].map((i) => {
      const e: Vec3 = [0, 0, 0];
      e[i] = 64;
      const w = localToWorld(part, e);
      return [(w[0] - o[0]) / 64, (w[1] - o[1]) / 64, (w[2] - o[2]) / 64] as Vec3;
    });
    const face = faceAt(solid, pick.point, pick.normal, axes);
    return face ? { ...pick, face } : pick;
  } finally {
    solid.delete();
  }
}

/** The face picked first while attaching: a dot and a short line out of the face. */
function AttachMarker({ point, normal }: { point: Vec3; normal: Vec3 }) {
  const p = useMemo(() => new THREE.Vector3(...point), [point]);
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal)), [normal]);
  return (
    <group position={p} quaternion={q}>
      <mesh position={[0, 0.9, 0]} renderOrder={20}>
        <cylinderGeometry args={[0.05, 0.05, 1.8, 8]} />
        <meshBasicMaterial color="#e0772e" depthTest={false} transparent toneMapped={false} />
      </mesh>
      <mesh renderOrder={21} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.32, 0.5, 32]} />
        <meshBasicMaterial color="#e0772e" depthTest={false} transparent toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/**
 * In the part editor with the Select tool, the face under the pointer lights
 * up, so you can see what a drag will push or pull (as in Shapr3D). Checked
 * once a frame at most, and the store only hears about it when the face
 * changes.
 */
function EditorHover() {
  const on = useStore((s) => !!s.editing && s.editing.tool === "select" && !s.measuring && !s.dragging);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    if (!on) return;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let frame = 0;
    let last: { x: number; y: number } | null = null;
    const set = (h: { partId: string; face: FaceId } | null) => {
      const cur = useStore.getState().hoverFace;
      if (cur?.partId === h?.partId && cur?.face === h?.face) return;
      useStore.getState().setViewOption({ hoverFace: h });
    };
    const check = () => {
      frame = 0;
      const st = useStore.getState();
      const id = st.editing?.partId;
      if (!last || !id || st.dragging) return;
      // A corner, an edge or an angled face is under the pointer: it lights up instead.
      if (pointHover.on) return set(null);
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(((last.x - r.left) / r.width) * 2 - 1, -((last.y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const meshes: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.userData.partId === id) meshes.push(o);
      });
      const hit = ray.intersectObjects(meshes, false)[0];
      if (!hit?.face) return set(null);
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      const part = st.project.parts.find((p) => p.id === id);
      if (!part) return set(null);
      // The normal in the part's own axes picks the face of its box.
      const o = localToWorld(part, [0, 0, 0]);
      const local: Vec3 = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        const e: Vec3 = [0, 0, 0];
        e[i] = 64;
        const w = localToWorld(part, e);
        local[i] = ((w[0] - o[0]) * n.x + (w[1] - o[1]) * n.y + (w[2] - o[2]) * n.z) / 64;
      }
      set({ partId: id, face: faceFromNormal(local) });
    };
    const move = (e: PointerEvent) => {
      if (e.target !== gl.domElement) {
        last = null;
        return set(null);
      }
      last = { x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(check);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      if (frame) cancelAnimationFrame(frame);
      set(null);
    };
  }, [on, camera, gl, scene]);
  return null;
}

/** How much of the 3D view the floating panels cover at its left and right (pixels). */
function viewInsets(): { left: number; right: number; width: number } {
  const vp = viewRef.canvas?.getBoundingClientRect();
  if (!vp || typeof document === "undefined") return { left: 0, right: 0, width: 1 };
  let left = 0;
  let right = 0;
  for (const el of document.querySelectorAll(".float.left-panel, .float.tool-palette")) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) left = Math.max(left, r.right - vp.left);
  }
  for (const el of document.querySelectorAll(".right-dock > *")) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) right = Math.max(right, vp.right - r.left);
  }
  // Never let the panels squeeze the open part below half the view.
  const room = vp.width * 0.5;
  if (left + right > room) {
    const k = room / (left + right);
    left *= k;
    right *= k;
  }
  return { left, right, width: vp.width };
}

/**
 * Where the camera looks and how far back it goes, looking along -`dir`, so
 * every corner of `box` (ticks) fits in about 80% of the view left open
 * between the panels. Fitting the corners rather than a ball around them
 * frames long, thin parts (a rail, a leg) close up instead of lost in the
 * middle; the aim shifts sideways so they sit in the middle of the open space.
 */
function fitView(
  camera: THREE.PerspectiveCamera,
  box: Box,
  center: THREE.Vector3,
  dir: THREE.Vector3,
  radius: number,
  insets: { left: number; right: number; width: number },
): { target: THREE.Vector3; distance: number } {
  const fill = 0.8;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const tanHFull = tanV * camera.aspect;
  const open = Math.max(0.3, 1 - (insets.left + insets.right) / insets.width);
  const tanH = tanHFull * open * fill;
  const back = dir.clone().normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(back);
  if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
  right.normalize();
  const up = back.clone().cross(right).normalize();
  let d = 0;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(
      toInches(i & 1 ? box.max[0] : box.min[0]),
      toInches(i & 2 ? box.max[1] : box.min[1]),
      toInches(i & 4 ? box.max[2] : box.min[2]),
    ).sub(center);
    const near = p.dot(back);
    d = Math.max(d, near + Math.abs(p.dot(right)) / tanH, near + Math.abs(p.dot(up)) / (tanV * fill));
  }
  // Never so close that a small part fills the screen edge to edge, nor inside the box.
  const distance = Math.max(d, radius * 0.6 + 6, 18);
  // The middle of the open space, as a fraction of the view from its middle (-1 left, 1 right).
  const mid = (insets.left + (insets.width - insets.right)) / insets.width - 1;
  const target = center.clone().addScaledVector(right, -mid * distance * tanHFull);
  return { target, distance };
}

/** Cut list letters floating on each part (the same letters as the plan). */
function PartLabels() {
  const show = useStore((s) => s.showLabels);
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const tools = useStore((s) => s.tools);
  const isolated = useStore((s) => s.isolated);
  const dragging = useStore((s) => s.dragging);
  // Not worked out while dragging (they're hidden then, and the cut list changes every frame).
  const labels = useMemo(() => {
    if (!show || dragging) return null;
    return partLabels(parts, tools, joints);
  }, [show, dragging, parts, joints, tools]);
  if (!labels) return null;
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

/** "10" tall × 7" round" for a made part. */
function madeSize(p: Part): string {
  const d = localSize(p).map((x) => formatLength(Math.round(x)));
  if (p.form?.kind === "turned") return d[1] !== d[2] ? `${d[0]} long × ${d[2]} × ${d[1]} oval` : `${d[0]} tall × ${d[2]} round`;
  return `${d[0]} × ${d[2]} × ${d[1]}`;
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
  const bottom = toInches(box.min[1]);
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
        <b>{part.name}</b> · {part.form ? `${madeSize(part)}` : `${formatLength(part.length)} × ${formatLength(part.width)} × ${formatLength(stock.thickness)}`}
      </>
    );
  return (
    // Under the part, clear of the move arrows above it.
    <Html position={[c[0], bottom, c[2]]} center style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
      <div className="dim-label below">{text}</div>
    </Html>
  );
}

function Screws() {
  const parts = useStore((s) => s.project.parts);
  const joints = useStore((s) => s.project.joints);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const isolated = useStore((s) => s.isolated);
  const renderMode = useStore((s) => s.renderMode);
  const xray = useStore((s) => s.xray);
  const selection = useStore((s) => s.selection);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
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
        return <JointScrews key={j.id} joint={j} a={a} b={b} selected={selected} through={through} />;
      })}
    </group>
  );
}

const UP = new THREE.Vector3(0, 1, 0);

/** One joint's screws or dowels. Redrawn only when the joint or its two parts change. */
const JointScrews = memo(function JointScrews({ joint: j, a, b, selected, through }: { joint: Joint; a: Part; b: Part; selected: boolean; through: boolean }) {
  const placements = useMemo(() => screwPlacements(j, a, b), [j, a, b]);
  return (
    <>
      {placements.map((s, i) => {
        const len = toInches(s.length);
        const r = toInches(s.diameter) / 2;
        const dir = new THREE.Vector3(...s.dir);
        const head = new THREE.Vector3(...s.head.map(toInches));
        const mid = head.clone().add(dir.clone().multiplyScalar(len / 2));
        const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
        const color = selected ? "#e0772e" : s.dowel ? "#d9b98a" : s.pocket ? "#6b5a2a" : "#8a8f98";
        return (
          <group key={i} position={mid} quaternion={q}>
            <mesh
              onClick={(e) => {
                e.stopPropagation();
                useStore.getState().selectJoint(j.id);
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
      })}
    </>
  );
});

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
  const { camera, gl, controls, scene, get: getThree } = useThree() as any;
  useEffect(() => {
    viewRef.camera = camera;
    viewRef.canvas = gl.domElement;
    viewRef.controls = controls;
    viewRef.scene = scene;
    viewRef.pressHits = () => getThree().internal.initialHits.length;
    if (!new URLSearchParams(window.location.search).has("debug")) return;
    const w = window as any;
    w.__furnature = {
      store: useStore,
      gl,
      three: getThree,
      templates: TEMPLATES,
      templateDefaults,
      examples: EXAMPLES,
      camera,
      scene,
      toScreen: (x: number, y: number, z: number) => {
        const v = new THREE.Vector3(x, y, z).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      /** A point in a part's own coordinates (ticks) to client pixels. */
      partToScreen: (id: string, x: number, y: number, z: number) => {
        const part = useStore.getState().project.parts.find((p) => p.id === id);
        if (!part) return null;
        const v = new THREE.Vector3(...localToWorld(part, [x, y, z]).map(toInches)).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      /** A point in a part's own coordinates (ticks) to world inches. */
      partToWorld: (id: string, x: number, y: number, z: number) => {
        const part = useStore.getState().project.parts.find((p) => p.id === id);
        return part ? localToWorld(part, [x, y, z]).map(toInches) : null;
      },
    };
  }, [camera, gl, controls, scene]);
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
