/**
 * Getting around the 3D view, the way Shapr3D does it by default:
 *
 * - Mouse: right-drag orbits, middle-drag or Shift+right-drag pans, the
 *   wheel zooms toward the pointer. Left-drag is for selecting and editing.
 * - Mac trackpad: two-finger drag orbits, Shift + two-finger drag pans,
 *   pinch zooms toward the pointer.
 * - Windows trackpad: Ctrl+Shift + drag orbits, Ctrl+Alt + drag pans.
 * - Keys (in App.tsx): Space zooms to the part under the pointer,
 *   Ctrl/⌘+1…8 standard views, Ctrl/⌘+arrows turn the view 15° (Shift: 45°).
 * - In 2D views: the wheel and pinch zoom, middle-drag and two fingers
 *   slide the view, and right-drag turns it, which takes you back to 3D
 *   (the view opens up into perspective as it turns).
 *
 * Built on the view's OrbitControls: this sets its buttons and takes the
 * trackpad's scroll gestures before the controls read them as zoom.
 */
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";
import { useStore } from "../store";
import { worldPerPixel } from "./Handles";
import { viewRef } from "./Scene";

const NONE = -1 as unknown as THREE.MOUSE;

interface Controls {
  enabled: boolean;
  enableRotate: boolean;
  target: THREE.Vector3;
  mouseButtons: { LEFT: THREE.MOUSE; MIDDLE: THREE.MOUSE; RIGHT: THREE.MOUSE };
  zoomToCursor: boolean;
  update(): void;
  dispatchEvent(e: { type: string }): void;
}

const ctl = () => viewRef.controls as unknown as Controls | null;

/** Turn the view about its target: `az` round the vertical, `el` up and down (radians). */
export function orbitView(az: number, el: number) {
  const c = ctl();
  const cam = viewRef.camera;
  if (!c || !cam || !c.enableRotate) return;
  const off = cam.position.clone().sub(c.target);
  const s = new THREE.Spherical().setFromVector3(off);
  s.theta += az;
  s.phi = THREE.MathUtils.clamp(s.phi + el, 0.001, Math.PI - 0.001);
  off.setFromSpherical(s);
  cam.position.copy(c.target).add(off);
  cam.lookAt(c.target);
  c.dispatchEvent({ type: "start" });
  c.update();
  c.dispatchEvent({ type: "change" });
}

/** Slide the view by a screen distance in pixels (content follows the pointer). */
export function panView(dx: number, dy: number, heightPx: number) {
  const c = ctl();
  const cam = viewRef.camera;
  if (!c || !cam) return;
  const k = worldPerPixel(cam, c.target, heightPx);
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 1);
  const move = right.multiplyScalar(-dx * k).add(up.multiplyScalar(dy * k));
  cam.position.add(move);
  c.target.add(move);
  c.dispatchEvent({ type: "start" });
  c.update();
  c.dispatchEvent({ type: "change" });
}

/** Zoom by a factor (>1 closer) toward a screen point. */
function zoomAt(factor: number, clientX: number, clientY: number, el: HTMLElement) {
  const c = ctl();
  const cam = viewRef.camera;
  if (!c || !cam) return;
  const r = el.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  const ortho = cam as THREE.OrthographicCamera;
  if (ortho.isOrthographicCamera) {
    const before = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(cam);
    ortho.zoom = THREE.MathUtils.clamp(ortho.zoom * factor, 0.05, 500);
    ortho.updateProjectionMatrix();
    const after = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(cam);
    const shift = before.sub(after);
    cam.position.add(shift);
    c.target.add(shift);
  } else {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, cam);
    const dist = cam.position.distanceTo(c.target);
    const k = THREE.MathUtils.clamp(dist / factor, 2, 3000) / dist;
    // Scale the camera and its target about the point under the pointer (at the target's depth),
    // so that point stays put on screen while everything gets closer.
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    const depth = c.target.clone().sub(cam.position).dot(fwd);
    const along = depth / Math.max(1e-6, ray.ray.direction.dot(fwd));
    const P = cam.position.clone().addScaledVector(ray.ray.direction, along);
    cam.position.sub(P).multiplyScalar(k).add(P);
    c.target.sub(P).multiplyScalar(k).add(P);
  }
  c.dispatchEvent({ type: "start" });
  c.update();
  c.dispatchEvent({ type: "change" });
}

/** Trackpad scrolls look like this: the old wheelDelta is exactly -3x the new delta. Mouse wheels aren't. */
function looksLikeTrackpad(e: WheelEvent): boolean {
  const w = e as WheelEvent & { wheelDeltaY?: number; wheelDeltaX?: number };
  if (e.deltaMode !== 0) return false;
  if (typeof w.wheelDeltaY === "number" && (w.wheelDeltaY !== 0 || w.wheelDeltaX !== 0)) {
    return w.wheelDeltaY === -3 * e.deltaY && w.wheelDeltaX === -3 * e.deltaX;
  }
  return e.deltaX !== 0 || !Number.isInteger(e.deltaY);
}

export function Navigation() {
  const view = useStore((s) => s.view);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const gl = useThree((s) => s.gl);
  const height = useThree((s) => s.size.height);
  const invalidate = useThree((s) => s.invalidate);

  // Buttons: left is ours (select, drag parts); right orbits (in 2D we take it: see below); middle pans.
  useEffect(() => {
    if (!controls) return;
    controls.mouseButtons = { LEFT: NONE, MIDDLE: THREE.MOUSE.PAN, RIGHT: view === "3d" ? THREE.MOUSE.ROTATE : NONE };
    controls.zoomToCursor = true;
  }, [controls, view]);

  // 2D: right-drag turns the view, out of 2D. The first few pixels ask for 3D (keeping the same
  // spot and size, the perspective opening up as it goes), then the drag orbits as usual.
  // (Listening all the time: the drag carries on after the view has switched to 3D.)
  useEffect(() => {
    const host = (gl.domElement.parentElement ?? gl.domElement) as HTMLElement;
    let drag: { x: number; y: number; out: boolean } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.button === 2 && useStore.getState().view === "2d") drag = { x: e.clientX, y: e.clientY, out: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      if (!drag.out) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
        drag.out = true;
        const cam = viewRef.camera;
        const c = ctl();
        if (!cam || !c) return;
        const d = cam.position.clone().sub(c.target).normalize();
        useStore.getState().aimView({ dir: [d.x, d.y, d.z], keepFrame: true, orbit: true });
        drag.x = e.clientX;
        drag.y = e.clientY;
        return;
      }
      const k = ((2 * Math.PI) / Math.max(300, height)) * 0.8;
      orbitView(-(e.clientX - drag.x) * k, -(e.clientY - drag.y) * k);
      drag.x = e.clientX;
      drag.y = e.clientY;
      invalidate();
    };
    const onUp = (e: PointerEvent) => {
      if (e.button === 2) drag = null;
    };
    host.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      host.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [gl, height, invalidate]);

  useEffect(() => {
    if (!controls) return;
    const host = (gl.domElement.parentElement ?? gl.domElement) as HTMLElement;
    // Listen a level above the controls' own element, so the trackpad's scrolls are taken before they zoom.
    const outer = (host.parentElement ?? host) as HTMLElement;
    let trackpadUntil = 0;
    let gesture: { scale: number } | null = null;

    const onWheel = (e: WheelEvent) => {
      if (!controls.enabled) return;
      // A pinch arrives as a ctrl+wheel (Chrome, Edge) or as gesture events (Safari): zoom toward the pointer.
      if (e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (gesture) return; // Safari already zooms with the gesture events
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY, host);
        invalidate();
        return;
      }
      const now = performance.now();
      const pad = now < trackpadUntil || looksLikeTrackpad(e);
      if (!pad) return; // a mouse wheel: let the controls zoom (toward the pointer)
      trackpadUntil = now + 250;
      e.preventDefault();
      e.stopPropagation();
      // Two fingers move the view as if dragging it: orbit, or pan with Shift (or in flat views).
      const dx = -e.deltaX;
      const dy = -e.deltaY;
      if (e.shiftKey || !controls.enableRotate || view !== "3d") panView(dx, dy, height);
      else {
        const k = (2 * Math.PI) / Math.max(300, height) * 0.8;
        orbitView(-dx * k, -dy * k);
      }
      invalidate();
    };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gesture = { scale: 1 };
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      if (!gesture) gesture = { scale: 1 };
      const f = g.scale / gesture.scale;
      gesture.scale = g.scale;
      zoomAt(f, g.clientX, g.clientY, host);
      invalidate();
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gesture = null;
    };

    // Windows trackpads: Ctrl+Shift+drag orbits and Ctrl+Alt+drag pans (the controls swap pan and
    // orbit when Ctrl is held, so set the opposite button for the press).
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.ctrlKey || e.metaKey) return;
      if (e.shiftKey && view === "3d") controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
      else if (e.altKey) controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    };
    const onUp = () => {
      controls.mouseButtons.LEFT = NONE;
    };

    outer.addEventListener("wheel", onWheel, { capture: true, passive: false });
    host.addEventListener("gesturestart", onGestureStart);
    host.addEventListener("gesturechange", onGestureChange);
    host.addEventListener("gestureend", onGestureEnd);
    host.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp);
    return () => {
      outer.removeEventListener("wheel", onWheel, { capture: true } as EventListenerOptions);
      host.removeEventListener("gesturestart", onGestureStart);
      host.removeEventListener("gesturechange", onGestureChange);
      host.removeEventListener("gestureend", onGestureEnd);
      host.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp);
    };
  }, [controls, gl, height, view, invalidate]);

  return null;
}
