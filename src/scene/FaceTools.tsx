/**
 * The part editor's drawing and placing tools, right on the part in 3D, the
 * way Shapr3D sketches on a face:
 *
 * - Sketch tools (line, rectangle, circle, curve): point at a face and it
 *   lights up with a grid; click to start drawing on it. Points snap to the
 *   grid, the face's edges and middle, and in line with points already drawn.
 *   A closed shape then gets pushed in: drag (or type a depth, or tick
 *   Through) and let go, Enter, or click the check to cut it. Esc steps back.
 * - Place tools (hole, dado, notch, taper, ...): click a face and the cut
 *   goes there, ready to fine-tune in the panel on the right.
 *
 * Sketches are drawn on the part's own flat faces (before any cuts), in the
 * face's measurements (core/partEdit.ts turns them into cuts).
 */
import { Html, Line } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { FACE_IDS, FACE_LABEL, FEATURE_NAME, faceFrame, type FaceFrame, type FaceId, type Feature } from "../core/features";
import { localSize, newId, partMatrix, type BoardPart, type Project } from "../core/model";
import { isPlaceTool, isSketchTool, sketchCut, snapOnFace, uvToLocal, type EditTool, type SketchKind, type UV } from "../core/partEdit";
import { formatLength, parseLength, toInches, type Ticks } from "../core/units";
import { useStore } from "../store";
import { HOT, SNAP_PX, worldPerPixel } from "./Handles";

const ACCENT = "#3b82f6";
/** Two clicks this close in time (ms) and space (px) are a double-click: it closes a line sketch. */
const DOUBLE_MS = 350;
const DOUBLE_PX = 5;
/** How far off the face sketch lines are drawn (inches), so they never sink into it. */
const LIFT = 0.012;

interface Hover {
  face: FaceId;
  at: UV;
  label?: string;
}
interface Sketch {
  face: FaceId;
  kind: SketchKind;
  pts: UV[];
}
interface Pending {
  id: string;
  face: FaceId;
  kind: SketchKind;
  pts: UV[];
  depth: Ticks;
  through: boolean;
}

/** The face of the part's box a local ray (ticks) hits first from outside, and where. */
function hitFace(o: THREE.Vector3, dir: THREE.Vector3, d: [number, number, number], only?: FaceId, slack = 0.5): { face: FaceId; at: UV } | null {
  let best: { face: FaceId; at: UV; t: number } | null = null;
  for (const face of only ? [only] : FACE_IDS) {
    const fr = faceFrame(face, d);
    const dn = dir.getComponent(fr.n);
    const outward = -fr.inward;
    // Only faces turned toward the eye (a sketch already under way takes either side).
    if (!only && dn * outward >= 0) continue;
    if (Math.abs(dn) < 1e-9) continue;
    const t = (fr.plane - o.getComponent(fr.n)) / dn;
    // Behind the eye (the pointer above the horizon of the face being drawn on): no point.
    if (t <= 0) continue;
    const p = o.clone().addScaledVector(dir, t);
    const at = { u: p.getComponent(fr.u), v: p.getComponent(fr.v) };
    // A little past the edge still counts (it snaps onto the edge), so the very edge is easy to pick.
    if (!only && (at.u < -slack || at.v < -slack || at.u > fr.su + slack || at.v > fr.sv + slack)) continue;
    if (!best || t < best.t) best = { face, at, t };
  }
  return best && { face: best.face, at: best.at };
}

/** Grid spacing for a face: the finest of these that keeps it to about 40 lines a side. */
function gridStep(fr: FaceFrame): Ticks {
  const big = Math.max(fr.su, fr.sv);
  for (const s of [16, 32, 64, 128, 384, 768]) if (big / s <= 40) return s;
  return 1536;
}

/** Default depth for a new sketch: through when it runs off the face (or is a hole), else half the thickness up to 3/8". */
function startDepth(kind: SketchKind, pts: UV[], fr: FaceFrame): { depth: Ticks; through: boolean } {
  const off = pts.some((p) => p.u <= 0 || p.v <= 0 || p.u >= fr.su || p.v >= fr.sv);
  if (kind === "circle" || off) return { depth: fr.maxDepth, through: true };
  return { depth: Math.max(4, Math.min(24, Math.round(fr.maxDepth / 2 / 4) * 4)), through: false };
}

export function FaceTools({ part, tool }: { part: BoardPart; tool: EditTool }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const height = useThree((s) => s.size.height);
  const grid = useStore((s) => s.project.settings.snap);
  const d = localSize(part) as [number, number, number];
  const matrix = useMemo(() => new THREE.Matrix4().fromArray(partMatrix(part)), [part]);

  const [hover, setHover] = useState<Hover | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  // The handlers below read these, not the (possibly stale) state.
  const live = useRef({ hover, sketch, pending, part, tool, grid, matrix });
  live.current = { hover, sketch, pending, part, tool, grid, matrix };

  useEffect(() => {
    const el = gl.domElement;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let lastClick = { t: 0, x: 0, y: 0 };
    /** A press this tool took: its pointerup and click go no further. */
    let took = false;
    /** Back to Select once this press's click is over (so the click can't reach the part). */
    let backToSelect = false;
    /** Dragging the depth of a pending cut. */
    let depthDrag: { x: number; y: number; d0: Ticks; screen: THREE.Vector2; perInch: number; moved: boolean } | null = null;

    const localRay = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const inv = live.current.matrix.clone().invert();
      const lr = ray.ray.clone().applyMatrix4(inv);
      return { o: lr.origin.multiplyScalar(64), dir: lr.direction.normalize() };
    };
    const toWorld = (local: THREE.Vector3) => local.clone().multiplyScalar(1 / 64).applyMatrix4(live.current.matrix);
    /** Snap reach in ticks around a local point. */
    const reachAt = (local: THREE.Vector3) => SNAP_PX * 0.75 * worldPerPixel(camera, toWorld(local), height) * 64;
    const screenOf = (world: THREE.Vector3) => {
      const v = world.clone().project(camera);
      const r = el.getBoundingClientRect();
      return new THREE.Vector2(((v.x + 1) / 2) * r.width + r.left, ((1 - v.y) / 2) * r.height + r.top);
    };

    /** Where the pointer is on a face, snapped. */
    const locate = (x: number, y: number): Hover | null => {
      const { sketch: sk, part: p } = live.current;
      const dims = localSize(p) as [number, number, number];
      const { o, dir } = localRay(x, y);
      const mid = new THREE.Vector3(dims[0] / 2, dims[1] / 2, dims[2] / 2);
      const hit = hitFace(o, dir, dims, sk?.face, reachAt(mid));
      if (!hit) return null;
      const fr = faceFrame(hit.face, dims);
      const local = new THREE.Vector3(...uvToLocal(fr, hit.at));
      const reach = reachAt(local);
      const drawn = sk?.pts ?? [];
      // Closing a line sketch on its first point.
      if (sk && (sk.kind === "line" || sk.kind === "curve") && drawn.length >= 3) {
        const f0 = drawn[0];
        if (Math.hypot(hit.at.u - f0.u, hit.at.v - f0.v) <= reach * 1.3) return { face: hit.face, at: f0, label: "Close" };
      }
      const s = snapOnFace(hit.at, fr, live.current.grid, reach, drawn);
      return { face: hit.face, at: s.at, label: s.label };
    };

    const start = (pend: Pending) => {
      const st = useStore.getState();
      const dims = localSize(live.current.part);
      const f = sketchCut(pend.kind, pend.face, pend.pts, pend.depth, pend.through, dims, pend.id);
      if (!f) return false;
      st.beginDrag();
      st.dragUpdate((pr: Project) => ({
        ...pr,
        parts: pr.parts.map((x) => (x.id === live.current.part.id ? { ...x, features: [...(x.features ?? []), f] } : x)),
      }));
      setPending(pend);
      return true;
    };

    const close = (sk: Sketch) => {
      const fr = faceFrame(sk.face, localSize(live.current.part));
      const pend: Pending = { id: newId("cut"), face: sk.face, kind: sk.kind, pts: sk.pts, ...startDepth(sk.kind, sk.pts, fr) };
      setSketch(null);
      if (!start(pend)) setHover((h) => h && { ...h, label: "Too small to cut" });
    };

    const down = (e: PointerEvent) => {
      took = false;
      if (e.button !== 0 || e.target !== el) return;
      const { pending: pend, sketch: sk, tool: t, part: p } = live.current;
      if (pend) {
        // Drag anywhere to push the cut in deeper or pull it back out.
        took = true;
        e.stopPropagation();
        e.preventDefault();
        const dims = localSize(p);
        const fr = faceFrame(pend.face, dims);
        const c = centroid(pend.kind, pend.pts);
        const at = new THREE.Vector3(...uvToLocal(fr, c));
        const into = at.clone();
        into.setComponent(fr.n, at.getComponent(fr.n) + fr.inward * 64);
        const a = screenOf(toWorld(at));
        const b = screenOf(toWorld(into));
        const v = b.clone().sub(a);
        const len = v.length();
        if (len < 2) return;
        depthDrag = { x: e.clientX, y: e.clientY, d0: pend.through ? fr.maxDepth : pend.depth, screen: v.normalize(), perInch: len, moved: false };
        return;
      }
      const h = locate(e.clientX, e.clientY);
      if (!h) return;
      took = true;
      e.stopPropagation();
      e.preventDefault();
      if (isPlaceTool(t)) {
        const st = useStore.getState();
        st.placeCutAt(p.id, t, h.face, h.at);
        // Holes keep going (drill a few); other cuts are adjusted in the panel next.
        backToSelect = t !== "hole";
        return;
      }
      if (!isSketchTool(t)) return;
      const now = performance.now();
      const dbl = now - lastClick.t < DOUBLE_MS && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < DOUBLE_PX;
      lastClick = { t: now, x: e.clientX, y: e.clientY };
      if (!sk) {
        setSketch({ face: h.face, kind: t, pts: [h.at] });
        return;
      }
      if (sk.kind === "rect" || sk.kind === "circle") return close({ ...sk, pts: [sk.pts[0], h.at] });
      if (h.label === "Close" && sk.pts.length >= 3) return close(sk);
      if (dbl) return sk.pts.length >= 3 ? close(sk) : undefined;
      const last = sk.pts[sk.pts.length - 1];
      if (last.u === h.at.u && last.v === h.at.v) return;
      setSketch({ ...sk, pts: [...sk.pts, h.at] });
    };

    const move = (e: PointerEvent) => {
      const pend = live.current.pending;
      if (depthDrag && pend) {
        e.stopPropagation();
        const dx = e.clientX - depthDrag.x;
        const dy = e.clientY - depthDrag.y;
        if (!depthDrag.moved && Math.hypot(dx, dy) < 3) return;
        depthDrag.moved = true;
        const inches = (dx * depthDrag.screen.x + dy * depthDrag.screen.y) / depthDrag.perInch;
        const fr = faceFrame(pend.face, localSize(live.current.part));
        const step = e.altKey ? 1 : Math.max(1, live.current.grid);
        const raw = depthDrag.d0 + inches * 64;
        const depth = Math.max(4, Math.min(fr.maxDepth, Math.round(raw / step) * step));
        setDepth(pend, depth, depth >= fr.maxDepth);
        return;
      }
      if (pend || e.buttons & 6) return;
      if (e.target !== el && !live.current.sketch) return setHover(null);
      setHover(locate(e.clientX, e.clientY));
    };

    const up = (e: PointerEvent) => {
      if (depthDrag) {
        const moved = depthDrag.moved;
        depthDrag = null;
        e.stopPropagation();
        // Letting go after a drag cuts it, the way Shapr3D's extrude does.
        if (moved) apply();
        return;
      }
      if (took) e.stopPropagation();
      if (backToSelect) {
        backToSelect = false;
        // After the click that follows this pointerup, which this tool still swallows.
        setTimeout(() => useStore.getState().setEditTool("select"), 0);
      }
    };
    const click = (e: MouseEvent) => {
      if (took) {
        e.stopPropagation();
        took = false;
      }
    };

    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      const { sketch: sk, pending: pend } = live.current;
      if (e.key === "Escape" && (sk || pend)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (pend) return cancel();
        // Step back a point; with none left, drop the sketch.
        if (sk && sk.pts.length > 1 && (sk.kind === "line" || sk.kind === "curve")) setSketch({ ...sk, pts: sk.pts.slice(0, -1) });
        else setSketch(null);
        return;
      }
      if (e.key === "Enter" && (sk || pend)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (pend) return apply();
        if (sk && sk.pts.length >= 3) close(sk);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && sk) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (sk.pts.length > 1) setSketch({ ...sk, pts: sk.pts.slice(0, -1) });
        else setSketch(null);
      }
    };

    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, gl, height]);

  // A new tool starts fresh; a cut waiting for its depth is kept as it is.
  useEffect(() => {
    setSketch(null);
    if (live.current.pending) apply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);
  // Leaving the editor (or the tool) with a cut waiting: keep it.
  useEffect(() => () => void (live.current.pending && apply()), []);

  function setDepth(pend: Pending, depth: Ticks, through: boolean) {
    const f = sketchCut(pend.kind, pend.face, pend.pts, depth, through, localSize(live.current.part), pend.id);
    if (!f) return;
    useStore.getState().dragUpdate((pr: Project) => ({
      ...pr,
      parts: pr.parts.map((x) => (x.id === live.current.part.id ? { ...x, features: (x.features ?? []).map((g) => (g.id === pend.id ? f : g)) } : x)),
    }));
    const next = { ...pend, depth, through };
    live.current.pending = next;
    setPending(next);
  }
  function apply() {
    const pend = live.current.pending;
    if (!pend) return;
    live.current.pending = null;
    setPending(null);
    const st = useStore.getState();
    st.endDrag();
    if (st.project.parts.some((x) => x.id === live.current.part.id && x.features?.some((f) => f.id === pend.id))) {
      st.selectFeature({ partId: live.current.part.id, featureId: pend.id });
    }
  }
  function cancel() {
    live.current.pending = null;
    setPending(null);
    useStore.getState().cancelDrag();
  }

  const face = pending?.face ?? sketch?.face ?? hover?.face ?? null;
  const fr = face ? faceFrame(face, d) : null;
  return (
    <group matrix={matrix} matrixAutoUpdate={false}>
      {fr && face && <FacePlate fr={fr} drawing={!!sketch || !!pending} />}
      {fr && sketch && <SketchPreview fr={fr} sketch={sketch} cursor={hover?.face === sketch.face ? hover.at : null} />}
      {fr && hover && !pending && <Cursor fr={fr} hover={hover} sketch={sketch} tool={tool} />}
      {fr && pending && <DepthPanel fr={fr} pending={pending} onDepth={(v, t) => setDepth(pending, v, t)} onApply={apply} onCancel={cancel} />}
    </group>
  );
}

/** Where a sketch's middle is (for the depth arrow and panel). */
function centroid(kind: SketchKind, pts: UV[]): UV {
  if (kind === "circle") return pts[0];
  if (kind === "rect") return { u: (pts[0].u + pts[1].u) / 2, v: (pts[0].v + pts[1].v) / 2 };
  return { u: pts.reduce((a, p) => a + p.u, 0) / pts.length, v: pts.reduce((a, p) => a + p.v, 0) / pts.length };
}

/** A point on the face in the part's own inches, lifted a hair off it. */
function onFace(fr: FaceFrame, p: UV, lift = LIFT): THREE.Vector3 {
  const v = new THREE.Vector3(...uvToLocal(fr, p).map(toInches));
  v.setComponent(fr.n, v.getComponent(fr.n) - fr.inward * lift);
  return v;
}

/** The face being drawn on: a tint, its outline, and a grid. */
function FacePlate({ fr, drawing }: { fr: FaceFrame; drawing: boolean }) {
  // Rebuilt only when the face or the part's size changes, not on every pointer move.
  const key = `${fr.u}${fr.v}${fr.n}${fr.inward}|${fr.plane}|${fr.su}|${fr.sv}`;
  const { lines, fill } = useMemo(() => {
    const step = gridStep(fr);
    const lines: [THREE.Vector3, THREE.Vector3][] = [];
    for (let u = step; u < fr.su; u += step) lines.push([onFace(fr, { u, v: 0 }), onFace(fr, { u, v: fr.sv })]);
    for (let v = step; v < fr.sv; v += step) lines.push([onFace(fr, { u: 0, v }), onFace(fr, { u: fr.su, v })]);
    const c = [onFace(fr, { u: 0, v: 0 }), onFace(fr, { u: fr.su, v: 0 }), onFace(fr, { u: fr.su, v: fr.sv }), onFace(fr, { u: 0, v: fr.sv })];
    const fill = new THREE.BufferGeometry().setFromPoints([c[0], c[1], c[2], c[0], c[2], c[3]]);
    return { lines, fill: { geo: fill, outline: [...c, c[0]] } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => fill.geo.dispose(), [fill]);
  return (
    <group>
      <mesh geometry={fill.geo} renderOrder={15}>
        <meshBasicMaterial color={ACCENT} transparent opacity={drawing ? 0.12 : 0.08} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      <Line points={fill.outline} color={ACCENT} lineWidth={1.5} transparent opacity={0.9} renderOrder={16} />
      {lines.length > 0 && <Line points={lines.flat()} segments color={ACCENT} lineWidth={0.6} transparent opacity={drawing ? 0.28 : 0.16} renderOrder={16} />}
    </group>
  );
}

/** The shape being drawn, out to the pointer. */
function SketchPreview({ fr, sketch, cursor }: { fr: FaceFrame; sketch: Sketch; cursor: UV | null }) {
  const pts = cursor ? [...sketch.pts, cursor] : sketch.pts;
  let outline: UV[] = [];
  if (sketch.kind === "rect" && pts.length >= 2) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    outline = [a, { u: b.u, v: a.v }, b, { u: a.u, v: b.v }, a];
  } else if (sketch.kind === "circle" && pts.length >= 2) {
    const c = pts[0];
    const r = Math.hypot(pts[pts.length - 1].u - c.u, pts[pts.length - 1].v - c.v);
    outline = Array.from({ length: 65 }, (_, i) => ({ u: c.u + r * Math.cos((i / 64) * Math.PI * 2), v: c.v + r * Math.sin((i / 64) * Math.PI * 2) }));
  } else if (sketch.kind === "curve" && pts.length >= 3) {
    outline = catmull(pts, 12);
  } else outline = pts;
  const line = outline.map((p) => onFace(fr, p));
  const dots = sketch.pts.map((p) => onFace(fr, p, LIFT * 2));
  return (
    <group>
      {line.length >= 2 && <Line points={line} color={HOT} lineWidth={2.5} depthTest={false} renderOrder={22} />}
      <Dots points={dots} color={HOT} />
    </group>
  );
}

/** A smooth curve through points (centripetal-ish Catmull-Rom, open), for the preview. */
function catmull(pts: UV[], seg: number): UV[] {
  const out: UV[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < seg; k++) {
      const t = k / seg;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, e: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - e) * t2 + (-a + 3 * b - 3 * c + e) * t3);
      out.push({ u: f(p0.u, p1.u, p2.u, p3.u), v: f(p0.v, p1.v, p2.v, p3.v) });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function Dots({ points, color }: { points: THREE.Vector3[]; color: string }) {
  const geo = useMemo(() => new THREE.BufferGeometry().setFromPoints(points), [points]);
  useEffect(() => () => geo.dispose(), [geo]);
  if (!points.length) return null;
  return (
    <points geometry={geo} renderOrder={23}>
      <pointsMaterial color={color} size={8} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
    </points>
  );
}

const PLACE_LABEL: Partial<Record<EditTool, string>> = {
  hole: FEATURE_NAME.hole,
  "hole-row": FEATURE_NAME["hole-row"],
  taper: FEATURE_NAME.taper,
  "end-cut": FEATURE_NAME["end-cut"],
  notch: FEATURE_NAME.notch,
  dado: FEATURE_NAME.dado,
  groove: FEATURE_NAME.groove,
  rabbet: FEATURE_NAME.rabbet,
  arc: FEATURE_NAME.arc,
};

/** The pointer on the face: a dot, what it snapped to, and the size being drawn. */
function Cursor({ fr, hover, sketch, tool }: { fr: FaceFrame; hover: Hover; sketch: Sketch | null; tool: EditTool }) {
  const at = onFace(fr, hover.at, LIFT * 2);
  const text = cursorText(fr, hover, sketch, tool);
  return (
    <group>
      <Dots points={[at]} color={hover.label ? HOT : ACCENT} />
      {text && (
        <Html position={at} zIndexRange={[30, 20]} style={{ pointerEvents: "none", transform: "translate(14px, -34px)" }}>
          <div className="snap-hint sketch-hint">{text}</div>
        </Html>
      )}
    </group>
  );
}

function cursorText(fr: FaceFrame, hover: Hover, sketch: Sketch | null, tool: EditTool): string {
  const snap = hover.label && hover.label !== "Too small to cut" ? `${hover.label} · ` : hover.label ? `${hover.label}` : "";
  const len = (t: number) => formatLength(Math.round(Math.abs(t)));
  if (!sketch) {
    if (isPlaceTool(tool)) return `${snap}${PLACE_LABEL[tool]} on ${FACE_LABEL[hover.face]} · click to place`;
    if (hover.label === "Too small to cut") return hover.label;
    return `${snap}${len(hover.at.u)} from ${fr.uFrom}, ${len(hover.at.v)} from ${fr.vFrom}`;
  }
  const a = sketch.pts[0];
  const b = hover.at;
  if (sketch.kind === "rect") return `${snap}${len(b.u - a.u)} × ${len(b.v - a.v)}`;
  if (sketch.kind === "circle") return `${snap}⌀ ${len(2 * Math.hypot(b.u - a.u, b.v - a.v))}`;
  const last = sketch.pts[sketch.pts.length - 1];
  const close = hover.label === "Close" ? " · click to close" : sketch.pts.length >= 3 ? " · Enter to close" : "";
  return `${snap}${len(Math.hypot(b.u - last.u, b.v - last.v))}${close}`;
}

/** Pushing a closed sketch in: the arrow into the part and a panel for the depth. */
function DepthPanel({
  fr,
  pending,
  onDepth,
  onApply,
  onCancel,
}: {
  fr: FaceFrame;
  pending: Pending;
  onDepth: (depth: Ticks, through: boolean) => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  const c = centroid(pending.kind, pending.pts);
  const top = onFace(fr, c, LIFT);
  const depth = pending.through ? fr.maxDepth : pending.depth;
  const bottom = onFace(fr, c, -toInches(depth));
  const out = onFace(fr, c, 0.6);
  const [text, setText] = useState(formatLength(depth));
  const [bad, setBad] = useState(false);
  useEffect(() => setText(formatLength(depth)), [depth]);
  const commitText = () => {
    const v = parseLength(text);
    if (v === null || v <= 0) return setBad(true);
    const t = Math.min(fr.maxDepth, v);
    onDepth(t, t >= fr.maxDepth);
    return true;
  };
  return (
    <group>
      <Line points={[out, top, bottom]} color={HOT} lineWidth={2} dashed={false} depthTest={false} renderOrder={22} />
      <Dots points={[bottom]} color={HOT} />
      <Html position={out} center zIndexRange={[40, 30]} style={{ transform: "translateY(-30px)" }}>
        <div className="depth-panel" onPointerDown={(e) => e.stopPropagation()}>
          <span className="depth-title">{pending.kind === "circle" ? "Hole" : "Cut"} depth</span>
          <input
            className={bad ? "bad" : ""}
            value={pending.through ? "Through" : text}
            aria-label="Depth"
            spellCheck={false}
            onFocus={(e) => {
              if (pending.through) setText(formatLength(fr.maxDepth));
              e.target.select();
            }}
            onChange={(e) => {
              setText(e.target.value);
              setBad(false);
              if (pending.through) onDepth(pending.depth, false);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && commitText()) onApply();
              if (e.key === "Escape") onCancel();
            }}
          />
          <label className="check">
            <input type="checkbox" checked={pending.through} onChange={(e) => onDepth(pending.depth, e.target.checked)} />
            Through
          </label>
          <button className="icon-btn ok" title="Cut it (Enter)" onClick={() => (pending.through || commitText()) && onApply()}>
            ✓
          </button>
          <button className="icon-btn" title="Cancel (Esc)" onClick={onCancel}>
            ✕
          </button>
          <div className="depth-sub">Drag to push it in · {formatLength(fr.maxDepth)} goes through</div>
        </div>
      </Html>
    </group>
  );
}

export type { Feature };
