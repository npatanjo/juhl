/**
 * App state: the design (with undo/redo), the selection, and the tool library.
 */
import { create } from "zustand";
import { getStock } from "./core/catalog";
import { apply, quarterTurn, mul, unionBoxes, type Axis, type Vec3 } from "./core/geometry";
import { jointGeometry, recommendCount, recommendScrew } from "./core/joints";
import {
  emptyProject,
  makePart,
  newId,
  partBox,
  partSize,
  type Joint,
  type JointType,
  type Part,
  type Project,
} from "./core/model";
import { loadTools, saveTools, type Tool } from "./core/tools";
import { inches } from "./core/units";

export type ViewName = "3d" | "top" | "front" | "side";
export type Screen = "design" | "plan" | "tools";

const HISTORY_LIMIT = 200;

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  /** Path of the open file in the desktop app (null when unsaved). */
  filePath: string | null;
  dirty: boolean;

  selection: string[];
  selectedJoint: string | null;
  view: ViewName;
  viewNonce: number; // bumps to re-apply the same view
  screen: Screen;
  tools: Tool[];
  /** While dragging, edits are live but only one history entry is kept. */
  dragging: boolean;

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
  rotateSelection: (axis: Axis) => void;
  mirrorSelection: (axis: Axis) => void;
  addJoint: (type: JointType) => string | null;
  updateJoint: (id: string, patch: Partial<Joint>) => void;
  deleteJoint: (id: string) => void;

  select: (id: string | null, additive?: boolean) => void;
  selectAll: () => void;
  selectJoint: (id: string | null) => void;
  setView: (v: ViewName) => void;
  setScreen: (s: Screen) => void;

  newProject: () => void;
  loadProject: (p: Project, path: string | null) => void;
  markSaved: (path: string | null) => void;
  renameProject: (name: string) => void;

  setTools: (tools: Tool[]) => void;
}

/** Place a new part so it sits on the floor to the right of everything else. */
function freeSpot(project: Project): Vec3 {
  const all = unionBoxes(project.parts.map(partBox));
  if (!all) return [0, 0, 0];
  return [all.max[0] + inches(2), 0, all.min[2]];
}

export const useStore = create<State>((set, get) => ({
  project: emptyProject(),
  past: [],
  future: [],
  filePath: null,
  dirty: false,
  selection: [],
  selectedJoint: null,
  view: "3d",
  viewNonce: 0,
  screen: "design",
  tools: loadTools(),
  dragging: false,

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
    set({ selection: [part.id], selectedJoint: null });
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
    set({ selection: [] });
  },
  duplicateSelection: () => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = project.parts.filter((x) => selection.includes(x.id));
    const box = unionBoxes(parts.map(partBox))!;
    // Copy beside the originals, along X, with a 2" gap.
    const dx = box.max[0] - box.min[0] + inches(2);
    const idMap = new Map<string, string>();
    const copies = parts.map((x) => {
      const id = newId("part");
      idMap.set(x.id, id);
      return { ...x, id, pos: [x.pos[0] + dx, x.pos[1], x.pos[2]] as Vec3 };
    });
    // Joints entirely inside the selection are copied too.
    const joints = project.joints
      .filter((j) => idMap.has(j.a) && idMap.has(j.b))
      .map((j) => ({ ...j, id: newId("joint"), a: idMap.get(j.a)!, b: idMap.get(j.b)! }));
    get().commit((p) => ({ ...p, parts: [...p.parts, ...copies], joints: [...p.joints, ...joints] }));
    set({ selection: copies.map((c) => c.id) });
  },
  rotateSelection: (axis) => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = project.parts.filter((x) => selection.includes(x.id));
    const box = unionBoxes(parts.map(partBox))!;
    const r = quarterTurn(axis);
    // Rotate the group about its bounding box's min corner, then shift back so
    // the group keeps the same min corner (stays on the floor, in place).
    const rotated = parts.map((x) => {
      const rel: Vec3 = [x.pos[0] - box.min[0], x.pos[1] - box.min[1], x.pos[2] - box.min[2]];
      const s = partSize(x);
      const far: Vec3 = [rel[0] + s[0], rel[1] + s[1], rel[2] + s[2]];
      const a = apply(r, rel);
      const b = apply(r, far);
      return { ...x, rot: mul(r, x.rot), pos: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])] as Vec3 };
    });
    const newBox = unionBoxes(rotated.map(partBox))!;
    const shift = [0, 1, 2].map((i) => box.min[i] - newBox.min[i]);
    const byId = new Map(
      rotated.map((x) => [x.id, { ...x, pos: [x.pos[0] + shift[0], x.pos[1] + shift[1], x.pos[2] + shift[2]] as Vec3 }]),
    );
    get().commit((p) => ({ ...p, parts: p.parts.map((x) => byId.get(x.id) ?? x) }));
  },
  mirrorSelection: (axis) => {
    const { selection, project } = get();
    if (selection.length < 2) return; // a single box mirrors onto itself
    const parts = project.parts.filter((x) => selection.includes(x.id));
    const box = unionBoxes(parts.map(partBox))!;
    const byId = new Map(
      parts.map((x) => {
        const s = partSize(x);
        const pos = [...x.pos] as Vec3;
        pos[axis] = box.min[axis] + box.max[axis] - (x.pos[axis] + s[axis]);
        return [x.id, { ...x, pos }];
      }),
    );
    get().commit((p) => ({ ...p, parts: p.parts.map((x) => byId.get(x.id) ?? x) }));
  },
  addJoint: (type) => {
    const { selection, project } = get();
    if (selection.length !== 2) return null;
    let [a, b] = selection.map((id) => project.parts.find((x) => x.id === id)!);
    let g = jointGeometry(a, b);
    if (!g) return null;
    // Screw through the thinner part (the board's face, not its length).
    const flipped = jointGeometry(b, a)!;
    if (flipped.throughDepth < g.throughDepth) {
      [a, b] = [b, a];
      g = flipped;
    }
    const joint: Joint = {
      id: newId("joint"),
      type,
      a: a.id,
      b: b.id,
      screwId: recommendScrew(g, type).id,
      count: recommendCount(g),
      modifiesParts: false,
    };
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
    if (id === null) return set({ selection: [], selectedJoint: null });
    const sel = get().selection;
    if (additive) set({ selection: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] });
    else set({ selection: [id], selectedJoint: null });
  },
  selectAll: () => set({ selection: get().project.parts.map((p) => p.id) }),
  selectJoint: (id) => set({ selectedJoint: id }),
  setView: (view) => set({ view, viewNonce: get().viewNonce + 1 }),
  setScreen: (screen) => set({ screen }),

  newProject: () =>
    set({ project: emptyProject(), past: [], future: [], filePath: null, dirty: false, selection: [], selectedJoint: null }),
  loadProject: (project, filePath) =>
    set({ project, past: [], future: [], filePath, dirty: false, selection: [], selectedJoint: null, viewNonce: get().viewNonce + 1 }),
  markSaved: (filePath) => set({ filePath, dirty: false }),
  // Renaming isn't an undo step (it would add one per keystroke).
  renameProject: (name) => set({ project: { ...get().project, name }, dirty: true }),

  setTools: (tools) => {
    saveTools(tools);
    set({ tools });
  },
}));

/** Stock name for display, e.g. "2x4" */
export const stockName = (id: string) => getStock(id).name;
