/**
 * Round or chamfer edges right in the 3D view: with Round edges on
 * (right-click a board, the smart bar, or Fillet / Chamfer in the part
 * editor), every edge of the selected board can be grabbed and dragged inward
 * to round it over (or chamfer it, when the store's edgeShape is "chamfer"). The radius snaps to the round-over bits
 * you own (My tools), or common sizes without a router; hold Alt for any
 * size. Drag back out to take the rounding off.
 *
 * Several boards can be in Round mode at once, and an edge that carries on
 * across a joint onto another board (the outside of a mitered corner) is
 * rounded along its whole run, the way a router follows it (core/edgeChain).
 */
import { Html, Line } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { EDGES, edgeProfileOf, faceFrame, maxEdgeRound, setEdgeProfile, type EdgeId, type EdgeShape } from "../core/features";
import { edgeChain, edgeSpan, type EdgeRef } from "../core/edgeChain";
import { localSize, localToWorld, newId, type Part, type Project } from "../core/model";
import { hasRouterBit, ROUND_OVER_SIZES, routerBitSizes } from "../core/tools";
import { inches } from "../core/units";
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
    const [p0, p1] = edgeSpan(p, e.id);
    const inl = [0, 0, 0];
    inl[fa.n] = fa.inward;
    inl[fb.n] = fb.inward;
    const a = w(p0 as number[]);
    const b = w(p1 as number[]);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const into = w([p0[0] + inl[0] * 64, p0[1] + inl[1] * 64, p0[2] + inl[2] * 64]).sub(a).normalize();
    return { id: e.id, a, b, mid, inward: into };
  });
}

/** Chamfer sizes to snap to: every 1/16" (a chamfer bit cuts any size up to its own). */
const CHAMFER_SIZES: Ticks[] = Array.from({ length: 16 }, (_, i) => inches((i + 1) / 16));

/**
 * How far in from the corner, along the line halfway between the two faces,
 * the cut surface sits for a size of 1: a round-over's curve at (√2 - 1) r, a
 * chamfer's flat at s / √2. Dividing by it makes the edge follow the pointer.
 */
const SURFACE_IN: Record<EdgeShape, number> = { round: Math.SQRT2 - 1, chamfer: Math.SQRT1_2 };

const SHAPE_NAME: Record<EdgeShape, string> = { round: "round-over", chamfer: "chamfer" };

/** Snap a size to the bits you own (or common sizes), within `max`. */
function snapRadius(raw: Ticks, sizes: Ticks[], max: Ticks): Ticks {
  if (raw < sizes[0] / 2) return 0;
  const ok = sizes.filter((s) => s <= max);
  if (!ok.length) return Math.min(max, Math.max(0, Math.round(raw)));
  return ok.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
}

export function EdgeRoundHandles({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p) => (
        <PartEdges key={p.id} part={p} />
      ))}
    </>
  );
}

function PartEdges({ part }: { part: Part }) {
  const edges = useMemo(() => edgeGeometry(part), [part]);
  const tools = useStore((s) => s.tools);
  const shape = useStore((s) => s.edgeShape);
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const [hover, setHover] = useState<EdgeId | null>(null);
  const [active, setActive] = useState<EdgeId | null>(null);
  const [label, setLabel] = useState<{ at: THREE.Vector3; text: string } | null>(null);
  const drag = useRef<{ edge: EdgeGeo; from: number; start: Project; chain: EdgeRef[] } | null>(null);
  const hits = useRef<(THREE.Mesh | null)[]>([]);
  const d = localSize(part);
  const owned = routerBitSizes(tools, shape);
  const sizes = shape === "chamfer" ? CHAMFER_SIZES : owned.length ? owned : ROUND_OVER_SIZES;
  /** The size of this shape on an edge now (0 if it's square or has the other shape). */
  const sizeOn = (features: Part["features"], edge: EdgeId) => {
    const p = edgeProfileOf(features, edge);
    return p?.profile === shape ? p.size : 0;
  };

  // Keep the grab zones a few pixels thick however far away the part is.
  useFrame(() => {
    edges.forEach((e, i) => {
      const m = hits.current[i];
      if (!m) return;
      const r = REACH_PX * worldPerPixel(camera, e.mid, height);
      m.scale.set(r, e.a.distanceTo(e.b), r);
    });
  });

  /** Round `edge` and every edge that carries on from it across touching boards. */
  const apply = (start: Project, chain: EdgeRef[], size: Ticks) => {
    const byId = new Map(start.parts.map((p) => [p.id, p]));
    const next = new Map<string, Part>();
    for (const r of chain) {
      const p = next.get(r.partId) ?? byId.get(r.partId);
      if (!p) continue;
      const cap = maxEdgeRound(r.edge, localSize(p));
      const features = setEdgeProfile(p.features ?? [], r.edge, Math.min(size, cap), shape, () => newId("feat"));
      next.set(p.id, { ...p, ...(features.length ? { features } : { features: undefined }) });
    }
    useStore.getState().dragUpdate((pr: Project) => ({ ...pr, parts: pr.parts.map((x) => next.get(x.id) ?? x) }));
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
    const r0 = sizeOn(start.features, edge.id) / 64;
    const chain = edgeChain(st.project.parts, { partId: start.id, edge: edge.id });
    drag.current = { edge, from: t - r0 * SURFACE_IN[shape], start: st.project, chain };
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
    const raw = (Math.max(0, t - g.from) / SURFACE_IN[shape]) * 64;
    const max = maxEdgeRound(g.edge.id, d);
    const r = e.nativeEvent.altKey ? Math.min(max, Math.round(raw)) : snapRadius(raw, sizes, max);
    apply(g.start, g.chain, r);
    const noBit = r > 0 && owned.length > 0 && !hasRouterBit(tools, shape, r);
    const run = g.chain.length > 1 ? ` · ${g.chain.length} edges, across the joint` : "";
    setLabel({ at: g.edge.mid, text: r > 0 ? `${formatLength(r)} ${SHAPE_NAME[shape]}${run}${noBit ? " · no bit this size" : ""}` : "Square edge" });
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
        const r = edgeProfileOf(part.features, e.id);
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
            {label?.text ?? hoverText(part, hover!, shape)}
          </div>
        </Html>
      )}
    </>
  );
}

function hoverText(part: Part, edge: EdgeId, shape: EdgeShape): string {
  const p = edgeProfileOf(part.features, edge);
  if (p?.profile === shape) return `${formatLength(p.size)} ${SHAPE_NAME[shape]} · drag to change`;
  if (p) return `${formatLength(p.size)} ${p.profile === "cove" ? "cove" : SHAPE_NAME[p.profile]} · drag in to make it a ${SHAPE_NAME[shape]}`;
  return shape === "round" ? "Drag in to round this edge" : "Drag in to chamfer this edge";
}
