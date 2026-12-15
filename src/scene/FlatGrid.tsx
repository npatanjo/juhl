/**
 * What a 2D view adds to the picture: a grid in the plane you're looking at,
 * and sizes drawn like a shop drawing.
 *
 * - The grid sits just behind everything you can see, so parts cover it.
 *   Its lines start at the world's origin (the floor and the origin corner),
 *   at the part's corner in the part editor, or at the face's corner when
 *   looking at a face, so they run along the part's edges. The spacing
 *   follows the zoom (1/16" up to feet; see core/flatView.ts `gridStep`).
 * - Sizes: the overall width and height of what's shown, and for a
 *   selection its own width and height chained from the overall left and
 *   bottom edges. They stay the same size on screen as you zoom.
 */
import { Html, Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { extentsIn, fromPlane, gridStep, rightOf, type FlatView } from "../core/flatView";
import type { Vec3 } from "../core/geometry";
import { partCorners, partWorldBox, type Part } from "../core/model";
import { formatLength, toInches } from "../core/units";
import { useStore } from "../store";
import { VIEW_COLORS } from "../ui/theme";
import { quatFor, useProjection } from "./ViewRig";

const shownOf = (parts: Part[], isolated: string[] | null) => parts.filter((p) => !p.hidden && (!isolated || isolated.includes(p.id)));

const VERT = /* glsl */ `
  uniform vec3 uOrigin;
  uniform vec3 uRight;
  uniform vec3 uUp;
  varying vec2 vP;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vec3 d = w.xyz - uOrigin;
    vP = vec2(dot(d, uRight), dot(d, uUp));
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const FRAG = /* glsl */ `
  uniform float uFine;
  uniform float uMinor;
  uniform float uMajor;
  uniform float uFade;
  uniform float uOpacity;
  uniform vec3 uLine;
  uniform vec3 uAxis;
  varying vec2 vP;
  // 1 on a line every 'step' (about 'width' pixels wide, smooth edges), 0 between.
  float grid(float step, float width) {
    vec2 c = vP / step;
    vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
    return 1.0 - min(min(g.x, g.y) / width, 1.0);
  }
  void main() {
    float a = max(max(grid(uFine, 1.0) * 0.16 * uFade, grid(uMinor, 1.0) * 0.26), grid(uMajor, 1.25) * 0.42);
    vec2 ax = abs(vP) / fwidth(vP);
    float axis = 1.0 - min(min(ax.x, ax.y) / 1.4, 1.0);
    vec3 col = mix(uLine, uAxis, axis);
    a = max(a, axis * 0.7) * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;

/** Where the grid's lines start (inches): the face's corner, the edited part's corner, or the origin. */
function gridOrigin(flat: FlatView, parts: Part[], editingId: string | undefined): Vec3 {
  if (flat.origin) return flat.origin.map(toInches) as Vec3;
  const p = editingId ? parts.find((x) => x.id === editingId) : undefined;
  return p ? (partWorldBox(p).min.map(toInches) as Vec3) : [0, 0, 0];
}

export function FlatGrid() {
  const flat = useStore((s) => s.flat);
  const theme = useStore((s) => s.theme);
  const parts = useStore((s) => s.project.parts);
  const isolated = useStore((s) => s.isolated);
  const editingId = useStore((s) => s.editing?.partId);
  const mesh = useRef<THREE.Mesh>(null);
  const last = useRef(0);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uOrigin: { value: new THREE.Vector3() },
          uRight: { value: new THREE.Vector3(1, 0, 0) },
          uUp: { value: new THREE.Vector3(0, 1, 0) },
          uFine: { value: 0.25 },
          uMinor: { value: 1 },
          uMajor: { value: 12 },
          uFade: { value: 1 },
          uOpacity: { value: 1 },
          uLine: { value: new THREE.Color() },
          uAxis: { value: new THREE.Color() },
        },
      }),
    [],
  );

  const basis = useMemo(() => {
    const dir = new THREE.Vector3(...flat.dir);
    const up = new THREE.Vector3(...flat.up);
    return { dir, up, right: new THREE.Vector3(...rightOf(flat)), q: quatFor(dir, up) };
  }, [flat]);

  // Just behind the farthest thing you can see, and where the lines start.
  const { depth, origin } = useMemo(() => {
    const e = extentsIn(flat, shownOf(parts, isolated).flatMap(partCorners));
    return { depth: e ? toInches(e.w[0]) - 0.05 : 0, origin: gridOrigin(flat, parts, editingId) };
  }, [flat, parts, isolated, editingId]);

  useMemo(() => {
    const u = material.uniforms;
    u.uOrigin.value.set(...origin);
    u.uRight.value.copy(basis.right);
    u.uUp.value.copy(basis.up);
    u.uLine.value.set(VIEW_COLORS[theme].grid2d.line);
    u.uAxis.value.set(VIEW_COLORS[theme].grid2d.axis);
  }, [material, origin, basis, theme]);

  const look = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size, controls }) => {
    const m = mesh.current;
    if (!m) return;
    const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target ?? new THREE.Vector3();
    const persp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera;
    const pxPerInch = persp
      ? size.height / (2 * camera.position.distanceTo(target) * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2))
      : (camera as THREE.OrthographicCamera).zoom;
    const g = gridStep(pxPerInch);
    const u = material.uniforms;
    u.uFine.value = g.fine;
    u.uMinor.value = g.minor;
    u.uMajor.value = g.major;
    u.uFade.value = g.fade;
    // Faint until the camera is square to it (on the way into 2D).
    camera.getWorldDirection(look);
    const straight = -look.dot(basis.dir);
    u.uOpacity.value = THREE.MathUtils.smoothstep(straight, 0.97, 0.999);
    // Centered on what you're looking at, on the plane just behind everything, and big enough to fill the view.
    m.position.copy(target).addScaledVector(basis.dir, depth - target.dot(basis.dir));
    const side = (Math.max(size.width, size.height) / pxPerInch) * 3;
    m.scale.set(side, side, 1);
    if (g.minor !== last.current) {
      last.current = g.minor;
      useStore.setState({ gridMinor: g.minor });
    }
  });

  return (
    <mesh ref={mesh} quaternion={basis.q} material={material} renderOrder={-1} frustumCulled={false} raycast={() => null}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  );
}

interface DimLine {
  /** Ends of what's measured and where the line runs, all in the view's own ticks (across, up). */
  a: [number, number];
  b: [number, number];
  /** Which way the line sits off the part: 0 across (a vertical size), 1 up (a horizontal size). */
  axis: 0 | 1;
  /** Where the dimension line is, on the other axis (ticks). */
  at: number;
  label: string;
  /** Lighter: a distance from the edge rather than a size. */
  gap?: boolean;
}

/** Sizes like a shop drawing: overall, and the selection chained from the overall edges. */
export function FlatSizes() {
  const show = useStore((s) => s.flatSizes);
  const flat = useStore((s) => s.flat);
  const parts = useStore((s) => s.project.parts);
  const isolated = useStore((s) => s.isolated);
  const selection = useStore((s) => s.selection);
  const editing = useStore((s) => !!s.editing);
  const dragging = useStore((s) => s.dragging);
  const theme = useStore((s) => s.theme);
  const projection = useProjection();
  const camera = useThree((s) => s.camera);
  const [zoom, setZoom] = useState(() => (camera as THREE.OrthographicCamera).zoom ?? 1);
  useFrame(() => {
    const z = (camera as THREE.OrthographicCamera).zoom;
    if (z && Math.abs(z / zoom - 1) > 0.015) setZoom(z);
  });

  const dims = useMemo((): { lines: DimLine[]; front: number } | null => {
    // Looking at a part's face, its own sizes (the piece's overall sizes mean little at its angle).
    const facePart = flat.id === "face" && flat.partId ? parts.find((p) => p.id === flat.partId && !p.hidden) : undefined;
    const shown = facePart ? [facePart] : shownOf(parts, isolated);
    const all = extentsIn(flat, shown.flatMap(partCorners));
    if (!all) return null;
    const px = 64 / zoom; // ticks per pixel
    const lines: DimLine[] = [];
    const [u0, u1] = all.u;
    const [v0, v1] = all.v;
    const fmt = (t: number) => formatLength(Math.round(t));
    if (u1 - u0 > 1) lines.push({ a: [u0, v0], b: [u1, v0], axis: 1, at: v0 - 34 * px, label: fmt(u1 - u0) });
    if (v1 - v0 > 1) lines.push({ a: [u1, v0], b: [u1, v1], axis: 0, at: u1 + 34 * px, label: fmt(v1 - v0) });
    // The selection's own size, chained from the overall edges; when the whole piece is
    // selected, the part whose face you're looking at.
    let sel = editing ? [] : shown.filter((p) => selection.includes(p.id));
    if (!editing && !facePart && (!sel.length || sel.length === shown.length) && flat.partId) sel = shown.filter((p) => p.id === flat.partId);
    if (sel.length && sel.length < shown.length) {
      const s = extentsIn(flat, sel.flatMap(partCorners))!;
      const top = s.v[1] + 22 * px;
      const left = s.u[0] - 22 * px;
      if (s.u[0] - u0 > 1) lines.push({ a: [u0, s.v[1]], b: [s.u[0], s.v[1]], axis: 1, at: top, label: fmt(s.u[0] - u0), gap: true });
      if (s.u[1] - s.u[0] > 1) lines.push({ a: [s.u[0], s.v[1]], b: [s.u[1], s.v[1]], axis: 1, at: top, label: fmt(s.u[1] - s.u[0]) });
      if (s.v[0] - v0 > 1) lines.push({ a: [s.u[0], v0], b: [s.u[0], s.v[0]], axis: 0, at: left, label: fmt(s.v[0] - v0), gap: true });
      if (s.v[1] - s.v[0] > 1) lines.push({ a: [s.u[0], s.v[0]], b: [s.u[0], s.v[1]], axis: 0, at: left, label: fmt(s.v[1] - s.v[0]) });
    }
    return { lines, front: all.w[1] + 64 };
  }, [flat, parts, isolated, selection, editing, zoom]);

  if (!show || projection !== "ortho" || !dims || dragging) return null;
  const px = 64 / zoom;
  const world = (u: number, v: number) => new THREE.Vector3(...fromPlane(flat, [u, v, dims.front]).map(toInches));
  const segs: THREE.Vector3[] = [];
  const gaps: THREE.Vector3[] = [];
  for (const d of dims.lines) {
    const out = d.axis === 1 ? Math.sign(d.at - d.a[1]) : Math.sign(d.at - d.a[0]);
    const list = d.gap ? gaps : segs;
    // The two ends of the dimension line.
    const pa: [number, number] = d.axis === 1 ? [d.a[0], d.at] : [d.at, d.a[1]];
    const pb: [number, number] = d.axis === 1 ? [d.b[0], d.at] : [d.at, d.b[1]];
    list.push(world(...pa), world(...pb));
    // Extension lines from the part (a small gap off it) to just past the dimension line.
    for (const [m, p] of [
      [d.a, pa],
      [d.b, pb],
    ] as const) {
      const from: [number, number] = d.axis === 1 ? [m[0], m[1] + out * 4 * px] : [m[0] + out * 4 * px, m[1]];
      const to: [number, number] = d.axis === 1 ? [p[0], p[1] + out * 5 * px] : [p[0] + out * 5 * px, p[1]];
      list.push(world(...from), world(...to));
      // A short slash at each end, the way a woodworker's drawing marks a size.
      const k = 4 * px;
      list.push(world(p[0] - k, p[1] - k), world(p[0] + k, p[1] + k));
    }
  }
  const c = VIEW_COLORS[theme].grid2d.dim;
  return (
    <group>
      {segs.length > 0 && <Line points={segs} segments color={c} lineWidth={1.1} depthTest={false} renderOrder={20} transparent opacity={0.9} />}
      {gaps.length > 0 && <Line points={gaps} segments color={c} lineWidth={1} depthTest={false} renderOrder={20} transparent opacity={0.45} dashed dashSize={toInches(5 * px)} gapSize={toInches(3 * px)} />}
      {dims.lines.map((d, i) => {
        const mid: [number, number] = d.axis === 1 ? [(d.a[0] + d.b[0]) / 2, d.at] : [d.at, (d.a[1] + d.b[1]) / 2];
        // Too short for its label: set the label just past the end (before it for a distance from the edge).
        const along = d.axis === 1 ? 0 : 1;
        const len = Math.abs(d.b[along] - d.a[along]);
        if (len / px < 48) mid[along] += (d.gap ? -1 : 1) * (len / 2 + (d.axis === 1 ? 34 : 16) * px);
        return (
          <Html key={i} position={world(...mid)} center style={{ pointerEvents: "none" }} zIndexRange={[5, 0]}>
            <div className={`flat-dim${d.gap ? " gap" : ""}${d.axis === 0 ? " side" : ""}`}>{d.label}</div>
          </Html>
        );
      })}
    </group>
  );
}
