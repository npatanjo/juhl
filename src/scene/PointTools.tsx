/**
 * Corners, edges and points in the part editor, the way a modeler works with
 * vertices (core/facets.ts does the shaping):
 *
 * - Select tool: the corners show as dots. Point at a corner, an edge or an
 *   angled face and it lights up; press to pick it (Shift adds to what's
 *   picked) and drag to move it. A corner or edge moves along whichever of
 *   the part's three directions is closest to the way you drag (Tab
 *   switches); an angled face moves square to itself. Drags snap to the
 *   grid, in line with other points, and to clean angles (15°, 22.5°, 30°,
 *   45°...); Alt moves freely. Type a number while dragging for an exact
 *   distance. Picked points get arrows: drag one, or click it to type.
 * - Point tool: click an edge or a face to add a point there (it snaps to
 *   the middle and the grid), then drag it like a corner.
 *
 * Flat faces of the box itself are left to the push and pull drag
 * (DirectDrag): this takes a press only on a dot, an edge or an angled face.
 */
import { Html, Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  hullOf,
  moveFace,
  movePoints,
  onBoxSide,
  putBack,
  rayEnters,
  shapePoints,
  snapOnEdge,
  snapOnShapeFace,
  type Hull,
  type ShapePoint,
} from "../core/facets";
import type { Axis, Vec3 } from "../core/geometry";
import { localSize, partMatrix, type BoardPart, type Project } from "../core/model";
import { shapeWithPoints } from "../core/partEdit";
import { formatLength, inches, toInches, type Ticks } from "../core/units";
import { newId } from "../core/model";
import { useStore } from "../store";
import { alongLine, AXIS_COLORS, HOT, OnScreen, SNAP_PX, TypedSize, worldPerPixel } from "./Handles";
import { dragStep, stepNote } from "./ViewRig";

const ACCENT = "#3b82f6";
/** How close (pixels) the pointer must be to pick a dot, and an edge. */
const DOT_PICK = 10;
const EDGE_PICK = 7;
/** Pixels before a press becomes a drag. */
const DEAD_ZONE = 4;

/** Set while a dot, an edge or an angled face is under the pointer, so the face tint steps aside. */
export const pointHover = { on: false };

type Target = { kind: "point"; i: number } | { kind: "edge"; e: number } | { kind: "face"; f: number } | { kind: "arrow"; axis: Axis; sign: number };

interface Drag {
  ids: number[];
  /** A part axis, or null to move square to an angled face along `dir`. */
  axis: Axis | null;
  /** Unit direction in the part's own coordinates. */
  dir: THREE.Vector3;
  /** Where the drag is measured from (world inches) and the pointer's place along the line at the start. */
  origin: THREE.Vector3;
  from: number;
  start: BoardPart;
  startPts: ShapePoint[];
  x: number;
  y: number;
  /** Where the pointer is now (client pixels). */
  px: number;
  py: number;
  moved: boolean;
  /** Fixed by the arrow it started on (Tab doesn't switch it). */
  locked: boolean;
  /** The angled face being pushed or pulled (axis null). */
  face: number | null;
  startHull: Hull | null;
  last: { delta: number; angle: number | null; snap: string | null };
}

/** Points a target picks: a dot, an edge's dots, or every dot on a face. */
function targetPoints(t: Target, h: Hull): number[] {
  if (t.kind === "arrow") return [];
  if (t.kind === "point") return [t.i];
  if (t.kind === "edge") return h.edges[t.e].on;
  return h.faces[t.f].on;
}

/**
 * Which ways the arrows on picked points point: every way for one point; for
 * several, only the ways they all sit level on (sliding an edge along itself
 * just widens the part, so those arrows would be clutter).
 */
function arrowAxes(sel: number[], P: ShapePoint[]): Axis[] {
  const all: Axis[] = [0, 1, 2];
  if (sel.length < 2) return all;
  const level = all.filter((k) => sel.every((i) => P[i].v[k] === P[sel[0]].v[k]));
  return level.length ? level : all;
}

const SNAP_LABEL: Record<string, string> = { angle: "", inline: "In line", side: "Flush", middle: "Middle", grid: "" };
const AXIS_NAME = ["along the length", "through the thickness", "across the width"];

/** A round dot sprite texture, made once. */
let dotTexture: THREE.Texture | null = null;
function roundDot(): THREE.Texture {
  if (dotTexture) return dotTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.beginPath();
  g.arc(32, 32, 26, 0, Math.PI * 2);
  g.fillStyle = "#ffffff";
  g.fill();
  dotTexture = new THREE.CanvasTexture(c);
  return dotTexture;
}

export function PointTools({ part, tool }: { part: BoardPart; tool: "select" | "point" }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const height = useThree((s) => s.size.height);
  const invalidate = useThree((s) => s.invalidate);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const picked = useStore((s) => s.editPoints);
  const dragging = useStore((s) => s.dragging);
  const d = localSize(part) as Vec3;
  const matrix = useMemo(() => new THREE.Matrix4().fromArray(partMatrix(part)), [part]);
  const pts = useMemo(() => shapePoints(part.features, d), [part.features, d[0], d[1], d[2]]);
  const hull = useMemo(() => hullOf(pts.map((p) => p.v)), [pts]);
  const sel = useMemo(() => picked.filter((i) => i < pts.length), [picked, pts.length]);

  const [hover, setHover] = useState<Target | null>(null);
  const [ghost, setGhost] = useState<{ v: Vec3; label?: string } | null>(null);
  const [hint, setHint] = useState<{ at: Vec3; text: string } | null>(null);
  const [typing, setTyping] = useState<{ initial: string; sign: number } | null>(null);
  /** Which faces turn toward the eye (dots and edges on the far side can't be picked). */
  const [facing, setFacing] = useState<boolean[]>([]);
  const drag = useRef<Drag | null>(null);
  const typedRef = useRef<((v: Ticks | null) => void) | null>(null);
  const typingNow = useRef(false);
  const typingSign = useRef(1);
  const live = useRef({ part, pts, hull, sel, tool, matrix, hover, facing });
  live.current = { part, pts, hull, sel, tool, matrix, hover, facing };

  // Which faces face the camera, checked each frame and only stored when it changes.
  useFrame(() => {
    const h = live.current.hull;
    if (!h) return;
    // The camera in the part's own ticks.
    const e = camera.position.clone().applyMatrix4(live.current.matrix.clone().invert()).multiplyScalar(64);
    const next = h.faces.map((f) => f.n[0] * e.x + f.n[1] * e.y + f.n[2] * e.z - f.c > 0);
    const cur = live.current.facing;
    if (next.length !== cur.length || next.some((x, i) => x !== cur[i])) setFacing(next);
  });

  useEffect(() => {
    const el = gl.domElement;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let press: { target: Target; x: number; y: number; ids: number[]; arrow?: { axis: Axis; sign: number } } | null = null;
    let took = false;

    const worldOf = (v: Vec3 | THREE.Vector3) => (v instanceof THREE.Vector3 ? v.clone() : new THREE.Vector3(...v)).multiplyScalar(1 / 64).applyMatrix4(live.current.matrix);
    const dirWorld = (local: THREE.Vector3) => local.clone().transformDirection(live.current.matrix);
    const screenOf = (world: THREE.Vector3) => {
      const v = world.clone().project(camera);
      const r = el.getBoundingClientRect();
      return new THREE.Vector2(((v.x + 1) / 2) * r.width + r.left, ((1 - v.y) / 2) * r.height + r.top);
    };
    const rayAt = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      return ray.ray;
    };
    const localRay = (x: number, y: number) => {
      const inv = live.current.matrix.clone().invert();
      const lr = rayAt(x, y).clone().applyMatrix4(inv);
      return { o: lr.origin.multiplyScalar(64), dir: lr.direction.normalize() };
    };
    const reachTicks = (at: Vec3) => SNAP_PX * worldPerPixel(camera, worldOf(at), height) * 64;
    const visiblePoint = (i: number) => {
      const { hull: h, facing: fc } = live.current;
      return !h || h.faces.some((f, k) => fc[k] && f.on.includes(i));
    };

    /** What's under the pointer: a dot, then an edge, then an angled face. */
    const pick = (x: number, y: number): Target | null => {
      const { pts: P, hull: h, facing: fc, part: p } = live.current;
      if (!h) return null;
      const m = new THREE.Vector2(x, y);
      let best: { i: number; d: number } | null = null;
      P.forEach((q, i) => {
        if (!visiblePoint(i)) return;
        const dd = screenOf(worldOf(q.v)).distanceTo(m);
        if (dd <= DOT_PICK && (!best || dd < best.d)) best = { i, d: dd };
      });
      // A dot right under the pointer wins over an arrow that crosses it; else the arrow.
      const dot = best as { i: number; d: number } | null;
      if (dot && dot.d <= DOT_PICK / 2) return { kind: "point", i: dot.i };
      const arrow = arrowAt(m);
      if (arrow) return arrow;
      if (dot) return { kind: "point", i: dot.i };
      let bestE: { e: number; d: number } | null = null;
      h.edges.forEach((e, k) => {
        if (!e.faces.some((f) => fc[f])) return;
        const a = screenOf(worldOf(P[e.a].v));
        const b = screenOf(worldOf(P[e.b].v));
        const ab = b.clone().sub(a);
        const t = Math.max(0, Math.min(1, m.clone().sub(a).dot(ab) / Math.max(1e-6, ab.lengthSq())));
        const dd = a.clone().addScaledVector(ab, t).distanceTo(m);
        if (dd <= EDGE_PICK && (!bestE || dd < bestE.d)) bestE = { e: k, d: dd };
      });
      if (bestE) return { kind: "edge", e: (bestE as { e: number }).e };
      const { o, dir } = localRay(x, y);
      const hit = rayEnters(h, [o.x, o.y, o.z], [dir.x, dir.y, dir.z]);
      if (hit && !onBoxSide(h.faces[hit.face], localSize(p))) return { kind: "face", f: hit.face };
      return null;
    };

    /** The arrows on the picked points, found on screen (they're drawn a fixed number of pixels long). */
    const arrowAt = (m: THREE.Vector2): Target | null => {
      const { sel: S, pts: P, tool: t } = live.current;
      if (!S.length || t !== "select") return null;
      const c = new THREE.Vector3();
      for (const i of S) c.add(new THREE.Vector3(...P[i].v));
      c.multiplyScalar(1 / S.length);
      const cw = worldOf(c);
      const px = worldPerPixel(camera, cw, height);
      let best: { t: Target; d: number } | null = null;
      for (const axis of arrowAxes(S, P))
        for (const sign of [1, -1]) {
          const u = new THREE.Vector3(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
          const w = dirWorld(u);
          const a = screenOf(cw.clone().addScaledVector(w, ARROW_FROM * px));
          const b = screenOf(cw.clone().addScaledVector(w, ARROW_TO * px));
          const ab = b.clone().sub(a);
          if (ab.length() < 8) continue; // pointing at the eye: can't be grabbed
          const tt = Math.max(0, Math.min(1, m.clone().sub(a).dot(ab) / ab.lengthSq()));
          const dd = a.clone().addScaledVector(ab, tt).distanceTo(m);
          if (dd <= 8 && (!best || dd < best.d)) best = { t: { kind: "arrow", axis, sign }, d: dd };
        }
      return best ? (best as { t: Target }).t : null;
    };

    /** The Point tool: where a new point would go. */
    const ghostAt = (x: number, y: number): { v: Vec3; label?: string } | null => {
      const { pts: P, hull: h, facing: fc, part: p } = live.current;
      const g = dragStep();
      if (!h) return null;
      const dims = localSize(p);
      const V = P.map((q) => q.v);
      const m = new THREE.Vector2(x, y);
      // On an edge (within a few pixels of it), else on whichever face the pointer is over.
      let bestE: { e: number; d: number; s: number } | null = null;
      h.edges.forEach((e, k) => {
        if (!e.faces.some((f) => fc[f])) return;
        const A = worldOf(V[e.a]);
        const B = worldOf(V[e.b]);
        const a = screenOf(A);
        const b = screenOf(B);
        const ab = b.clone().sub(a);
        const t = Math.max(0, Math.min(1, m.clone().sub(a).dot(ab) / Math.max(1e-6, ab.lengthSq())));
        const dd = a.clone().addScaledVector(ab, t).distanceTo(m);
        if (dd <= EDGE_PICK && (!bestE || dd < bestE.d)) {
          // Where along the edge, in ticks, from the pointer's ray (not the screen, which foreshortens).
          const dirW = B.clone().sub(A);
          const len = dirW.length();
          const s = alongLine(rayAt(x, y), A, dirW.normalize());
          bestE = { e: k, d: dd, s: s === null ? t * len * 64 : Math.max(0, Math.min(len, s)) * 64 };
        }
      });
      if (bestE) {
        const be = bestE as { e: number; s: number };
        const e = h.edges[be.e];
        const r = snapOnEdge(V, e.a, e.b, be.s, g, reachTicks(V[e.a]));
        const from = (k: number) => Math.round(Math.hypot(...r.v.map((c, i) => c - V[k][i])));
        return { v: r.v, label: r.label ?? `${formatLength(Math.min(from(e.a), from(e.b)))} from the corner` };
      }
      const { o, dir } = localRay(x, y);
      const hit = rayEnters(h, [o.x, o.y, o.z], [dir.x, dir.y, dir.z]);
      if (!hit) return null;
      const at: Vec3 = [o.x + dir.x * hit.t, o.y + dir.y * hit.t, o.z + dir.z * hit.t];
      const r = snapOnShapeFace(at, h.faces[hit.face], V, dims, g, reachTicks(at));
      return { v: r.v, label: r.label ?? "On the face" };
    };

    /** Which part axis best matches a drag on screen from a point. */
    const bestAxis = (at: THREE.Vector3, dx: number, dy: number): Axis => {
      const a = screenOf(at);
      let best: Axis = 0;
      let score = -1;
      for (const ax of [0, 1, 2] as Axis[]) {
        const u = new THREE.Vector3(ax === 0 ? 1 : 0, ax === 1 ? 1 : 0, ax === 2 ? 1 : 0);
        const b = screenOf(at.clone().add(dirWorld(u).multiplyScalar(1)));
        const s = b.sub(a);
        const len = s.length();
        if (len < 1e-3) continue;
        const sc = (Math.abs(s.x * dx + s.y * dy) / (len * Math.hypot(dx, dy))) * Math.min(1, len / 25);
        if (sc > score) [score, best] = [sc, ax];
      }
      return best;
    };

    const beginDrag = (ids: number[], target: Target | null, x: number, y: number, x0: number, y0: number) => {
      const arrow = target?.kind === "arrow" ? target : undefined;
      const { pts: P, hull: h, part: p } = live.current;
      if (!ids.length || !h) return false;
      const c = new THREE.Vector3();
      for (const i of ids) c.add(new THREE.Vector3(...P[i].v));
      c.multiplyScalar(1 / ids.length);
      // Grabbed a dot or an edge: measure from the point under the pointer, so it stays under it.
      const at = target?.kind === "point" ? new THREE.Vector3(...P[target.i].v) : c;
      const origin = worldOf(at);
      let axis: Axis | null;
      let dir: THREE.Vector3;
      if (target?.kind === "face" && !arrow) {
        const n = h.faces[target.f].n;
        axis = null;
        dir = new THREE.Vector3(...n).normalize();
      } else {
        axis = arrow ? arrow.axis : bestAxis(origin, x - x0, y - y0);
        const sign = arrow ? arrow.sign : 1;
        dir = new THREE.Vector3(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
      }
      // Measured from where the press was, so the first bit of the move counts.
      const from = alongLine(rayAt(x0, y0), origin, dirWorld(dir));
      if (from === null) return false;
      const face = target?.kind === "face" && !arrow ? target.f : null;
      drag.current = { ids, axis, dir, origin, from, start: p, startPts: P, x: x0, y: y0, px: x, py: y, moved: false, locked: !!arrow, face, startHull: h, last: { delta: 0, angle: null, snap: null } };
      if (controls) controls.enabled = false;
      useStore.getState().beginDrag();
      return true;
    };

    /** Apply a move of `raw` ticks along the drag (snapped unless free). */
    const apply = (raw: number, free: boolean, exact = false) => {
      const g = drag.current;
      if (!g) return;
      const dims = localSize(g.start);
      const V = g.startPts.map((q) => q.v);
      let moved: Vec3[];
      let info: { delta: number; angle: number | null; snap: string | null };
      if (g.axis !== null) {
        // Along the axis itself (an arrow pointing the other way measures backwards).
        const sign = g.dir.getComponent(g.axis) < 0 ? -1 : 1;
        const m = movePoints(V, g.ids, g.axis, raw * sign, dims, { grid: dragStep(), reach: exact ? 0 : reachTicks(V[g.ids[0]]), free: free || exact, angles: !free && !exact });
        moved = m.pts;
        info = { delta: m.delta, angle: m.angle, snap: m.snap };
      } else if (g.face !== null && g.startHull) {
        // An angled face: slides square to itself, keeping its slope.
        // A typed distance is how far it slides along the edges, as the hint shows.
        const m = moveFace(V, g.startHull, g.face, raw, dims, { step: free ? 0 : exact ? 1 : dragStep(), slide: exact });
        moved = m.pts;
        info = { delta: Math.round(m.slide), angle: null, snap: null };
      } else {
        const step = free || exact ? 1 : dragStep();
        const delta = Math.round(raw / step) * step;
        moved = V.map((v, i) => (g.ids.includes(i) ? ([0, 1, 2].map((k) => Math.round(v[k] + g.dir.getComponent(k) * delta)) as Vec3) : v));
        info = { delta, angle: null, snap: null };
      }
      g.last = info;
      const next = shapeWithPoints(
        g.start,
        g.startPts.map((q, i) => ({ ...q, v: moved[i] })),
        newId("cut"),
      );
      useStore.getState().dragUpdate((pr: Project) => ({ ...pr, parts: pr.parts.map((x) => (x.id === next.id ? next : x)) }));
      const where = moved[g.ids[0]];
      const parts = [formatLength(Math.abs(info.delta))];
      if (info.angle !== null) parts.push(`${Math.round(info.angle * 10) / 10}°`);
      const snapText = info.snap ? SNAP_LABEL[info.snap] : "";
      if (snapText) parts.unshift(snapText);
      const along = g.axis !== null ? ` ${AXIS_NAME[g.axis]}` : g.face !== null ? (info.delta >= 0 ? " out along the edges" : " in along the edges") : "";
      setHint({ at: where, text: parts.join(" · ") + along + (snapText || free || exact ? "" : stepNote()) });
      invalidate();
    };

    const startTyping = (initial: string, sign: number) => {
      typingNow.current = true;
      typingSign.current = sign;
      setTyping({ initial, sign });
    };
    const finish = (commit: boolean) => {
      const g = drag.current;
      drag.current = null;
      typingNow.current = false;
      if (controls) controls.enabled = true;
      setHint(null);
      setTyping(null);
      document.body.style.cursor = "";
      if (!g) return;
      const st = useStore.getState();
      if (commit) st.endDrag();
      else st.cancelDrag();
    };

    const down = (e: PointerEvent) => {
      took = false;
      if (e.button !== 0 || e.target !== el || drag.current) return;
      const st = useStore.getState();
      if (st.measuring || st.dragging) return;
      const { tool: t, hull: h, pts: P, part: p } = live.current;
      if (t === "point") {
        const gh = ghostAt(e.clientX, e.clientY);
        if (!gh) return;
        took = true;
        e.stopPropagation();
        e.preventDefault();
        if (P.some((q) => q.v[0] === gh.v[0] && q.v[1] === gh.v[1] && q.v[2] === gh.v[2])) return;
        st.setShapePoints(p.id, [...P, { v: gh.v }]);
        // Pick the new point and go back to Select, ready to drag it.
        const after = shapePoints(useStore.getState().project.parts.find((x) => x.id === p.id)?.features, localSize(p));
        const idx = after.findIndex((q) => q.corner === undefined && q.v[0] === gh.v[0] && q.v[1] === gh.v[1] && q.v[2] === gh.v[2]);
        st.setEditTool("select");
        if (idx >= 0) useStore.getState().pickPoints([idx]);
        setGhost(null);
        return;
      }
      const target = pick(e.clientX, e.clientY);
      if (!target || !h) {
        // A press anywhere else (a flat face, empty space) lets go of the picked points.
        if (!e.shiftKey && live.current.sel.length) st.pickPoints([]);
        return;
      }
      took = true;
      e.stopPropagation();
      e.preventDefault();
      if (target.kind === "arrow") {
        // An arrow: drag along it, or click it to type how far.
        if (!beginDrag(live.current.sel, target, e.clientX, e.clientY, e.clientX, e.clientY)) return;
        document.body.style.cursor = "grabbing";
        return;
      }
      const ids = targetPoints(target, h);
      const cur = live.current.sel;
      // Press picks, like everywhere else in the app; Shift adds (or takes away).
      let next: number[];
      if (e.shiftKey) {
        st.pickPoints(ids, true);
        next = useStore.getState().editPoints;
      } else if (ids.every((i) => cur.includes(i))) next = cur;
      else {
        st.pickPoints(ids);
        next = ids;
      }
      st.setViewOption({ pickedFace: null });
      if (st.selectedFeature) st.selectFeature(null);
      press = { target, x: e.clientX, y: e.clientY, ids: next };
    };

    const move = (e: PointerEvent) => {
      const g = drag.current;
      if (g) {
        e.stopPropagation();
        if (typingNow.current) return;
        if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < DEAD_ZONE) return;
        g.moved = true;
        g.px = e.clientX;
        g.py = e.clientY;
        const t = alongLine(rayAt(e.clientX, e.clientY), g.origin, dirWorld(g.dir));
        if (t === null) return;
        apply((t - g.from) * 64, e.altKey);
        return;
      }
      if (press) {
        e.stopPropagation();
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DEAD_ZONE) return;
        const pr = press;
        press = null;
        // Shift-pressing something already picked takes it away: don't drag what's left.
        if (!pr.ids.length || (pr.target.kind !== "arrow" && !targetPoints(pr.target, live.current.hull!).some((i) => pr.ids.includes(i)))) return;
        if (!beginDrag(pr.ids, pr.target, e.clientX, e.clientY, pr.x, pr.y)) return;
        document.body.style.cursor = "grabbing";
        const g2 = drag.current!;
        g2.moved = true;
        const t = alongLine(rayAt(e.clientX, e.clientY), g2.origin, dirWorld(g2.dir));
        if (t !== null) apply((t - g2.from) * 64, e.altKey);
        return;
      }
      if (e.buttons & 7) return;
      if (e.target !== el) {
        pointHover.on = false;
        setHover(null);
        setGhost(null);
        return;
      }
      if (live.current.tool === "point") {
        const gh = ghostAt(e.clientX, e.clientY);
        pointHover.on = !!gh;
        setGhost(gh);
        return;
      }
      const t = pick(e.clientX, e.clientY);
      pointHover.on = !!t;
      const h0 = live.current.hover;
      if (JSON.stringify(t) !== JSON.stringify(h0)) setHover(t);
      // Only clear the cursor this set (a selected part's own "move" cursor stays).
      if (t) document.body.style.cursor = "grab";
      else if (document.body.style.cursor === "grab") document.body.style.cursor = "";
    };

    const up = (e: PointerEvent) => {
      if (press) {
        press = null;
        e.stopPropagation();
        return;
      }
      const g = drag.current;
      if (!g) {
        if (took) e.stopPropagation();
        return;
      }
      e.stopPropagation();
      if (typingNow.current) return;
      if (!g.moved && g.locked) {
        // Clicked an arrow: type the distance.
        const c: Vec3 = [0, 1, 2].map((k) => g.ids.reduce((a, i) => a + g.startPts[i].v[k], 0) / g.ids.length) as Vec3;
        setHint({ at: c, text: `How far ${g.axis !== null ? AXIS_NAME[g.axis] : ""}` });
        startTyping("", 1);
        return;
      }
      finish(true);
    };
    const click = (e: MouseEvent) => {
      if (took) {
        e.stopPropagation();
        took = false;
      }
    };
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      const g = drag.current;
      if (g) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          finish(false);
          return;
        }
        if (e.key === "Tab" && g.axis !== null && !g.locked) {
          // Move along the next direction instead.
          e.preventDefault();
          e.stopImmediatePropagation();
          const ax = ((g.axis + 1) % 3) as Axis;
          g.axis = ax;
          g.dir = new THREE.Vector3(ax === 0 ? 1 : 0, ax === 1 ? 1 : 0, ax === 2 ? 1 : 0);
          // Measured from the press, to where the pointer is now: the move shows right away.
          const t0 = alongLine(rayAt(g.x, g.y), g.origin, dirWorld(g.dir));
          g.from = t0 ?? 0;
          const t = alongLine(rayAt(g.px, g.py), g.origin, dirWorld(g.dir));
          apply(t0 !== null && t !== null ? (t - t0) * 64 : 0, false);
          return;
        }
        if (/^[0-9.\-]$/.test(e.key) && g.moved && !typingNow.current) {
          e.preventDefault();
          e.stopImmediatePropagation();
          // Along the way it was being dragged (on screen, if it hasn't moved yet).
          let along = g.axis !== null ? Math.sign(g.last.delta) * (g.dir.getComponent(g.axis) < 0 ? -1 : 1) : Math.sign(g.last.delta);
          if (!along) {
            const a = screenOf(g.origin);
            const b = screenOf(g.origin.clone().add(dirWorld(g.dir)));
            along = Math.sign((b.x - a.x) * (g.px - g.x) + (b.y - a.y) * (g.py - g.y));
          }
          startTyping(e.key, along || 1);
        }
        return;
      }
    };

    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    typedRef.current = (v) => {
      const g = drag.current;
      if (!g) return;
      if (v === null) return finish(false);
      apply(v * typingSign.current, false, true);
      finish(true);
    };
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key, true);
      pointHover.on = false;
      document.body.style.cursor = "";
      if (drag.current) finish(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, gl, height, controls]);

  // A new tool or part starts with nothing under the pointer.
  useEffect(() => {
    setHover(null);
    setGhost(null);
    pointHover.on = false;
  }, [tool, part.id]);

  if (!hull) return null;
  const V = pts.map((p) => p.v);
  const L = (v: Vec3) => new THREE.Vector3(...v.map(toInches));
  const visible = (i: number) => hull.faces.some((f, k) => facing[k] && f.on.includes(i));
  const selSet = new Set(sel);
  const hoverIds = hover ? targetPoints(hover, hull) : [];
  const edgeLines = (pred: (a: number, b: number) => boolean) =>
    hull.edges.filter((e) => pred(e.a, e.b) && e.faces.some((f) => facing[f])).flatMap((e) => [L(V[e.a]), L(V[e.b])]);
  const selEdges = edgeLines((a, b) => selSet.has(a) && selSet.has(b));
  const hoverEdge = hover?.kind === "edge" ? [L(V[hull.edges[hover.e].a]), L(V[hull.edges[hover.e].b])] : [];
  const angled = hull.faces.map((f, k) => ({ f, k })).filter(({ f }) => !onBoxSide(f, d));
  const showDots = V.map((v, i) => ({ v, i })).filter(({ i }) => visible(i));
  const center = sel.length ? sel.reduce((a, i) => a.add(L(V[i])), new THREE.Vector3()).multiplyScalar(1 / sel.length) : null;
  const added = sel.filter((i) => pts[i]?.corner === undefined).length;
  const moved = sel.filter((i) => pts[i]?.corner !== undefined).length;

  return (
    <group matrix={matrix} matrixAutoUpdate={false}>
      {/* Angled faces: a faint outline so they read as faces you can grab. */}
      {angled.map(({ f, k }) => (
        <FacePoly key={k} pts={f.loop.map((i) => L(V[i]))} hot={hover?.kind === "face" && hover.f === k} picked={f.on.every((i) => selSet.has(i))} />
      ))}
      {selEdges.length > 0 && <Line points={selEdges} segments color={ACCENT} lineWidth={3} depthTest={false} renderOrder={24} />}
      {hoverEdge.length > 0 && <Line points={hoverEdge} color={HOT} lineWidth={3.5} depthTest={false} renderOrder={25} />}
      <DotCloud points={showDots.filter(({ i }) => !selSet.has(i) && !hoverIds.includes(i)).map(({ v }) => L(v))} color="#ffffff" ring size={9} />
      <DotCloud points={showDots.filter(({ i }) => selSet.has(i)).map(({ v }) => L(v))} color={ACCENT} size={11} />
      <DotCloud points={hoverIds.filter((i) => visible(i)).map((i) => L(V[i]))} color={HOT} size={12} />
      {ghost && tool === "point" && (
        <>
          <DotCloud points={[L(ghost.v)]} color={HOT} size={11} />
          <Html position={L(ghost.v)} zIndexRange={[30, 20]} style={{ pointerEvents: "none", transform: "translate(14px, -34px)" }}>
            <div className="snap-hint sketch-hint">{ghost.label ? `${ghost.label} · click to add a point` : "Click to add a point"}</div>
          </Html>
        </>
      )}
      {center && !dragging && tool === "select" && <PointArrows at={center} axes={arrowAxes(sel, pts)} hot={hover?.kind === "arrow" ? hover : null} />}
      {center && !dragging && tool === "select" && (
        <Html position={center} zIndexRange={[30, 20]} style={{ transform: "translate(-50%, 44px)" }}>
          <div className="point-chip" onPointerDown={(e) => e.stopPropagation()}>
            <span>
              {sel.length} point{sel.length === 1 ? "" : "s"}
            </span>
            {(moved > 0 || added > 0) && (
              <button
                className="link"
                title={added ? "Put moved corners back and remove added points (Delete)" : "Put these corners back (Delete)"}
                onClick={() => {
                  const st = useStore.getState();
                  st.setShapePoints(part.id, putBack(pts, sel, d));
                  st.pickPoints([]);
                }}
              >
                {added && !moved ? "Remove" : "Put back"}
              </button>
            )}
          </div>
        </Html>
      )}
      {hint && (
        <Html position={L(hint.at)} zIndexRange={[30, 20]} style={{ pointerEvents: typing ? "auto" : "none", transform: "translate(16px, -38px)" }}>
          {typing ? (
            <TypedSize label="Move" value={0} initial={typing.initial} min={-inches(240)} max={inches(240)} onDone={(v) => typedRef.current?.(v)} />
          ) : (
            <div className="snap-hint">
              {hint.text} <span className="hint-sub">type to enter{drag.current?.axis !== null && !drag.current?.locked ? " · Tab: other way" : ""}</span>
            </div>
          )}
        </Html>
      )}
    </group>
  );
}

/** Dots that stay the same size on screen. */
function DotCloud({ points, color, size, ring }: { points: THREE.Vector3[]; color: string; size: number; ring?: boolean }) {
  const geo = useMemo(() => new THREE.BufferGeometry().setFromPoints(points), [points]);
  useEffect(() => () => geo.dispose(), [geo]);
  if (!points.length) return null;
  return (
    <group>
      {ring && (
        <points geometry={geo} renderOrder={26}>
          <pointsMaterial color={ACCENT} map={roundDot()} alphaTest={0.5} size={size + 3} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
        </points>
      )}
      <points geometry={geo} renderOrder={27}>
        <pointsMaterial color={color} map={roundDot()} alphaTest={0.5} size={size} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
      </points>
    </group>
  );
}

/** An angled face: a faint fill and outline, brighter when pointed at or picked. */
function FacePoly({ pts, hot, picked }: { pts: THREE.Vector3[]; hot: boolean; picked: boolean }) {
  const geo = useMemo(() => {
    const tri: THREE.Vector3[] = [];
    for (let i = 1; i + 1 < pts.length; i++) tri.push(pts[0], pts[i], pts[i + 1]);
    return new THREE.BufferGeometry().setFromPoints(tri);
  }, [pts]);
  useEffect(() => () => geo.dispose(), [geo]);
  const color = hot ? HOT : ACCENT;
  return (
    <group>
      {(hot || picked) && (
        <mesh geometry={geo} renderOrder={15}>
          <meshBasicMaterial color={color} transparent opacity={hot ? 0.22 : 0.14} side={THREE.DoubleSide} depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} />
        </mesh>
      )}
      <Line points={[...pts, pts[0]]} color={color} lineWidth={hot || picked ? 2 : 1} transparent opacity={hot || picked ? 0.95 : 0.45} renderOrder={16} />
    </group>
  );
}

/** How far out the arrows on picked points run (pixels from the middle of the points). */
const ARROW_FROM = 16;
const ARROW_TO = 46;

/** Arrows on the picked points, along the part's three directions: drag one to move along it, click it to type (picked on screen, see arrowAt). */
function PointArrows({ at, axes, hot }: { at: THREE.Vector3; axes: Axis[]; hot: { axis: Axis; sign: number } | null }) {
  const arrows: { axis: Axis; sign: number }[] = [];
  for (const axis of axes) for (const sign of [1, -1]) arrows.push({ axis, sign });
  const shaft = ARROW_TO - ARROW_FROM - 10;
  return (
    <OnScreen position={at}>
      {arrows.map(({ axis, sign }) => {
        const dir = new THREE.Vector3(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const on = hot?.axis === axis && hot.sign === sign;
        const color = on ? HOT : AXIS_COLORS[axis];
        return (
          <group key={`${axis}${sign}`} quaternion={q} scale={on ? 1.15 : 1}>
            <mesh position={[0, ARROW_FROM + shaft / 2, 0]} renderOrder={30} raycast={() => null}>
              <cylinderGeometry args={[1.1, 1.1, shaft, 8]} />
              <meshBasicMaterial color={color} depthTest={false} transparent toneMapped={false} />
            </mesh>
            <mesh position={[0, ARROW_TO - 5, 0]} renderOrder={30} raycast={() => null}>
              <coneGeometry args={[4.2, 10, 16]} />
              <meshBasicMaterial color={color} depthTest={false} transparent toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </OnScreen>
  );
}
