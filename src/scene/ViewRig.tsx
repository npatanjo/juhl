/**
 * The cameras, and how the view moves between 3D and 2D.
 *
 * 3D is a perspective camera you orbit freely. 2D looks straight at one
 * side (or one face of a part) with no perspective, on a grid laid in that
 * plane (FlatGrid.tsx). Going into 2D, the perspective camera turns square
 * to the side while it narrows to almost no perspective (pulling back to
 * keep the same size on screen), then the flat camera takes over where it
 * is, so the switch doesn't jump. Coming out, the same in reverse.
 *
 * Every view change is a request in the store (`viewNonce`): `setView`,
 * `setFlat`, `aimView`, `fitView`. This answers each one once, with a short
 * eased glide.
 */
import { OrthographicCamera, PerspectiveCamera } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { extentsIn, fromPlane, gridLabel, gridStep, type FlatView } from "../core/flatView";
import { center, size, unionBoxes, type Box, type Vec3 } from "../core/geometry";
import { partCorners, partWorldBox, type Part } from "../core/model";
import { inches, toInches } from "../core/units";
import { useStore } from "../store";
import { viewRef } from "./Scene";

/** The 3D camera's field of view, and the nearly flat one it narrows to on its way into 2D. */
export const FOV = 40;
const FLAT_FOV = 4;
const HOME: Vec3 = [0.75, 0.6, 1];
const GLIDE_MS = 420;

type Projection = "persp" | "ortho";

/** Which camera is drawing: lets the 2D grid and sizes know when the flat camera has taken over. */
export const rigState = { projection: "persp" as Projection, listeners: new Set<() => void>() };
export function useProjection(): Projection {
  const [p, setP] = useState(rigState.projection);
  useEffect(() => {
    const on = () => setP(rigState.projection);
    rigState.listeners.add(on);
    on();
    return () => void rigState.listeners.delete(on);
  }, []);
  return p;
}

/** A camera placement: which way it faces, what it looks at, how tall a slice of the world fills the view there (inches), and its field of view. */
interface Pose {
  q: THREE.Quaternion;
  target: THREE.Vector3;
  h: number;
  fov: number;
}

interface Controls {
  target: THREE.Vector3;
  object: THREE.Camera;
  update(): void;
  addEventListener(t: string, f: () => void): void;
  removeEventListener(t: string, f: () => void): void;
}

/** The camera turned to look along -`dir` with `up` up the screen. */
export function quatFor(dir: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  const m = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), up);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

const isPersp = (c: THREE.Camera): c is THREE.PerspectiveCamera => (c as THREE.PerspectiveCamera).isPerspectiveCamera === true;
const tanHalf = (fov: number) => Math.tan(THREE.MathUtils.degToRad(fov / 2));

function poseOf(cam: THREE.Camera, target: THREE.Vector3, heightPx: number): Pose {
  const q = cam.quaternion.clone();
  if (isPersp(cam)) return { q, target: target.clone(), h: 2 * cam.position.distanceTo(target) * tanHalf(cam.fov), fov: cam.fov };
  return { q, target: target.clone(), h: heightPx / (cam as THREE.OrthographicCamera).zoom, fov: FLAT_FOV };
}

function applyPose(cam: THREE.Camera, p: Pose, heightPx: number) {
  const back = new THREE.Vector3(0, 0, 1).applyQuaternion(p.q);
  cam.quaternion.copy(p.q);
  cam.up.set(0, 1, 0).applyQuaternion(p.q);
  if (isPersp(cam)) {
    cam.fov = p.fov;
    const d = p.h / (2 * tanHalf(p.fov));
    cam.position.copy(p.target).addScaledVector(back, d);
    // Far back and narrow on the way into 2D: keep the depth range sensible so nothing flickers.
    cam.near = Math.max(0.5, d * 0.01);
    cam.far = d + 5000;
  } else {
    const o = cam as THREE.OrthographicCamera;
    o.zoom = heightPx / Math.max(0.01, p.h);
    o.position.copy(p.target).addScaledVector(back, 1000);
  }
  (cam as THREE.PerspectiveCamera | THREE.OrthographicCamera).updateProjectionMatrix();
}

function lerpPose(a: Pose, b: Pose, k: number, q?: THREE.Quaternion): Pose {
  return {
    q: q ?? a.q.clone().slerp(b.q, k),
    target: a.target.clone().lerp(b.target, k),
    h: Math.exp(Math.log(a.h) + (Math.log(b.h) - Math.log(a.h)) * k),
    fov: a.fov + (b.fov - a.fov) * k,
  };
}

/** How much of the view the floating panels cover at its left and right (pixels). */
export function viewInsets(): { left: number; right: number; width: number } {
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
  fov: number,
  aspect: number,
  box: Box,
  centerPt: THREE.Vector3,
  dir: THREE.Vector3,
  radius: number,
  insets: { left: number; right: number; width: number },
): { target: THREE.Vector3; distance: number } {
  const fill = 0.8;
  const tanV = tanHalf(fov);
  const tanHFull = tanV * aspect;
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
    ).sub(centerPt);
    const near = p.dot(back);
    d = Math.max(d, near + Math.abs(p.dot(right)) / tanH, near + Math.abs(p.dot(up)) / (tanV * fill));
  }
  // Never so close that a small part fills the screen edge to edge, nor inside the box.
  const distance = Math.max(d, radius * 0.6 + 6, 18);
  // The middle of the open space, as a fraction of the view from its middle (-1 left, 1 right).
  const mid = (insets.left + (insets.width - insets.right)) / insets.width - 1;
  const target = centerPt.clone().addScaledVector(right, -mid * distance * tanHFull);
  return { target, distance };
}

/** How far the bars at the top (header, 2D and section bars) and bottom (smart bar) reach into the view (pixels). */
function barInsets(): { top: number; bottom: number } {
  const vp = viewRef.canvas?.getBoundingClientRect();
  if (!vp || typeof document === "undefined") return { top: 0, bottom: 0 };
  let top = 0;
  let bottom = 0;
  for (const el of document.querySelectorAll(".topbar, .float.flat-bar, .float.section-bar")) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.top < vp.top + vp.height / 3) top = Math.max(top, r.bottom - vp.top);
  }
  for (const el of document.querySelectorAll(".float.smartbar")) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > vp.bottom - vp.height / 3) bottom = Math.max(bottom, vp.bottom - r.top);
  }
  return { top, bottom };
}

/**
 * Frame parts in a 2D view: they fill the space the panels and bars leave
 * open, with room around them for the sizes, centered there. Returns the
 * target (inches) and the height of the world the view shows (inches).
 */
function fitFlat(
  f: FlatView,
  corners: Vec3[],
  W: number,
  H: number,
  insets: { left: number; right: number; width: number },
  pad: number,
): { target: THREE.Vector3; h: number } {
  const e = extentsIn(f, corners) ?? { u: [0, inches(36)], v: [0, inches(30)], w: [0, inches(18)] };
  const bars = barInsets();
  const left = insets.left + pad;
  const right = insets.right + pad;
  const top = bars.top + pad;
  const bottom = bars.bottom + pad;
  const availW = Math.max(W * 0.25, W - left - right);
  const availH = Math.max(H * 0.25, H - top - bottom);
  const w = Math.max(toInches(e.u[1] - e.u[0]), 0.5);
  const hgt = Math.max(toInches(e.v[1] - e.v[0]), 0.5);
  // Pixels per inch: fit both ways, but never closer than 2" filling the view height.
  const ppi = Math.min(availW / w, availH / hgt, H / 2);
  const dx = (left + (W - right)) / 2 - W / 2;
  const dy = (top + (H - bottom)) / 2 - H / 2;
  const c = [(e.u[0] + e.u[1]) / 2, (e.v[0] + e.v[1]) / 2, (e.w[0] + e.w[1]) / 2];
  const t = fromPlane(f, [c[0] - inches(dx / ppi), c[1] + inches(dy / ppi), c[2]]);
  return { target: new THREE.Vector3(toInches(t[0]), toInches(t[1]), toInches(t[2])), h: H / ppi };
}

/** The parts a view frames: the ones asked for, the isolated selection, or everything shown. */
function framedParts(ids?: string[]): Part[] {
  const st = useStore.getState();
  const only = ids ? st.project.parts.filter((p) => ids.includes(p.id)) : [];
  const sel = st.selection.length ? st.project.parts.filter((p) => st.selection.includes(p.id)) : [];
  return (only.length ? only : sel.length && st.isolated ? sel : st.project.parts).filter((p) => !p.hidden);
}

export function Cameras() {
  const persp = useRef<THREE.PerspectiveCamera>(null);
  const ortho = useRef<THREE.OrthographicCamera>(null);
  const [projection, setProjection] = useState<Projection>("persp");
  useEffect(() => {
    rigState.projection = projection;
    rigState.listeners.forEach((f) => f());
  }, [projection]);
  return (
    <>
      <PerspectiveCamera ref={persp} makeDefault={projection === "persp"} position={[60, 50, 80]} fov={FOV} near={0.5} far={5000} />
      <OrthographicCamera ref={ortho} makeDefault={projection === "ortho"} position={[0, 0, 1000]} zoom={6} near={-5000} far={5000} />
      <ViewController projection={projection} setProjection={setProjection} persp={persp} ortho={ortho} />
    </>
  );
}

function ViewController({
  projection,
  setProjection,
  persp,
  ortho,
}: {
  projection: Projection;
  setProjection: (p: Projection) => void;
  persp: React.RefObject<THREE.PerspectiveCamera | null>;
  ortho: React.RefObject<THREE.OrthographicCamera | null>;
}) {
  const nonce = useStore((s) => s.viewNonce);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const get = useThree((s) => s.get);
  const anim = useRef<{ cam: THREE.Camera; from: Pose; to: Pose; start: number; orbit: boolean; done?: () => void } | null>(null);
  /** A camera switch waiting for its controls: where they should look, then what to do. */
  const pending = useRef<{ cam: THREE.Camera; target: THREE.Vector3; then?: () => void } | null>(null);
  const handled = useRef(-1);
  const projRef = useRef(projection);
  projRef.current = projection;

  const instant = useRef(true);
  const glide = (cam: THREE.Camera, from: Pose, to: Pose, opts: { orbit?: boolean; done?: () => void } = {}) => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const { size, invalidate } = get();
    // The first view (opening the app) is just there, with no glide.
    if (reduced || instant.current) {
      instant.current = false;
      anim.current = null;
      applyPose(cam, to, size.height);
      const c = get().controls as unknown as Controls | null;
      if (c && c.object === cam) {
        c.target.copy(to.target);
        c.update();
      }
      opts.done?.();
      invalidate();
      return;
    }
    anim.current = { cam, from, to, start: performance.now(), orbit: !!opts.orbit, done: opts.done };
    invalidate();
  };

  /** Hand over to the other camera (already placed), pointing the new controls at `target`. */
  const switchTo = (p: Projection, target: THREE.Vector3, then?: () => void) => {
    const cam = p === "persp" ? persp.current : ortho.current;
    if (!cam) return;
    pending.current = { cam, target: target.clone(), then };
    setProjection(p);
  };

  // New controls come with a camera switch: aim them, then carry on.
  useEffect(() => {
    const p = pending.current;
    if (!p || !controls || controls.object !== p.cam) return;
    pending.current = null;
    controls.target.copy(p.target);
    controls.update();
    p.then?.();
    get().invalidate();
  }, [controls, get]);

  useEffect(() => {
    if (!controls || handled.current === nonce) return;
    handled.current = nonce;
    const st = useStore.getState();
    const aim = st.viewAim;
    if (aim) useStore.setState({ viewAim: null });
    const { camera, size } = get();
    const H = size.height;
    const aspect = size.width / Math.max(1, H);
    const cur = poseOf(camera, controls.target, H);
    const parts = framedParts(aim?.ids);
    const insets = viewInsets();
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(cur.q);

    if (st.view === "3d") {
      const dir = aim?.dir ? new THREE.Vector3(...aim.dir).normalize() : aim?.keepDir || aim?.keepFrame ? back.clone() : new THREE.Vector3(...HOME).normalize();
      if (Math.abs(dir.y) > 0.9999) dir.z += 1e-4;
      const q = quatFor(dir, new THREE.Vector3(0, 1, 0));
      let to: Pose;
      if (aim?.keepFrame) to = { q, target: cur.target, h: cur.h, fov: FOV };
      else {
        const box: Box = unionBoxes(parts.map(partWorldBox)) ?? { min: [0, 0, 0], max: [inches(36), inches(30), inches(18)] };
        const c = center(box).map(toInches);
        const s = size3(box);
        const radius = Math.max(12, Math.hypot(s[0], s[1], s[2]) / 2);
        const fit = fitView(FOV, aspect, box, new THREE.Vector3(c[0], c[1], c[2]), dir, radius, insets);
        to = { q, target: fit.target, h: 2 * fit.distance * tanHalf(FOV), fov: FOV };
      }
      if (projRef.current === "ortho" && persp.current) {
        // Out of 2D: the perspective camera takes over where the flat one is, nearly flat itself, then opens up.
        const start: Pose = { ...cur, fov: FLAT_FOV };
        applyPose(persp.current, start, H);
        const cam = persp.current;
        switchTo("persp", start.target, () => glide(cam, start, aim?.keepFrame ? { ...to, q: start.q } : to, { orbit: !!aim?.orbit }));
      } else glide(camera, cur, to);
      return;
    }

    // 2D
    const f = st.flat;
    const q = quatFor(new THREE.Vector3(...f.dir), new THREE.Vector3(...f.up));
    let to: Pose;
    if (aim?.keepFrame) to = { q, target: cur.target, h: cur.h, fov: FLAT_FOV };
    else {
      const fit = fitFlat(f, parts.flatMap(partCorners), size.width, H, insets, st.flatSizes ? 64 : 28);
      to = { q, target: fit.target, h: fit.h, fov: FLAT_FOV };
    }
    if (projRef.current === "persp" && ortho.current) {
      const o = ortho.current;
      glide(camera, cur, to, {
        done: () => {
          applyPose(o, to, H);
          switchTo("ortho", to.target);
        },
      });
    } else glide(camera, cur, to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, controls]);

  // Grabbing the view stops the glide (but not the opening up of a view you're turning out of 2D).
  useEffect(() => {
    if (!controls) return;
    const stop = () => {
      if (anim.current && !anim.current.orbit && !anim.current.done) anim.current = null;
    };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener("start", stop);
  }, [controls]);

  useFrame((state) => {
    const a = anim.current;
    if (!a) return;
    if (a.cam !== state.camera) {
      anim.current = null;
      return;
    }
    state.invalidate(); // keep drawing until the glide ends
    const t = Math.min(1, (performance.now() - a.start) / GLIDE_MS);
    const k = 1 - Math.pow(1 - t, 3);
    // Turning out of 2D by dragging: the drag turns the view, the glide only opens up the perspective.
    const p = lerpPose(a.from, a.to, k, a.orbit ? a.cam.quaternion.clone() : undefined);
    const c = state.controls as unknown as Controls | null;
    if (a.orbit && c) p.target.copy(c.target);
    applyPose(a.cam, p, state.size.height);
    if (c && c.object === a.cam) c.target.copy(p.target);
    if (t >= 1) {
      anim.current = null;
      a.done?.();
    }
  });
  return null;
}

const size3 = (b: Box) => size(b).map(toInches);

/**
 * The step drags snap to. In 3D, the snap setting; in 2D, the finest grid
 * line you can see (1" zoomed out, down to 1/16" zoomed in), so zooming in
 * gives finer control. Snaps to other parts still come first, Alt still
 * drags freely, and a typed number is still exact.
 */
export function dragStep(): number {
  const st = useStore.getState();
  const cam = viewRef.camera as THREE.OrthographicCamera | null;
  if (st.view !== "2d" || !cam?.isOrthographicCamera) return st.project.settings.snap;
  const g = gridStep(cam.zoom);
  return Math.max(1, Math.round((g.fade >= 0.5 ? g.fine : g.minor) * 64));
}

/** What a drag's hint adds in 2D: the grid step it's snapping to (" · 1/4" grid"), or nothing in 3D. */
export function stepNote(): string {
  const st = useStore.getState();
  if (st.view !== "2d") return "";
  return ` · ${gridLabel(dragStep() / 64)} grid`;
}
