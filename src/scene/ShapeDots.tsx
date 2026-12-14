/**
 * Shape dots in the 3D view: the points of a turned profile, a bent curve or
 * a tube path, right on the selected part. Drag one to reshape the part
 * (snaps to 1/16", Alt for free); double-click a profile or curve dot to make
 * it a sharp corner or smooth again. Turned dots sit on the outline you see,
 * whichever way you look at the part.
 */
import { Html } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useRef, useState } from "react";
import * as THREE from "three";
import type { Form } from "../core/forms/types";
import { keepProfileOrder } from "../core/madeEdit";
import { localSize, localToWorld, worldToLocal, type Part, type Project } from "../core/model"; import type { Vec3 } from "../core/geometry";
import { formatLength, toInches } from "../core/units";
import { useStore } from "../store";
import { HOT, worldPerPixel } from "./Handles";

/** Dot radius on screen, in pixels. */
const DOT_PX = 5.5;
const SNAP = 4; // 1/16"

type Editable = Extract<Form, { kind: "turned" | "bent" | "tube" }>;

export const hasShapeDots = (p: Part): boolean => p.form?.kind === "turned" || p.form?.kind === "bent" || p.form?.kind === "tube";

const toW = (p: Part, v: Vec3) => new THREE.Vector3(...localToWorld(p, v).map(toInches));
const toL = (p: Part, w: THREE.Vector3): Vec3 => worldToLocal(p, [w.x * 64, w.y * 64, w.z * 64]);

/** Unit direction (local y-z) of the turned outline you see: square to the axis and to the view. */
function silhouette(p: Part, camWorld: THREE.Vector3): [number, number] {
  const d = localSize(p);
  const c = toL(p, camWorld);
  const vy = c[1] - d[1] / 2;
  const vz = c[2] - d[2] / 2;
  const n = Math.hypot(vy, vz);
  return n < 1e-6 ? [1, 0] : [-vz / n, vy / n];
}

/** Each dot's place in the part's own coordinates (ticks). */
function dotsLocal(p: Part, f: Editable, s: [number, number]): Vec3[] {
  const d = localSize(p);
  switch (f.kind) {
    case "turned":
      return f.profile.map((q) => [q.x, d[1] / 2 + s[0] * q.r, d[2] / 2 + s[1] * q.r]);
    case "bent":
      return f.curve.map((q) => [q.x, q.y, 0]);
    case "tube":
      return f.path.map((q) => [...q] as Vec3);
  }
}

const snap = (v: number, free: boolean) => (free ? Math.round(v) : Math.round(v / SNAP) * SNAP);

/** The form with dot `i` moved to local point `l`. */
function moved(f: Editable, i: number, l: Vec3, s: [number, number], d: Vec3, free: boolean): Editable {
  switch (f.kind) {
    case "turned": {
      const x = keepProfileOrder(f.profile.map((q) => q.x), i, snap(l[0], free));
      const r = Math.max(0, snap((l[1] - d[1] / 2) * s[0] + (l[2] - d[2] / 2) * s[1], free));
      return { ...f, profile: f.profile.map((q, k) => (k === i ? { ...q, x, r } : q)) };
    }
    case "bent":
      return { ...f, curve: f.curve.map((q, k) => (k === i ? { ...q, x: snap(l[0], free), y: snap(l[1], free) } : q)) };
    case "tube":
      return { ...f, path: f.path.map((q, k) => (k === i ? (l.map((v) => snap(v, free)) as Vec3) : q)) };
  }
}

function dotText(f: Editable, i: number): string {
  switch (f.kind) {
    case "turned": {
      const q = f.profile[i];
      return `${formatLength(q.r * 2)} across · ${formatLength(q.x)} up${q.sharp ? " · sharp" : ""}`;
    }
    case "bent": {
      const q = f.curve[i];
      return `${formatLength(q.x)} along · ${formatLength(q.y)} up${q.sharp ? " · sharp" : ""}`;
    }
    case "tube":
      return `Corner ${i + 1}`;
  }
}

export function ShapeDots({ part }: { part: Part }) {
  const f = part.form as Editable;
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const invalidate = useThree((s) => s.invalidate);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const [side, setSide] = useState<[number, number]>(() => silhouette(part, camera.position));
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<{ i: number; start: Part; side: [number, number]; plane: THREE.Plane } | null>(null);
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const local = dotsLocal(part, f, side);
  const world = local.map((v) => toW(part, v));

  useFrame(() => {
    // Turned dots follow the outline as you orbit (not mid-drag, so the dot stays under the pointer).
    if (f.kind === "turned" && !drag.current) {
      const s = silhouette(part, camera.position);
      if (Math.abs(s[0] - side[0]) + Math.abs(s[1] - side[1]) > 0.02) setSide(s);
    }
    world.forEach((w, i) => {
      const m = meshes.current[i];
      if (m) m.scale.setScalar(DOT_PX * worldPerPixel(camera, w, height) * (hover === i || drag.current?.i === i ? 1.35 : 1));
    });
  });

  const planeFor = (i: number): THREE.Plane => {
    const at = world[i];
    const n = new THREE.Vector3();
    if (f.kind === "tube") camera.getWorldDirection(n);
    else if (f.kind === "bent") n.copy(toW(part, [0, 0, 64]).sub(toW(part, [0, 0, 0]))).normalize();
    else {
      // The plane through the axis and the outline direction.
      const d = localSize(part);
      const o = toW(part, [0, d[1] / 2, d[2] / 2]);
      const ax = toW(part, [64, d[1] / 2, d[2] / 2]).sub(o);
      const sd = toW(part, [0, d[1] / 2 + side[0] * 64, d[2] / 2 + side[1] * 64]).sub(o);
      n.crossVectors(ax, sd).normalize();
    }
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, at);
  };

  const down = (e: ThreeEvent<PointerEvent>, i: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useStore.getState();
    const start = st.project.parts.find((x) => x.id === part.id);
    if (!start) return;
    drag.current = { i, start, side, plane: planeFor(i) };
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
    if (controls) controls.enabled = false;
    st.beginDrag();
  };
  const move = (e: ThreeEvent<PointerEvent>) => {
    const g = drag.current;
    if (!g) return;
    e.stopPropagation();
    const hit = e.ray.intersectPlane(g.plane, new THREE.Vector3());
    if (!hit) return;
    const sf = g.start.form as Editable;
    const next = moved(sf, g.i, toL(g.start, hit), g.side, localSize(g.start), e.nativeEvent.altKey);
    const id = g.start.id;
    useStore.getState().dragUpdate((p: Project) => ({ ...p, parts: p.parts.map((x) => (x.id === id ? { ...x, form: next } : x)) }));
    invalidate();
  };
  const up = (e?: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e?.stopPropagation();
    drag.current = null;
    if (controls) controls.enabled = true;
    useStore.getState().endDrag();
  };
  const toggleSharp = (e: ThreeEvent<MouseEvent>, i: number) => {
    e.stopPropagation();
    if (f.kind === "tube") return;
    const id = part.id;
    useStore.getState().commit((p: Project) => ({
      ...p,
      parts: p.parts.map((x) => {
        if (x.id !== id || !x.form) return x;
        const g = x.form as Editable;
        if (g.kind === "turned") return { ...x, form: { ...g, profile: g.profile.map((q, k) => (k === i ? { ...q, sharp: !q.sharp || undefined } : q)) } };
        if (g.kind === "bent") return { ...x, form: { ...g, curve: g.curve.map((q, k) => (k === i ? { ...q, sharp: !q.sharp || undefined } : q)) } };
        return x;
      }),
    }));
  };

  const sharpAt = (i: number) => (f.kind === "turned" ? f.profile[i]?.sharp : f.kind === "bent" ? f.curve[i]?.sharp : false);
  const shown = drag.current?.i ?? hover;

  return (
    <>
      {world.map((w, i) => {
        const hot = hover === i || drag.current?.i === i;
        return (
          <mesh
            key={i}
            ref={(m) => void (meshes.current[i] = m)}
            position={w}
            renderOrder={20}
            onPointerOver={(ev) => {
              ev.stopPropagation();
              setHover(i);
              document.body.style.cursor = "grab";
            }}
            onPointerOut={() => {
              setHover((h) => (h === i ? null : h));
              document.body.style.cursor = "";
            }}
            onPointerDown={(ev) => down(ev, i)}
            onPointerMove={move}
            onPointerUp={up}
            onLostPointerCapture={() => up()}
            onDoubleClick={(ev) => toggleSharp(ev, i)}
            userData={{ handle: true }}
          >
            {sharpAt(i) ? <boxGeometry args={[1.6, 1.6, 1.6]} /> : <sphereGeometry args={[1, 12, 8]} />}
            <meshBasicMaterial color={hot ? HOT : "#ffffff"} depthTest={false} transparent />
            <mesh scale={1.3} renderOrder={19} raycast={() => null}>
              {sharpAt(i) ? <boxGeometry args={[1.6, 1.6, 1.6]} /> : <sphereGeometry args={[1, 12, 8]} />}
              <meshBasicMaterial color="#3b82f6" depthTest={false} transparent side={THREE.BackSide} />
            </mesh>
          </mesh>
        );
      })}
      {shown !== null && world[shown] && (
        <Html position={world[shown]} center zIndexRange={[30, 20]} style={{ pointerEvents: "none", transform: "translateY(-28px)" }}>
          <div className="snap-hint">
            {dotText(f, shown)}
            {!drag.current && f.kind !== "tube" ? " · double-click: sharp" : ""}
          </div>
        </Html>
      )}
    </>
  );
}
