/**
 * App state: the design (with undo/redo), the selection, view settings, and
 * the tool library.
 */
import { create } from "zustand";
import { getStock } from "./core/catalog";
import { defaultFeature, faceFrame, type FaceId, type Feature, type FeatureType } from "./core/features";
import { qconj, qFromAxisAngle, qmul, qnormalize, qrot, type Quat } from "./core/frame";
import { center, unionBoxes, type Axis, type Box, type Vec3 } from "./core/geometry";
import {
  defaultTenon,
  halfLapAxis,
  housingFeature,
  jointGeometry,
  miterCut,
  needsOverlap,
  overlapBox,
  recommendCount,
  recommendScrew,
  tenonGeometry,
} from "./core/joints";
import { mirrorFeatures } from "./core/mirror";
import {
  emptyProject,
  localSize,
  makePart,
  newId,
  normalizePart,
  partFrame,
  partWorldBox,
  type Joint,
  type JointType,
  type Part,
  type Project,
} from "./core/model";
import { loadTools, saveTools, type Tool } from "./core/tools";
import { inches } from "./core/units";

export type ViewName = "3d" | "top" | "front" | "side";
export type Screen = "design" | "plan" | "tools";
export type GizmoMode = "move" | "rotate";

const HISTORY_LIMIT = 200;

export interface FeatureRef {
  partId: string;
  featureId: string;
}

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  /** Path of the open file in the desktop app (null when unsaved). */
  filePath: string | null;
  dirty: boolean;

  selection: string[];
  selectedJoint: string | null;
  /** The feature open in the part panel (highlighted in 3D). */
  selectedFeature: FeatureRef | null;
  /** A face picked by clicking the selected part, offered when adding a cut. */
  pickedFace: { partId: string; face: FaceId } | null;
  /** A face being pointed at in the panel (tinted in 3D). */
  hoverFace: { partId: string; face: FaceId } | null;
  view: ViewName;
  viewNonce: number; // bumps to re-apply the same view
  screen: Screen;
  tools: Tool[];
  /** While dragging, edits are live but only one history entry is kept. */
  dragging: boolean;

  // view options (not saved with the design)
  gizmo: GizmoMode;
  /** Snap for the rotate handles and the "rotate by" buttons, in degrees. */
  angleStep: number;
  xray: boolean;
  showLabels: boolean;
  /** Show only these parts (null = everything). */
  isolated: string[] | null;
  renderMode: boolean;
  measuring: boolean;
  clipboard: { parts: Part[]; joints: Joint[] } | null;

  // design edits
  commit: (fn: (p: Project) => Project) => void;
  beginDrag: () => void;
  dragUpdate: (fn: (p: Project) => Project) => void;
  endDrag: () => void;
  undo: () => void;
  redo: () => void;

  addPart: (stockId: string, opts?: Partial<Part>) => void;
  updatePart: (id: string, patch: Partial<Part>) => void;
  updateParts: (ids: string[], patch: Partial<Part>) => void;
  deleteSelection: () => void;
  duplicateSelection: () => void;
  copySelection: () => void;
  paste: () => void;
  /** Quarter turn about a world axis, keeping the selection's corner in place. */
  rotateSelection: (axis: Axis) => void;
  /** Any angle about a world axis through the selection's center, keeping it on the same floor level. */
  rotateSelectionBy: (axis: Axis, degrees: number) => void;
  /** Set a part's angles (turn / tilt / lean) by rotating it about its center. */
  setPartFrame: (id: string, frame: Quat) => void;
  mirrorSelection: (axis: Axis) => void;
  moveSelectionBy: (delta: Vec3) => void;
  dropSelectionToFloor: () => void;
  hideSelection: () => void;
  showAll: () => void;
  isolateSelection: () => void;

  addFeature: (partId: string, type: FeatureType) => void;
  updateFeature: (partId: string, featureId: string, patch: Partial<Feature>) => void;
  removeFeature: (partId: string, featureId: string) => void;
  selectFeature: (ref: FeatureRef | null) => void;

  addJoint: (type: JointType) => string | null;
  updateJoint: (id: string, patch: Partial<Joint>) => void;
  deleteJoint: (id: string) => void;

  select: (id: string | null, additive?: boolean) => void;
  selectMany: (ids: string[], additive?: boolean) => void;
  selectAll: () => void;
  selectJoint: (id: string | null) => void;
  setView: (v: ViewName) => void;
  setScreen: (s: Screen) => void;
  setViewOption: (patch: Partial<Pick<State, "gizmo" | "angleStep" | "xray" | "showLabels" | "renderMode" | "measuring" | "pickedFace" | "hoverFace">>) => void;

  newProject: () => void;
  loadProject: (p: Project, path: string | null) => void;
  markSaved: (path: string | null) => void;
  renameProject: (name: string) => void;

  setTools: (tools: Tool[]) => void;
}

/** Place a new part so it sits on the floor to the right of everything else. */
function freeSpot(project: Project): Vec3 {
  const all = unionBoxes(project.parts.map(partWorldBox));
  if (!all) return [0, 0, 0];
  return [Math.round(all.max[0]) + inches(2), 0, Math.round(all.min[2])];
}

const selectedParts = (project: Project, ids: string[]) => project.parts.filter((x) => ids.includes(x.id));

/** Move parts by a world offset (ticks). Parts at an angle move within their frame. */
export function translateParts(parts: Part[], delta: Vec3): Part[] {
  return parts.map((p) => {
    const d = p.frame ? qrot(qconj(p.frame), delta) : delta;
    return { ...p, pos: [p.pos[0] + Math.round(d[0]), p.pos[1] + Math.round(d[1]), p.pos[2] + Math.round(d[2])] as Vec3 };
  });
}

/** Rotate parts by `q` about a world point. Parts that shared a frame still share one afterwards. */
export function rotateParts(parts: Part[], q: Quat, pivot: Vec3): Part[] {
  const qc = qrot(q, pivot);
  const dWorld: Vec3 = [pivot[0] - qc[0], pivot[1] - qc[1], pivot[2] - qc[2]];
  return parts.map((p) => {
    const f2 = qnormalize(qmul(q, partFrame(p)));
    const d = qrot(qconj(f2), dWorld);
    const pos = [0, 1, 2].map((i) => p.pos[i] + Math.round(d[i])) as Vec3;
    return normalizePart({ ...p, frame: f2, pos });
  });
}

/** Mirror parts across the plane through `pivot` square to a world axis. */
export function mirrorParts(parts: Part[], axis: Axis, pivot: Vec3): Part[] {
  // A mirror is a point reflection (flip every cut, move the center) followed by a half turn.
  const reflected = parts.map((p) => {
    const b = partWorldBox(p);
    const c = center(b);
    const target: Vec3 = [2 * pivot[0] - c[0], 2 * pivot[1] - c[1], 2 * pivot[2] - c[2]];
    const moved = translateParts([p], [target[0] - c[0], target[1] - c[1], target[2] - c[2]])[0];
    return { ...moved, features: mirrorFeatures(p.features, [0, 1, 2], localSize(p)) };
  });
  const axisVec: Vec3 = [0, 0, 0];
  axisVec[axis] = 1;
  return rotateParts(reflected, qFromAxisAngle(axisVec, 180), pivot);
}

const replaceParts = (p: Project, next: Part[]): Project => {
  const byId = new Map(next.map((x) => [x.id, x]));
  return { ...p, parts: p.parts.map((x) => byId.get(x.id) ?? x) };
};

export const useStore = create<State>((set, get) => ({
  project: emptyProject(),
  past: [],
  future: [],
  filePath: null,
  dirty: false,
  selection: [],
  selectedJoint: null,
  selectedFeature: null,
  pickedFace: null,
  hoverFace: null,
  view: "3d",
  viewNonce: 0,
  screen: "design",
  tools: loadTools(),
  dragging: false,
  gizmo: "move",
  angleStep: 15,
  xray: false,
  showLabels: false,
  isolated: null,
  renderMode: false,
  measuring: false,
  clipboard: null,

  commit: (fn) => {
    const { project, past } = get();
    const next = fn(project);
    if (next === project) return;
    set({ project: next, past: [...past, project].slice(-HISTORY_LIMIT), future: [], dirty: true });
  },
  beginDrag: () => {
    const { project, past } = get();
    set({ dragging: true, past: [...past, project].slice(-HISTORY_LIMIT), future: [] });
  },
  dragUpdate: (fn) => set({ project: fn(get().project), dirty: true }),
  endDrag: () => {
    const { past, project } = get();
    // Drop the history entry if nothing actually moved.
    if (past.length && past[past.length - 1] === project) set({ past: past.slice(0, -1) });
    set({ dragging: false });
  },
  undo: () => {
    const { past, project, future } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    const ids = new Set(prev.parts.map((p) => p.id));
    set({
      project: prev,
      past: past.slice(0, -1),
      future: [project, ...future],
      dirty: true,
      selection: get().selection.filter((id) => ids.has(id)),
    });
  },
  redo: () => {
    const { past, project, future } = get();
    if (!future.length) return;
    const ids = new Set(future[0].parts.map((p) => p.id));
    set({
      project: future[0],
      past: [...past, project],
      future: future.slice(1),
      dirty: true,
      selection: get().selection.filter((id) => ids.has(id)),
    });
  },

  addPart: (stockId, opts = {}) => {
    const part = makePart(stockId, opts);
    if (!opts.pos) part.pos = freeSpot(get().project);
    get().commit((p) => ({ ...p, parts: [...p.parts, part] }));
    set({ selection: [part.id], selectedJoint: null, selectedFeature: null });
  },
  updatePart: (id, patch) => get().updateParts([id], patch),
  updateParts: (ids, patch) => {
    const set_ = new Set(ids);
    get().commit((p) => ({
      ...p,
      parts: p.parts.map((x) => (set_.has(x.id) ? { ...x, ...patch } : x)),
    }));
  },
  deleteSelection: () => {
    const { selection, selectedJoint } = get();
    if (!selection.length && selectedJoint) {
      get().deleteJoint(selectedJoint);
      return;
    }
    if (!selection.length) return;
    const ids = new Set(selection);
    get().commit((p) => ({
      ...p,
      parts: p.parts.filter((x) => !ids.has(x.id)),
      joints: p.joints.filter((j) => !ids.has(j.a) && !ids.has(j.b)),
    }));
    set({ selection: [], selectedFeature: null });
  },
  duplicateSelection: () => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    // Copy beside the originals, along X, with a 2" gap.
    const dx = Math.round(box.max[0] - box.min[0]) + inches(2);
    const { parts: copies, joints } = cloneParts(parts, project.joints, [dx, 0, 0]);
    get().commit((p) => ({ ...p, parts: [...p.parts, ...copies], joints: [...p.joints, ...joints] }));
    set({ selection: copies.map((c) => c.id) });
  },
  copySelection: () => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const ids = new Set(selection);
    set({ clipboard: { parts, joints: project.joints.filter((j) => ids.has(j.a) && ids.has(j.b)) } });
  },
  paste: () => {
    const { clipboard, project } = get();
    if (!clipboard?.parts.length) return;
    // Paste beside everything, on the floor.
    const box = unionBoxes(clipboard.parts.map(partWorldBox))!;
    const spot = freeSpot(project);
    const delta: Vec3 = [spot[0] - Math.round(box.min[0]), -Math.round(box.min[1]), spot[2] - Math.round(box.min[2])];
    const { parts, joints } = cloneParts(clipboard.parts, clipboard.joints, delta);
    get().commit((p) => ({ ...p, parts: [...p.parts, ...parts], joints: [...p.joints, ...joints] }));
    set({ selection: parts.map((c) => c.id), selectedJoint: null });
  },
  rotateSelection: (axis) => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    const v: Vec3 = [0, 0, 0];
    v[axis] = 1;
    const rotated = rotateParts(parts, qFromAxisAngle(v, 90), center(box));
    // Keep the group's corner where it was (it stays on the floor, in place).
    const nb = unionBoxes(rotated.map(partWorldBox))!;
    const shifted = translateParts(rotated, [0, 1, 2].map((i) => box.min[i] - nb.min[i]) as Vec3);
    get().commit((p) => replaceParts(p, shifted));
  },
  rotateSelectionBy: (axis, degrees) => {
    const { selection, project } = get();
    if (!selection.length || !degrees) return;
    const parts = selectedParts(project, selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    const v: Vec3 = [0, 0, 0];
    v[axis] = 1;
    const rotated = rotateParts(parts, qFromAxisAngle(v, degrees), center(box));
    // Stay at the same height off the floor.
    const nb = unionBoxes(rotated.map(partWorldBox))!;
    const shifted = translateParts(rotated, [0, box.min[1] - nb.min[1], 0]);
    get().commit((p) => replaceParts(p, shifted));
  },
  setPartFrame: (id, frame) => {
    const part = get().project.parts.find((p) => p.id === id);
    if (!part) return;
    const q = qmul(frame, qconj(partFrame(part)));
    const c = center(partWorldBox(part));
    const [rotated] = rotateParts([part], q, c);
    get().commit((p) => replaceParts(p, [rotated]));
  },
  mirrorSelection: (axis) => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    const mirrored = mirrorParts(parts, axis, center(box));
    // Land exactly where the group was.
    const nb = unionBoxes(mirrored.map(partWorldBox))!;
    const shifted = translateParts(mirrored, [0, 1, 2].map((i) => box.min[i] - nb.min[i]) as Vec3);
    get().commit((p) => replaceParts(p, shifted));
  },
  moveSelectionBy: (delta) => {
    const { selection, project } = get();
    if (!selection.length) return;
    get().commit((p) => replaceParts(p, translateParts(selectedParts(project, selection), delta)));
  },
  dropSelectionToFloor: () => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    if (Math.abs(box.min[1]) < 0.5) return;
    get().commit((p) => replaceParts(p, translateParts(parts, [0, -box.min[1], 0])));
  },
  hideSelection: () => {
    const { selection } = get();
    if (!selection.length) return;
    get().updateParts(selection, { hidden: true });
    set({ selection: [] });
  },
  showAll: () => {
    const { project } = get();
    if (project.parts.some((p) => p.hidden)) get().commit((p) => ({ ...p, parts: p.parts.map(({ hidden: _h, ...x }) => x) }));
    set({ isolated: null });
  },
  isolateSelection: () => {
    const { selection, isolated } = get();
    set({ isolated: isolated || !selection.length ? null : [...selection] });
  },

  addFeature: (partId, type) => {
    const part = get().project.parts.find((p) => p.id === partId);
    if (!part) return;
    const f = defaultFeature(type, localSize(part), newId("cut"));
    // Start on the face the person clicked, when that face suits the cut.
    const picked = get().pickedFace;
    if (picked?.partId === partId) applyPickedFace(f, picked.face, localSize(part));
    get().commit((p) => ({
      ...p,
      parts: p.parts.map((x) => (x.id === partId ? { ...x, features: [...(x.features ?? []), f] } : x)),
    }));
    set({ selectedFeature: { partId, featureId: f.id } });
  },
  updateFeature: (partId, featureId, patch) =>
    get().commit((p) => ({
      ...p,
      parts: p.parts.map((x) =>
        x.id === partId
          ? { ...x, features: (x.features ?? []).map((f) => (f.id === featureId ? ({ ...f, ...patch } as Feature) : f)) }
          : x,
      ),
    })),
  removeFeature: (partId, featureId) => {
    get().commit((p) => ({
      ...p,
      parts: p.parts.map((x) => {
        if (x.id !== partId) return x;
        const features = (x.features ?? []).filter((f) => f.id !== featureId);
        if (features.length) return { ...x, features };
        const { features: _f, ...rest } = x;
        return rest;
      }),
    }));
    if (get().selectedFeature?.featureId === featureId) set({ selectedFeature: null });
  },
  selectFeature: (ref) => set({ selectedFeature: ref }),

  addJoint: (type) => {
    const { selection, project } = get();
    if (selection.length !== 2) return null;
    let [a, b] = selection.map((id) => project.parts.find((x) => x.id === id)!);
    let joint: Joint;
    if (type === "mortise-tenon") {
      // The tenon is on the part whose end touches the other.
      const probe = (x: Part, y: Part) => tenonGeometry(x, y, { id: "", type, a: x.id, b: y.id, screwId: "", count: 0, modifiesParts: true });
      if (!probe(a, b)) [a, b] = [b, a];
      if (!probe(a, b)) return null;
      joint = { id: newId("joint"), type, a: a.id, b: b.id, screwId: "", count: 0, modifiesParts: true, glue: true, tenon: defaultTenon(a, b)! };
    } else if (needsOverlap(type)) {
      const o = overlapBox(a, b);
      if (!o) return null;
      if (type === "miter") {
        if (!miterCut(a, b, o, "") || !miterCut(b, a, o, "")) return null;
      } else if (type === "housing") {
        // Cut into the bigger part (a shelf goes into a dado in the side, not the other way).
        const vol = (p: Part) => localSize(p).reduce((s, x) => s * x, 1);
        if (vol(a) > vol(b)) [a, b] = [b, a];
        if (!housingFeature(b, o, "x")) [a, b] = [b, a];
        if (!housingFeature(b, o, "x")) return null;
      } else if (halfLapAxis(a, b, o) === null) return null;
      joint = { id: newId("joint"), type, a: a.id, b: b.id, screwId: "", count: 0, modifiesParts: true, glue: true };
    } else {
      let g = jointGeometry(a, b);
      if (!g) return null;
      // Screw through the thinner part (the board's face, not its length).
      const flipped = jointGeometry(b, a);
      if (flipped && flipped.throughDepth < g.throughDepth && type !== "glue") {
        [a, b] = [b, a];
        g = flipped;
      }
      joint = {
        id: newId("joint"),
        type,
        a: a.id,
        b: b.id,
        screwId: type === "glue" ? "" : recommendScrew(g, type).id,
        count: type === "glue" ? 0 : recommendCount(g, type),
        modifiesParts: false,
        glue: type === "glue" || type === "dowel" ? true : undefined,
      };
    }
    get().commit((p) => ({ ...p, joints: [...p.joints, joint] }));
    set({ selectedJoint: joint.id });
    return joint.id;
  },
  updateJoint: (id, patch) =>
    get().commit((p) => ({ ...p, joints: p.joints.map((j) => (j.id === id ? { ...j, ...patch } : j)) })),
  deleteJoint: (id) => {
    get().commit((p) => ({ ...p, joints: p.joints.filter((j) => j.id !== id) }));
    if (get().selectedJoint === id) set({ selectedJoint: null });
  },

  select: (id, additive = false) => {
    if (id === null) return set({ selection: [], selectedJoint: null, selectedFeature: null, pickedFace: null });
    const sel = get().selection;
    if (additive) set({ selection: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] });
    else if (sel.length !== 1 || sel[0] !== id) set({ selection: [id], selectedJoint: null, selectedFeature: null });
  },
  selectMany: (ids, additive = false) => {
    const sel = additive ? [...new Set([...get().selection, ...ids])] : ids;
    set({ selection: sel, selectedJoint: null, selectedFeature: null });
  },
  selectAll: () => set({ selection: get().project.parts.filter((p) => !p.hidden).map((p) => p.id) }),
  selectJoint: (id) => set({ selectedJoint: id }),
  setView: (view) => set({ view, viewNonce: get().viewNonce + 1 }),
  setScreen: (screen) => set({ screen }),
  setViewOption: (patch) => set(patch),

  newProject: () =>
    set({
      project: emptyProject(),
      past: [],
      future: [],
      filePath: null,
      dirty: false,
      selection: [],
      selectedJoint: null,
      selectedFeature: null,
      isolated: null,
    }),
  loadProject: (project, filePath) =>
    set({
      project,
      past: [],
      future: [],
      filePath,
      dirty: false,
      selection: [],
      selectedJoint: null,
      selectedFeature: null,
      isolated: null,
      viewNonce: get().viewNonce + 1,
    }),
  markSaved: (filePath) => set({ filePath, dirty: false }),
  // Renaming isn't an undo step (it would add one per keystroke).
  renameProject: (name) => set({ project: { ...get().project, name }, dirty: true }),

  setTools: (tools) => {
    saveTools(tools);
    set({ tools });
  },
}));

/** Copies of parts (and the joints among them), moved by `delta` (world ticks). */
function cloneParts(parts: Part[], joints: Joint[], delta: Vec3): { parts: Part[]; joints: Joint[] } {
  const idMap = new Map<string, string>();
  const moved = translateParts(parts, delta);
  const copies = moved.map((x) => {
    const id = newId("part");
    idMap.set(x.id, id);
    return { ...x, id, hidden: undefined };
  });
  const js = joints
    .filter((j) => idMap.has(j.a) && idMap.has(j.b))
    .map((j) => ({ ...j, id: newId("joint"), a: idMap.get(j.a)!, b: idMap.get(j.b)! }));
  return { parts: copies, joints: js };
}

/** Point a new feature at the face the person clicked, if that kind of cut can go there. */
function applyPickedFace(f: Feature, face: FaceId, d: Vec3) {
  const fr = faceFrame(face, d);
  const r16 = (t: number) => Math.max(0, Math.round(t / 4) * 4);
  const isEdge = face === "edge1" || face === "edge2";
  const isEnd = face === "end1" || face === "end2";
  const isFace = face === "face1" || face === "face2";
  switch (f.type) {
    case "end-cut":
      if (isEnd) f.end = face;
      break;
    case "taper":
      if (isEdge || isFace) f.side = face;
      break;
    case "notch":
    case "arc":
      if (isEdge || isEnd) f.side = face;
      break;
    case "dado":
      if (isEdge || isFace) f.face = face;
      break;
    case "groove":
      if (isEdge || isFace) {
        f.face = face;
        f.width = Math.min(f.width, r16(fr.sv / 3) || 4);
        f.at = r16((fr.sv - f.width) / 2);
      }
      break;
    case "rabbet":
      if (isFace) f.face = face;
      break;
    case "mortise":
      f.face = face;
      f.du = Math.min(f.du, r16(fr.su / 2) || 4);
      f.dv = Math.min(f.dv, r16(fr.sv / 2) || 4);
      f.u = r16((fr.su - f.du) / 2);
      f.v = r16((fr.sv - f.dv) / 2);
      f.depth = Math.min(f.depth, r16(fr.maxDepth / 2) || 4);
      break;
    case "hole":
      f.face = face;
      f.u = r16(fr.su / 2);
      f.v = r16(fr.sv / 2);
      f.diameter = Math.min(f.diameter, r16(Math.min(fr.su, fr.sv) / 2) || 4);
      f.depth = fr.maxDepth;
      break;
    case "edge-profile":
      break;
  }
}

/** Stock name for display, e.g. "2x4" */
export const stockName = (id: string) => getStock(id).name;

export type { Box };
