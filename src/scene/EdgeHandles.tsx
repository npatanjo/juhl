/**
 * Round edges right in the 3D view: with Round edges on (right-click a board,
 * or the smart bar), every edge of the selected board can be grabbed and
 * dragged inward to round it over. The radius snaps to the round-over bits
 * you own (My tools), or common sizes without a router; hold Alt for any
 * size. Drag back out to take the rounding off.
 */
import { Html, Line } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { EDGES, edgeRoundOf, faceFrame, maxEdgeRound, setEdgeRound, type EdgeId } from "../core/features";
import { localSize, localToWorld, newId, type Part, type Project } from "../core/model";
import { hasRouterBit, ROUND_OVER_SIZES, routerBitSizes } from "../core/tools";
import { formatLength, toInches, type Ticks } from "../core/units";
import { useStore } from "../store";
import { alongLine, HOT, worldPerPixel } from "./Handles";

/** Grab reach around an edge, in screen pixels. */
const REACH_PX = 7;

interface EdgeGeo {
  id: EdgeId;
  /** Ends of the edge (world inches). */
  a: THREE.Vector3;
  b: THREE.Vector3;
  mid: THREE.Vector3;
  /** Into the part, halfway between the two faces (world, unit). */
  inward: THREE.Vector3;
}

function edgeGeometry(p: Part): EdgeGeo[] {
  const d = localSize(p);
  const w = (v: number[]) => new THREE.Vector3(...localToWorld(p, v as [number, number, number]).map(toInches));
  return EDGES.map((e) => {
    const fa = faceFrame(e.a, d);
    const fb = faceFrame(e.b, d);
    const p0 = [0, 0, 0];
    p0[fa.n] = fa.plane;
    p0[fb.n] = fb.plane;
    const p1 = [...p0];
    p1[e.along] = d[e.along];
    const inl = [0, 0, 0];
    inl[fa.n] = fa.inward;
    inl[fb.n] = fb.inward;
    const a = w(p0);
    const b = w(p1);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const into = w([p0[0] + inl[0] * 64, p0[1] + inl[1] * 64, p0[2] + inl[2] * 64]).sub(a).normalize();
    return { id: e.id, a, b, mid, inward: into };
  });
}

/** Snap a radius to the bits you own (or common sizes), within `max`. */
function snapRadius(raw: Ticks, sizes: Ticks[], max: Ticks): Ticks {
  if (raw < sizes[0] / 2) return 0;
  const ok = sizes.filter((s) => s <= max);
  if (!ok.length) return Math.min(max, Math.max(0, Math.round(raw)));
  return ok.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
}

export function EdgeRoundHandles({ part }: { part: Part }) {
  const edges = useMemo(() => edgeGeometry(part), [part]);
  const tools = useStore((s) => s.tools);
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const [hover, setHover] = useState<EdgeId | null>(null);
  const [active, setActive] = useState<EdgeId | null>(null);
  const [label, setLabel] = useState<{ at: THREE.Vector3; text: string } | null>(null);
  const drag = useRef<{ edge: EdgeGeo; from: number; start: Part } | null>(null);
  const hits = useRef<(THREE.Mesh | null)[]>([]);
  const d = localSize(part);
  const owned = routerBitSizes(tools, "round");
  const sizes = owned.length ? owned : ROUND_OVER_SIZES;

  // Keep the grab zones a few pixels thick however far away the part is.
  useFrame(() => {
    edges.forEach((e, i) => {
      const m = hits.current[i];
      if (!m) return;
      const r = REACH_PX * worldPerPixel(camera, e.mid, height);
      m.scale.set(r, e.a.distanceTo(e.b), r);
    });
  });

  const apply = (start: Part, edge: EdgeId, size: Ticks, live: boolean) => {
    const features = setEdgeRound(start.features ?? [], edge, size, () => newId("feat"));
    const next: Part = { ...start, ...(features.length ? { features } : { features: undefined }) };
    const fn = (p: Project) => ({ ...p, parts: p.parts.map((x) => (x.id === start.id ? next : x)) });
    if (live) useStore.getState().dragUpdate(fn);
    else useStore.getState().commit(fn);
  };

  const down = (e: ThreeEvent<PointerEvent>, edge: EdgeGeo) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useStore.getState();
    const start = st.project.parts.find((x) => x.id === part.id);
    if (!start) return;
    const t = alongLine(e.ray, edge.mid, edge.inward);
    if (t === null) return;
    // Start from the rounding it has now.
    const r0 = edgeRoundOf(start.features, edge.id) / 64;
    drag.current = { edge, from: t - r0 * (Math.SQRT2 - 1), start };
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
    if (controls) controls.enabled = false;
    setActive(edge.id);
    st.beginDrag();
  };
  const move = (e: ThreeEvent<PointerEvent>) => {
    const g = drag.current;
    if (!g) return;
    e.stopPropagation();
    const t = alongLine(e.ray, g.edge.mid, g.edge.inward);
    if (t === null) return;
    // The rounded surface sits (√2 - 1) r in from the corner along the middle line, so it follows the pointer.
    const raw = (Math.max(0, t - g.from) / (Math.SQRT2 - 1)) * 64;
    const max = maxEdgeRound(g.edge.id, d);
    const r = e.nativeEvent.altKey ? Math.min(max, Math.round(raw)) : snapRadius(raw, sizes, max);
    apply(g.start, g.edge.id, r, true);
    const noBit = r > 0 && owned.length > 0 && !hasRouterBit(tools, "round", r);
    setLabel({ at: g.edge.mid, text: r > 0 ? `${formatLength(r)} round-over${noBit ? " · no bit this size" : ""}` : "Square edge" });
  };
  const up = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    drag.current = null;
    if (controls) controls.enabled = true;
    setActive(null);
    setLabel(null);
    useStore.getState().endDrag();
  };

  return (
    <>
      {edges.map((e, i) => {
        const hot = hover === e.id || active === e.id;
        const r = edgeRoundOf(part.features, e.id);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), e.b.clone().sub(e.a).normalize());
        return (
          <group key={e.id}>
            <Line points={[e.a, e.b]} color={hot ? HOT : r ? "#e0772e" : "#3b82f6"} lineWidth={hot ? 4 : 2} transparent opacity={hot ? 1 : 0.7} depthTest={hot} renderOrder={18} />
            <mesh
              ref={(m) => void (hits.current[i] = m)}
              position={e.mid}
              quaternion={q}
              onPointerOver={(ev) => {
                ev.stopPropagation();
                setHover(e.id);
                document.body.style.cursor = "grab";
              }}
              onPointerOut={() => {
                setHover((h) => (h === e.id ? null : h));
                document.body.style.cursor = "";
              }}
              onPointerDown={(ev) => down(ev, e)}
              onPointerMove={move}
              onPointerUp={up}
              onLostPointerCapture={() => drag.current && up({ stopPropagation() {} } as ThreeEvent<PointerEvent>)}
              userData={{ handle: true }}
            >
              <cylinderGeometry args={[1, 1, 1, 6]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
            </mesh>
          </group>
        );
      })}
      {(label || hover) && (
        <Html position={label?.at ?? edges.find((e) => e.id === hover)!.mid} center zIndexRange={[30, 20]} style={{ pointerEvents: "none", transform: "translateY(-30px)" }}>
          <div className="snap-hint">
            {label?.text ?? (edgeRoundOf(part.features, hover!) ? `${formatLength(edgeRoundOf(part.features, hover!))} round-over · drag to change` : "Drag in to round this edge")}
          </div>
        </Html>
      )}
    </>
  );
}
