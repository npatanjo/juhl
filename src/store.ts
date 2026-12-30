/**
 * App state: the design (with undo/redo), the selection, view settings, and
 * the tool library.
 */
import { create } from "zustand";
import { getStock } from "./core/catalog";
import { fairCurve, fairPath, fitMadePart, turnBoard } from "./core/madeEdit";
import type { Form } from "./core/forms";
import { cutToPart, type FitMode } from "./core/fitCut";
import { defaultFeature, FACE_LABEL, faceFrame, faceFromNormal, type EdgeShape, type FaceId, type Feature, type FeatureType } from "./core/features";
import { copyCuts, placeCut, shapeWithPoints, type CopyMode, type EditTool, type PlaceTool, type UV } from "./core/partEdit";
import type { ShapePoint } from "./core/facets";
import { qconj, qFromAxisAngle, qmul, qrot, type Quat } from "./core/frame";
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
import { mirrorFeatures, mirrorForm } from "./core/mirror";
import {
  emptyProject,
  localSize,
  localToWorld,
  makePart,
  newId,
  partFrame,
  partMatrix,
  partWorldBox,
  worldToLocal,
  type Assembly,
  type Joint,
  type JointType,
  type Part,
  type Project,
  isMade,
  type BoardPart,
} from "./core/model";
import { applyParams, evaluateTicks, hasNames, PART_FIELDS, paramUsed, renameParam, setPartField, solveParams, type Param, type PartField } from "./core/params";
import { mergeTemplate, type TemplateResult } from "./core/templates";
import { stockForWidth } from "./core/shapes";
import { alignedMate, roundedContactMove, type FacePick } from "./core/snapping";
export type { FacePick };
import { loadTools, saveTools, type Tool } from "./core/tools";
import { inches } from "./core/units";
import { checkBuildability, type BuildIssue } from "./core/buildability";
import { partFaceFlat, standardFlat, type FlatId, type FlatView } from "./core/flatView";
import { loadThemePref, resolveTheme, saveThemePref, type Theme, type ThemePref } from "./ui/theme";

/** 3D (perspective, orbit freely) or 2D (straight at one side, no perspective, on a grid). */
export type ViewName = "3d" | "2d";
/** What the view keys and buttons ask for: the 3D view, or one of the standard 2D views. */
export type ViewKey = "3d" | Exclude<FlatId, "face">;
export type Screen = "design" | "plan" | "tools";
export type GizmoMode = "move" | "rotate";

const HISTORY_LIMIT = 200;

export type LeftTab = "add" | "parts" | "params" | "library";
export type Dialog = { kind: "array" } | { kind: "wizard"; wizard?: string } | { kind: "sketch"; partId: string; featureId: string; isNew?: boolean } | { kind: "save-library" } | { kind: "print3d"; selected?: boolean };

export interface LibraryItem {
  id: string;
  name: string;
  savedAt: number;
  parts: Part[];
  joints: Joint[];
  params?: Param[];
}

const LIBRARY_KEY = "furniture.library.v1";
function loadLibrary(): LibraryItem[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(LIBRARY_KEY) : null;
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.id === "string" && Array.isArray(x.parts)) : [];
  } catch {
    return [];
  }
}
function saveLibrary(items: LibraryItem[]) {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(items));
  } catch {
    /* storage full or unavailable: the library just isn't kept */
  }
}

/**
 * Keep formulas honest: when an edit changes a field directly (dragging,
 * typing a plain number), that field stops following its formula. Then bring
 * every formula up to date.
 *
 * `base` is what "changed" is measured against: the project before the edit,
 * or, during a drag, the project when the drag began. A drag rebuilds its parts
 * from their starting copies, formulas included, on every pointer move, so
 * measuring against the previous move would bring a formula back and snap the
 * size to it every other move. Made parts are fitted the same way: a move that
 * lands on the same size as the last one would otherwise read as "the shape
 * changed, the size didn't" and snap back to the shape's starting size.
 */
/** The project when the current drag began (see reconcile). */
let dragBase: Project | null = null;

export function reconcile(prev: Project, next: Project, base: Project = prev): Project {
  if (prev === next) return next;
  const before = new Map(base.parts.map((p) => [p.id, p]));
  let parts = next.parts;
  let changed = false;
  parts = parts.map((p) => {
    if (!p.exprs) return p;
    const old = before.get(p.id);
    if (!old) return p;
    let exprs = p.exprs;
    for (const f of PART_FIELDS) {
      if (!exprs[f] || old.exprs?.[f] !== exprs[f]) continue;
      if (fieldValue(old, f) !== fieldValue(p, f)) {
        const { [f]: _gone, ...rest } = exprs;
        exprs = rest;
      }
    }
    if (exprs === p.exprs) return p;
    changed = true;
    return Object.keys(exprs).length ? { ...p, exprs } : (({ exprs: _e, ...rest }) => rest)(p);
  });
  return fitForms(base, fitStocks(applyParams(changed ? { ...next, parts } : next)));
}

/** Made parts: shape and size kept in step (see fitMadePart). */
function fitForms(prev: Project, p: Project): Project {
  if (!p.parts.some((x) => x.form)) return p;
  const before = new Map(prev.parts.map((x) => [x.id, x]));
  let changed = false;
  const parts = p.parts.map((x) => {
    const y = fitMadePart(before.get(x.id), x);
    if (y !== x) changed = true;
    return y;
  });
  return changed ? { ...p, parts } : p;
}

/** A part made wider than its board moves to a wider board of the same thickness (the plan can change it). */
function fitStocks(p: Project): Project {
  const tooWide = (x: Part): x is BoardPart => !isMade(x) && x.width > getStock(x.stockId).width;
  if (!p.parts.some(tooWide)) return p;
  return {
    ...p,
    parts: p.parts.map((x) => (tooWide(x) ? { ...x, stockId: stockForWidth(x, x.width) } : x)),
  };
}

export function fieldValue(p: Part, f: PartField): number {
  if (f === "length" || f === "width") return p[f];
  return Math.round(partWorldBox(p).min[f === "x" ? 0 : f === "y" ? 1 : 2]);
}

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
  /** The 2D view (used while `view` is "2d", kept to go back to). */
  flat: FlatView;
  /** Show sizes (overall, and of the selection) in 2D views. */
  flatSizes: boolean;
  /** The 2D grid's spacing on screen now (inches), for its label. */
  gridMinor: number;
  viewNonce: number; // bumps to re-apply the same view
  /**
   * A one-off aim for the next view change: look from `dir` (world, toward
   * the camera), keep the current direction, and/or frame only `ids`.
   */
  viewAim: { dir?: Vec3; keepDir?: boolean; ids?: string[]; keepFrame?: boolean; orbit?: boolean } | null;
  /** While dragging: the part the drag just snapped to (its edges light up). */
  snapTarget: string | null;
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
  clipboard: { parts: Part[]; joints: Joint[]; assemblies: Assembly[] } | null;
  /** The assembly opened for editing (clicks then pick single parts in it). */
  openGroup: string | null;
  /** Which tab the left panel shows. */
  leftTab: LeftTab;
  leftOpen: boolean;
  /** Cut the view open along an axis, showing what's below `at` (ticks). */
  section: { axis: Axis; at: number; flip: boolean } | null;
  /** A dialog over the design. */
  dialog: Dialog | null;
  library: LibraryItem[];
  /** The wood new parts are made of (picked in the Add panel). */
  addWood: string;
  /**
   * Attach face to face: "from" waits for a face on the selection, then
   * "to" (holding that pick) waits for a face on another part.
   */
  attach: { step: "from" } | { step: "to"; partId: string; from: FacePick } | null;
  /**
   * Where the selection was last clicked, in that part's own coordinates
   * (ticks). The move arrows sit there when the part's middle is off screen.
   */
  grabPoint: { partId: string; local: Vec3 } | null;
  /** Round edges in the 3D view: the selected board's edges can be dragged into round-overs (or chamfers). */
  edgeRound: boolean;
  /** What dragging an edge makes in Round edges: a round-over or a chamfer. */
  edgeShape: EdgeShape;
  /**
   * The part editor: one part on its own, full screen, with the modeling
   * tools (ui/PartEditor.tsx). `restore` is the view to go back to.
   */
  editing: { partId: string; tool: EditTool; restore: { isolated: string[] | null; openGroup: string | null } } | null;
  /**
   * The part editor: corners and points picked (indices into the part's shape
   * points, see core/facets.ts). Picking an edge or a face picks its points.
   */
  editPoints: number[];
  /** The right-click menu, at a screen point, for a part. */
  /** The right-click menu: where, on which part, and the face clicked (world direction out of it). */
  contextMenu: { x: number; y: number; partId: string; normal?: Vec3; local?: Vec3 } | null;
  /** Light, dark, or follow the computer (see ui/theme.ts). */
  themePref: ThemePref;
  /** The theme in use now. */
  theme: Theme;
  /**
   * The last buildability check: its findings, and the parts as they were when
   * it ran (a part's marker goes away once that part changes). Null when
   * dismissed or never run.
   */
  buildCheck: { issues: BuildIssue[]; parts: Map<string, Part> } | null;
  /** The check's results panel is open. */
  buildOpen: boolean;
  /** Rerun the check as you edit (off unless you turn it on). */
  buildLive: boolean;
  runBuildCheck: () => void;
  setBuildLive: (on: boolean) => void;

  // design edits
  commit: (fn: (p: Project) => Project) => void;
  beginDrag: () => void;
  dragUpdate: (fn: (p: Project) => Project) => void;
  endDrag: () => void;
  /** Put everything back as it was before the drag. */
  cancelDrag: () => void;
  /** Finish attaching: move the selection so its picked face meets `to` (on another part). */
  attachFaces: (to: FacePick) => void;
  undo: () => void;
  redo: () => void;

  addPart: (stockId: string, opts?: Partial<Part>) => void;
  updatePart: (id: string, patch: Partial<Part>) => void;
  /** Make a board round: a turned cylinder in its place, turned from that board. */
  turnBoardRound: (id: string) => void;
  updateParts: (ids: string[], patch: Partial<Part>) => void;
  /** Smooth a made part's curve (turned profile, bent curve or tube path), keeping sharp points. */
  smoothShape: (id: string) => void;
  /** Cut a part to fit another it overlaps: trim it back to the other's face, or notch it around it. `replace` refits an earlier fit cut. */
  cutToPart: (id: string, otherId: string, mode: FitMode, replace?: string) => void;
  deleteSelection: () => void;
  duplicateSelection: () => void;
  /** Mid-drag: put copies of the selection right on top of it and select them (to drag a copy). */
  copySelectionInPlace: () => string[];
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

  /** Open the part editor on one part: it alone, filling the view. */
  editPart: (id: string) => void;
  /** Close the part editor, putting the view back. */
  leaveEditor: () => void;
  setEditTool: (tool: EditTool) => void;
  /** Put a new cut where a face was clicked (the part editor's place tools). */
  placeCutAt: (partId: string, type: PlaceTool, face: FaceId, at: UV) => void;
  /** Give other parts this part's cuts, mirrored to suit where each sits or as they are. Returns the parts that couldn't be mirrored. */
  copyCutsTo: (sourceId: string, targetIds: string[], mode: CopyMode) => string[];
  /** Pick corners and points in the part editor (`add` keeps what was picked, toggling these). */
  pickPoints: (ids: number[], add?: boolean) => void;
  /** Shape a board by its points (one undo step); see core/facets.ts. */
  setShapePoints: (partId: string, pts: ShapePoint[]) => void;

  addFeature: (partId: string, type: FeatureType) => void;
  updateFeature: (partId: string, featureId: string, patch: Partial<Feature>) => void;
  removeFeature: (partId: string, featureId: string) => void;
  /** Take back a cut that was just added (a sketch you cancelled), leaving no trace in undo history. */
  discardNewFeature: (partId: string, featureId: string) => void;
  selectFeature: (ref: FeatureRef | null) => void;

  addJoint: (type: JointType) => string | null;
  updateJoint: (id: string, patch: Partial<Joint>) => void;
  deleteJoint: (id: string) => void;

  select: (id: string | null, additive?: boolean) => void;
  selectMany: (ids: string[], additive?: boolean) => void;
  selectAll: () => void;
  selectJoint: (id: string | null) => void;
  /** Go to the 3D view or a standard 2D view, framing the design. */
  setView: (v: ViewKey) => void;
  /** Go to a 2D view (a side, or straight at a face). `keepFrame` keeps the zoom and place (turning the view). */
  setFlat: (f: FlatView, keepFrame?: boolean) => void;
  /** Frame the design again in the current view (F). */
  fitView: () => void;
  /**
   * Look straight at a part's face in 2D: `normal` is the way it points in
   * the world, `local` in the part's own directions (to name the face).
   */
  lookAtFace: (partId: string, normal: Vec3, local?: Vec3) => void;
  /** Look at the design from a direction (3D view), or zoom to some parts keeping the view direction. */
  aimView: (aim: { dir?: Vec3; ids?: string[]; keepFrame?: boolean; orbit?: boolean }) => void;
  setScreen: (s: Screen) => void;
  setViewOption: (
    patch: Partial<
      Pick<State, "gizmo" | "angleStep" | "xray" | "showLabels" | "renderMode" | "measuring" | "pickedFace" | "hoverFace" | "leftTab" | "leftOpen" | "section" | "dialog" | "openGroup" | "addWood" | "attach" | "grabPoint" | "contextMenu" | "edgeRound" | "edgeShape" | "buildOpen" | "buildCheck" | "flatSizes">
    >,
  ) => void;

  // assemblies
  makeAssembly: (name?: string) => string | null;
  ungroupSelection: () => void;
  renameAssembly: (id: string, name: string) => void;
  selectAssembly: (id: string, additive?: boolean) => void;
  saveSelectionToLibrary: (name: string) => void;
  insertFromLibrary: (id: string) => void;
  removeFromLibrary: (id: string) => void;

  // parameters and formulas
  addParam: (name: string, value: number) => string | null;
  updateParam: (id: string, patch: { name?: string; value?: number; expr?: string | null }) => string | null;
  removeParam: (id: string) => void;
  /** Set (or clear, with null) the formula behind a part's field. Returns an error message or null. */
  setPartExpr: (id: string, field: PartField, expr: string | null) => string | null;

  /** Add a template (cabinet, table...) beside the design, as one assembly, and select it. */
  insertTemplate: (res: TemplateResult) => void;

  // layout
  arraySelection: (axis: Axis, count: number, step: number) => void;
  alignSelection: (axis: Axis, to: "min" | "center" | "max") => void;
  distributeSelection: (axis: Axis) => void;

  newProject: () => void;
  loadProject: (p: Project, path: string | null) => void;
  markSaved: (path: string | null) => void;
  renameProject: (name: string) => void;

  setTools: (tools: Tool[]) => void;
  setThemePref: (p: ThemePref) => void;
}

/** Place a new part so it sits on the floor to the right of everything else. */
function freeSpot(project: Project): Vec3 {
  const all = unionBoxes(project.parts.map(partWorldBox));
  if (!all) return [0, 0, 0];
  return [Math.round(all.max[0]) + inches(2), 0, Math.round(all.min[2])];
}

const selectedParts = (project: Project, ids: string[]) => project.parts.filter((x) => ids.includes(x.id));

import { rotateParts, translateParts } from "./core/transform";
export { rotateParts, translateParts };

/**
 * Mirror parts across the plane through `pivot` square to a world axis.
 *
 * Each part is flipped along its own axis that lies most nearly across the
 * mirror (a leg's thickness, mirrored left to right), and turned to suit: the
 * flip and the mirror together make a plain turn, so the part keeps a real
 * orientation. Its cuts and made shape flip along that one axis, so a tapered
 * turned leg stays the right way up and a cut on its inside face stays inside.
 */
export function mirrorParts(parts: Part[], axis: Axis, pivot: Vec3): Part[] {
  const axisVec: Vec3 = [0, 0, 0];
  axisVec[axis] = 1;
  const half = qFromAxisAngle(axisVec, 180);
  return parts.map((p) => {
    // The part's own axis most nearly along the mirror axis.
    const dirs = ([0, 1, 2] as Axis[]).map((i) => {
      const col: Vec3 = [p.rot[i], p.rot[3 + i], p.rot[6 + i]];
      return Math.abs((p.frame ? qrot(p.frame, col) : col)[axis]);
    });
    const k = dirs.indexOf(Math.max(...dirs)) as Axis;
    const d = localSize(p);
    // Point reflection of its cuts and shape on every axis, then back on the two others (a half turn about k).
    const rot = p.rot.map((v, i) => (i % 3 === k ? v : -v)) as Part["rot"];
    const flipped: Part = { ...p, rot, features: mirrorFeatures(p.features, [k], d), ...(isMade(p) ? { form: mirrorForm(p.form, k, d) } : {}) } as Part;
    // Move its middle across the mirror, then turn it a half turn about the mirror axis through its middle.
    const c = center(partWorldBox(p));
    const target: Vec3 = [...c];
    target[axis] = 2 * pivot[axis] - c[axis];
    const moved = translateParts([flipped], [target[0] - c[0], target[1] - c[1], target[2] - c[2]])[0];
    return rotateParts([moved], half, target)[0];
  });
}

/**
 * Attach face to face: turn and move `parts` so the face picked on `primary`
 * lies flat against the target face, the picked points meeting. Picks are in
 * world inches. The parts end up touching, never overlapping (whole-tick
 * positions round away from the target face).
 */
export function mateParts(parts: Part[], primaryId: string, from: FacePick, to: FacePick): Part[] {
  const prim = parts.find((p) => p.id === primaryId);
  if (!prim) return parts;
  const { q, pivot, anchor, target } = alignedMate(from, to);
  const T = 64;
  const anchorLocal = worldToLocal(prim, [anchor[0] * T, anchor[1] * T, anchor[2] * T]);
  const turned = rotateParts(parts, q, [pivot[0] * T, pivot[1] * T, pivot[2] * T]);
  const prim2 = turned.find((p) => p.id === primaryId)!;
  // Where the anchor went (rotation rounds positions to whole ticks).
  const now = localToWorld(prim2, anchorLocal);
  const delta: Vec3 = [target[0] - now[0] / T, target[1] - now[1] / T, target[2] - now[2] / T];
  const move = roundedContactMove(delta, partFrame(prim2), to.normal);
  return translateParts(turned, move);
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
  flat: standardFlat("front"),
  flatSizes: true,
  gridMinor: 1,
  viewNonce: 0,
  viewAim: null,
  snapTarget: null,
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
  openGroup: null,
  leftTab: "add",
  leftOpen: true,
  section: null,
  dialog: null,
  library: loadLibrary(),
  addWood: "pine",
  attach: null,
  grabPoint: null,
  contextMenu: null,
  edgeRound: false,
  edgeShape: "round",
  editing: null,
  editPoints: [],
  themePref: loadThemePref(),
  theme: resolveTheme(loadThemePref()),
  buildCheck: null,
  buildOpen: false,
  buildLive: typeof localStorage !== "undefined" && localStorage.getItem("furniture.buildLive") === "1",
  runBuildCheck: () => {
    const { project, tools } = get();
    let issues: BuildIssue[] = [];
    try {
      issues = checkBuildability(project, tools);
    } catch (e) {
      console.error("Buildability check failed", e);
    }
    set({ buildCheck: { issues, parts: new Map(project.parts.map((p) => [p.id, p])) } });
  },
  setBuildLive: (on) => {
    localStorage.setItem("furniture.buildLive", on ? "1" : "0");
    set({ buildLive: on });
    if (on) get().runBuildCheck();
  },

  commit: (fn) => {
    const { project, past } = get();
    const next = reconcile(project, fn(project));
    if (next === project) return;
    set({ project: next, past: [...past, project].slice(-HISTORY_LIMIT), future: [], dirty: true });
  },
  beginDrag: () => {
    const { project, past } = get();
    dragBase = project;
    set({ dragging: true, past: [...past, project].slice(-HISTORY_LIMIT), future: [] });
  },
  dragUpdate: (fn) => {
    const { project: prev, dragging } = get();
    set({ project: reconcile(prev, fn(prev), (dragging && dragBase) || prev), dirty: true });
  },
  endDrag: () => {
    dragBase = null;
    const { past, project, dragging } = get();
    // Already put back (Escape) or never started.
    if (!dragging) return;
    // Drop the history entry if nothing actually moved.
    if (past.length && past[past.length - 1] === project) set({ past: past.slice(0, -1) });
    set({ dragging: false, snapTarget: null });
  },
  cancelDrag: () => {
    dragBase = null;
    const { past, dragging } = get();
    if (!dragging || !past.length) return set({ dragging: false, snapTarget: null });
    set({ project: past[past.length - 1], past: past.slice(0, -1), dragging: false, snapTarget: null });
  },
  attachFaces: (to) => {
    const { attach, selection, project } = get();
    if (!attach || attach.step !== "to") return;
    const ids = new Set(selection.includes(attach.partId) ? selection : [attach.partId]);
    const moving = project.parts.filter((p) => ids.has(p.id));
    const moved = mateParts(moving, attach.partId, attach.from, to);
    set({ attach: null });
    get().commit((p) => replaceParts(p, moved));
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
  turnBoardRound: (id) => {
    const part = get().project.parts.find((x) => x.id === id);
    if (!part || isMade(part) || getStock(part.stockId).kind !== "board") return;
    get().commit((p) => replaceParts(p, [turnBoard(part)]));
    set({ selectedFeature: null });
  },
  smoothShape: (id) => {
    const part = get().project.parts.find((x) => x.id === id);
    const f = part?.form;
    if (!part || !f) return;
    let form: Form | null = null;
    if (f.kind === "turned") {
      const pts = fairCurve(f.profile.map((p) => ({ a: p.x, b: p.r, sharp: p.sharp })), true);
      form = { ...f, profile: pts.map((p) => ({ x: p.a, r: p.b, ...(p.sharp ? { sharp: true } : {}) })) };
    } else if (f.kind === "bent") {
      const pts = fairCurve(f.curve.map((p) => ({ a: p.x, b: p.y, sharp: p.sharp })), false);
      form = { ...f, curve: pts.map((p) => ({ x: p.a, y: p.b, ...(p.sharp ? { sharp: true } : {}) })) };
    } else if (f.kind === "tube") form = { ...f, path: fairPath(f.path, !!f.closed) };
    if (form) get().commit((p) => replaceParts(p, [{ ...part, form } as Part]));
  },
  cutToPart: (id, otherId, mode, replace) => {
    const { project } = get();
    const a = project.parts.find((x) => x.id === id);
    const b = project.parts.find((x) => x.id === otherId);
    if (!a || !b) return;
    const next = cutToPart(a, b, mode, replace);
    if (next === a) return;
    get().commit((p) => replaceParts(p, [next]));
    const added = (next.features ?? []).find((f) => f.type === "part-cut" && f.to === otherId && !(a.features ?? []).some((g) => g.id === f.id));
    set({ selectedFeature: added ? { partId: id, featureId: added.id } : null });
  },
  updateParts: (ids, patch) => {
    const set_ = new Set(ids);
    get().commit((p) => ({
      ...p,
      // A patch never turns a board into a made part or back (that's restock / changeMaterial).
      parts: p.parts.map((x) => (set_.has(x.id) ? ({ ...x, ...patch } as Part) : x)),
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
    get().commit((p) =>
      pruneAssemblies({
        ...p,
        parts: p.parts.filter((x) => !ids.has(x.id)),
        joints: p.joints.filter((j) => !ids.has(j.a) && !ids.has(j.b)),
      }),
    );
    set({ selection: [], selectedFeature: null });
  },
  duplicateSelection: () => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    // Copy beside the originals, along X, with a 2" gap.
    const dx = Math.round(box.max[0] - box.min[0]) + inches(2);
    const { parts: copies, joints, assemblies } = cloneParts(parts, project.joints, [dx, 0, 0], project.assemblies);
    get().commit((p) => ({ ...p, parts: [...p.parts, ...copies], joints: [...p.joints, ...joints], ...withAssemblies(p, assemblies) }));
    set({ selection: copies.map((c) => c.id) });
  },
  copySelectionInPlace: () => {
    const { selection, project } = get();
    const parts = selectedParts(project, selection);
    if (!parts.length) return [];
    const { parts: copies, joints, assemblies } = cloneParts(parts, project.joints, [0, 0, 0], project.assemblies);
    get().dragUpdate((p) => ({ ...p, parts: [...p.parts, ...copies], joints: [...p.joints, ...joints], ...withAssemblies(p, assemblies) }));
    // The copies' formulas are measured from here on, like the originals' from the drag's start.
    if (get().dragging) dragBase = get().project;
    const ids = copies.map((c) => c.id);
    set({ selection: ids });
    return ids;
  },
  copySelection: () => {
    const { selection, project } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const ids = new Set(selection);
    const groups = new Set(parts.map((x) => x.group).filter(Boolean));
    set({
      clipboard: {
        parts,
        joints: project.joints.filter((j) => ids.has(j.a) && ids.has(j.b)),
        assemblies: (project.assemblies ?? []).filter((a) => groups.has(a.id)),
      },
    });
  },
  paste: () => {
    const { clipboard, project } = get();
    if (!clipboard?.parts.length) return;
    // Paste beside everything, on the floor.
    const box = unionBoxes(clipboard.parts.map(partWorldBox))!;
    const spot = freeSpot(project);
    const delta: Vec3 = [spot[0] - Math.round(box.min[0]), -Math.round(box.min[1]), spot[2] - Math.round(box.min[2])];
    const { parts, joints, assemblies } = cloneParts(clipboard.parts, clipboard.joints, delta, clipboard.assemblies);
    get().commit((p) => ({ ...p, parts: [...p.parts, ...parts], joints: [...p.joints, ...joints], ...withAssemblies(p, assemblies) }));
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

  editPart: (id) => {
    const st = get();
    const part = st.project.parts.find((p) => p.id === id);
    if (!part) return;
    const restore = st.editing?.restore ?? { isolated: st.isolated, openGroup: st.openGroup };
    set({
      editing: { partId: id, tool: "select", restore },
      editPoints: [],
      isolated: [id],
      openGroup: part.group ?? null,
      selection: [id],
      selectedJoint: null,
      selectedFeature: null,
      pickedFace: null,
      hoverFace: null,
      attach: null,
      measuring: false,
      edgeRound: false,
      contextMenu: null,
      gizmo: "move",
      renderMode: false,
      dialog: null,
    });
    get().aimView({ ids: [id] });
  },
  leaveEditor: () => {
    const { editing } = get();
    if (!editing) return;
    set({
      editing: null,
      editPoints: [],
      isolated: editing.restore.isolated,
      openGroup: editing.restore.openGroup,
      edgeRound: false,
      measuring: false,
      pickedFace: null,
      selectedFeature: null,
    });
    const shown = get().project.parts.filter((p) => !p.hidden && (!editing.restore.isolated || editing.restore.isolated.includes(p.id)));
    get().aimView({ ids: shown.map((p) => p.id) });
  },
  setEditTool: (tool) => {
    const { editing } = get();
    if (!editing) return;
    const edges = tool === "fillet" || tool === "chamfer";
    set({
      editing: { ...editing, tool },
      edgeRound: edges,
      ...(edges ? { edgeShape: tool === "chamfer" ? ("chamfer" as const) : ("round" as const) } : {}),
      measuring: false,
      pickedFace: null,
      editPoints: [],
    });
  },
  pickPoints: (ids, add) => {
    if (!add) return set({ editPoints: [...new Set(ids)] });
    const cur = new Set(get().editPoints);
    const all = ids.every((i) => cur.has(i));
    for (const i of ids) all ? cur.delete(i) : cur.add(i);
    set({ editPoints: [...cur] });
  },
  setShapePoints: (partId, pts) => {
    const part = get().project.parts.find((p) => p.id === partId);
    if (!part || isMade(part)) return;
    const next = shapeWithPoints(part, pts, newId("cut"));
    get().commit((p) => ({ ...p, parts: p.parts.map((x) => (x.id === partId ? next : x)) }));
  },
  placeCutAt: (partId, type, face, at) => {
    const part = get().project.parts.find((p) => p.id === partId);
    if (!part || isMade(part)) return;
    const f = placeCut(type, face, at, localSize(part), newId("cut"));
    get().commit((p) => ({
      ...p,
      parts: p.parts.map((x) => (x.id === partId ? { ...x, features: [...(x.features ?? []), f] } : x)),
    }));
    set({ selectedFeature: { partId, featureId: f.id } });
  },
  copyCutsTo: (sourceId, targetIds, mode) => {
    let asIs: string[] = [];
    get().commit((p) => {
      const r = copyCuts(p, sourceId, targetIds, mode, () => newId("cut"));
      asIs = r.asIs;
      return r.project;
    });
    return asIs;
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
    set({
      selectedFeature: { partId, featureId: f.id },
      ...(type === "profile" ? { dialog: { kind: "sketch" as const, partId, featureId: f.id, isNew: true } } : {}),
    });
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
  discardNewFeature: (partId, featureId) => {
    const { past, project } = get();
    const prev = past[past.length - 1];
    const has = (p: Project) => !!p.parts.find((x) => x.id === partId)?.features?.some((f) => f.id === featureId);
    if (prev && has(project) && !has(prev)) {
      set({ project: prev, past: past.slice(0, -1), selectedFeature: null });
      return;
    }
    get().removeFeature(partId, featureId);
  },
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
      // Screw through the thinner part (the board's face, not its length). At an angle,
      // the contact may only show from one side (on the face of one part's box).
      const flipped = jointGeometry(b, a);
      if (!g && !flipped) return null;
      if (!g || (flipped && flipped.throughDepth < g.throughDepth && type !== "glue")) {
        [a, b] = [b, a];
        g = flipped!;
      }
      const none = type === "glue" || type === "weld";
      joint = {
        id: newId("joint"),
        type,
        a: a.id,
        b: b.id,
        screwId: none ? "" : recommendScrew(g, type).id,
        count: none ? 0 : recommendCount(g, type),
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
    if (id === null) return set({ selection: [], selectedJoint: null, selectedFeature: null, pickedFace: null, openGroup: null, edgeRound: false });
    const { selection: sel, project, openGroup } = get();
    const part = project.parts.find((p) => p.id === id);
    // A part in a closed assembly selects the whole assembly.
    if (part?.group && part.group !== openGroup) {
      const ids = project.parts.filter((p) => p.group === part.group && !p.hidden).map((p) => p.id);
      if (additive) {
        const all = ids.every((x) => sel.includes(x));
        set({ selection: all ? sel.filter((x) => !ids.includes(x)) : [...new Set([...sel, ...ids])] });
      } else set({ selection: ids, selectedJoint: null, selectedFeature: null, pickedFace: null });
      return;
    }
    if (openGroup && part?.group !== openGroup && !additive) set({ openGroup: null });
    if (additive) set({ selection: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] });
    else if (sel.length !== 1 || sel[0] !== id) set({ selection: [id], selectedJoint: null, selectedFeature: null });
  },
  selectMany: (ids, additive = false) => {
    const sel = additive ? [...new Set([...get().selection, ...ids])] : ids;
    set({ selection: sel, selectedJoint: null, selectedFeature: null });
  },
  selectAll: () => set({ selection: get().project.parts.filter((p) => !p.hidden).map((p) => p.id) }),
  selectJoint: (id) => set({ selectedJoint: id }),
  setView: (v) =>
    v === "3d"
      ? set({ view: "3d", viewAim: null, viewNonce: get().viewNonce + 1 })
      : set({ view: "2d", flat: standardFlat(v), viewAim: null, viewNonce: get().viewNonce + 1 }),
  setFlat: (flat, keepFrame) => set({ view: "2d", flat, viewAim: keepFrame ? { keepDir: true, keepFrame: true } : null, viewNonce: get().viewNonce + 1 }),
  fitView: () => set({ viewAim: null, viewNonce: get().viewNonce + 1 }),
  lookAtFace: (partId, normal, local) => {
    const part = get().project.parts.find((p) => p.id === partId);
    if (!part) return;
    let face = "";
    let n = normal;
    if (local && isMade(part)) {
      // A turned, bent or soft part's surface is curved: look square at its side or end instead.
      const ax = [0, 1, 2].reduce((b, i) => (Math.abs(local[i]) > Math.abs(local[b]) ? i : b), 0);
      const m = partMatrix(part);
      const sign = Math.sign(local[ax]) || 1;
      n = [m[ax * 4] * sign, m[ax * 4 + 1] * sign, m[ax * 4 + 2] * sign];
      face = ax === 0 ? "end" : "side";
    } else if (local) face = Math.max(...local.map(Math.abs)) > 0.999 ? FACE_LABEL[faceFromNormal(local)] : "angled face";
    const flat = partFaceFlat(part, n, face ? `${part.name} · ${face}` : part.name);
    set({ view: "2d", flat, viewAim: { ids: [partId], keepDir: true }, viewNonce: get().viewNonce + 1 });
  },
  aimView: (aim) =>
    set({
      view: aim.dir ? "3d" : get().view,
      viewAim: aim.dir ? aim : { ...aim, keepDir: true },
      viewNonce: get().viewNonce + 1,
    }),
  setScreen: (screen) => set({ screen }),
  setViewOption: (patch) => set(patch),
  setThemePref: (themePref) => {
    saveThemePref(themePref);
    set({ themePref, theme: resolveTheme(themePref) });
  },

  makeAssembly: (name) => {
    const { selection, project } = get();
    if (!selection.length) return null;
    const id = newId("asm");
    const n = (project.assemblies?.length ?? 0) + 1;
    const ids = new Set(selection);
    get().commit((p) =>
      pruneAssemblies({
        ...p,
        assemblies: [...(p.assemblies ?? []), { id, name: name?.trim() || `Assembly ${n}` }],
        parts: p.parts.map((x) => (ids.has(x.id) ? { ...x, group: id } : x)),
      }),
    );
    set({ openGroup: null });
    return id;
  },
  ungroupSelection: () => {
    const { selection } = get();
    const ids = new Set(selection);
    get().commit((p) =>
      pruneAssemblies({ ...p, parts: p.parts.map((x) => (ids.has(x.id) && x.group ? (({ group: _g, ...rest }) => rest)(x) : x)) }),
    );
    set({ openGroup: null });
  },
  renameAssembly: (id, name) =>
    get().commit((p) => ({ ...p, assemblies: (p.assemblies ?? []).map((a) => (a.id === id ? { ...a, name } : a)) })),
  selectAssembly: (id, additive = false) => {
    const ids = get().project.parts.filter((p) => p.group === id && !p.hidden).map((p) => p.id);
    get().selectMany(ids, additive);
    set({ openGroup: null });
  },
  saveSelectionToLibrary: (name) => {
    const { selection, project, library } = get();
    if (!selection.length) return;
    const parts = selectedParts(project, selection);
    const ids = new Set(selection);
    const box = unionBoxes(parts.map(partWorldBox))!;
    // Store at the origin, on the floor.
    const moved = translateParts(parts, [-Math.round(box.min[0]), -Math.round(box.min[1]), -Math.round(box.min[2])]).map(
      ({ group: _g, hidden: _h, ...x }) => x,
    );
    const used = new Set(parts.flatMap((p) => Object.values(p.exprs ?? {}).flatMap((e) => (e ? e.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? [] : []))));
    const params = (project.params ?? []).filter((x) => used.has(x.name));
    const item: LibraryItem = {
      id: newId("lib"),
      name: name.trim() || "Saved parts",
      savedAt: Date.now(),
      parts: moved,
      joints: project.joints.filter((j) => ids.has(j.a) && ids.has(j.b)),
      ...(params.length ? { params } : {}),
    };
    const next = [item, ...library];
    saveLibrary(next);
    set({ library: next });
  },
  insertFromLibrary: (id) => {
    const { library, project } = get();
    const item = library.find((x) => x.id === id);
    if (!item) return;
    const spot = freeSpot(project);
    const asm: Assembly = { id: newId("asm"), name: item.name };
    const { parts, joints } = cloneParts(item.parts, item.joints, spot);
    const grouped = parts.map((p) => ({ ...p, group: item.parts.length > 1 ? asm.id : undefined }));
    get().commit((p) => {
      const have = new Set((p.params ?? []).map((x) => x.name.toLowerCase()));
      const params = [...(p.params ?? []), ...(item.params ?? []).filter((x) => !have.has(x.name.toLowerCase())).map((x) => ({ ...x, id: newId("param") }))];
      return {
        ...p,
        parts: [...p.parts, ...grouped],
        joints: [...p.joints, ...joints],
        ...(item.parts.length > 1 ? { assemblies: [...(p.assemblies ?? []), asm] } : {}),
        ...(params.length ? { params } : {}),
      };
    });
    set({ selection: grouped.map((x) => x.id), selectedJoint: null, openGroup: null });
  },
  removeFromLibrary: (id) => {
    const next = get().library.filter((x) => x.id !== id);
    saveLibrary(next);
    set({ library: next });
  },

  addParam: (name, value) => {
    const n = name.trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(n)) return "Names start with a letter and use only letters, numbers and _.";
    if ((get().project.params ?? []).some((x) => x.name.toLowerCase() === n.toLowerCase())) return `There's already a "${n}".`;
    get().commit((p) => ({ ...p, params: [...(p.params ?? []), { id: newId("param"), name: n, value: Math.round(value) }] }));
    return null;
  },
  updateParam: (id, patch) => {
    const { project } = get();
    const cur = (project.params ?? []).find((x) => x.id === id);
    if (!cur) return null;
    if (patch.name !== undefined && patch.name !== cur.name) {
      const n = patch.name.trim();
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(n)) return "Names start with a letter and use only letters, numbers and _.";
      if ((project.params ?? []).some((x) => x.id !== id && x.name.toLowerCase() === n.toLowerCase())) return `There's already a "${n}".`;
      get().commit((p) => renameParam(p, cur.name, n));
      return null;
    }
    if (patch.expr !== undefined) {
      if (patch.expr === null) {
        get().commit((p) => ({ ...p, params: p.params!.map((x) => (x.id === id ? (({ expr: _e, ...rest }) => rest)(x) : x)) }));
        return null;
      }
      const trial = (project.params ?? []).map((x) => (x.id === id ? { ...x, expr: patch.expr! } : x));
      const { errors } = solveParams(trial);
      if (errors.get(id)) return errors.get(id)!;
      get().commit((p) => ({ ...p, params: trial }));
      return null;
    }
    if (patch.value !== undefined)
      get().commit((p) => ({ ...p, params: p.params!.map((x) => (x.id === id ? (({ expr: _e, ...rest }) => ({ ...rest, value: Math.round(patch.value!) }))(x) : x)) }));
    return null;
  },
  removeParam: (id) => {
    const { project } = get();
    const cur = (project.params ?? []).find((x) => x.id === id);
    if (!cur) return;
    if (paramUsed(project, cur.name)) {
      // Freeze every formula that used it at its current value.
      get().commit((p) => {
        const params = (p.params ?? []).filter((x) => x.id !== id);
        const n = cur.name.toLowerCase();
        const uses = (e?: string) => !!e && (e.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? []).some((x) => x.toLowerCase() === n);
        return {
          ...p,
          params: params.map((x) => (uses(x.expr) ? (({ expr: _e, ...rest }) => rest)(x) : x)),
          parts: p.parts.map((x) => {
            if (!x.exprs) return x;
            const exprs = Object.fromEntries(Object.entries(x.exprs).filter(([, e]) => !uses(e)));
            return Object.keys(exprs).length ? { ...x, exprs } : (({ exprs: _e, ...rest }) => rest)(x);
          }),
        };
      });
    } else get().commit((p) => ({ ...p, params: (p.params ?? []).filter((x) => x.id !== id) }));
  },
  setPartExpr: (id, field, expr) => {
    const { project } = get();
    const part = project.parts.find((p) => p.id === id);
    if (!part) return null;
    if (expr === null || !expr.trim()) {
      if (!part.exprs?.[field]) return null;
      const { [field]: _gone, ...rest } = part.exprs;
      get().commit((p) => ({
        ...p,
        parts: p.parts.map((x) => (x.id === id ? (Object.keys(rest).length ? { ...x, exprs: rest } : (({ exprs: _e, ...r }) => r)(x)) : x)),
      }));
      return null;
    }
    let v: number;
    try {
      v = evaluateTicks(expr, project.params);
    } catch (e) {
      return (e as Error).message;
    }
    if ((field === "length" || field === "width") && v <= 0) return "That works out to zero or less.";
    if (!hasNames(expr)) {
      // Plain arithmetic: just a value, nothing to follow.
      get().commit((p) => ({
        ...p,
        parts: p.parts.map((x) => {
          if (x.id !== id) return x;
          const moved = setPartField(x, field, v);
          if (!moved.exprs?.[field]) return moved;
          const { [field]: _gone, ...rest } = moved.exprs;
          return Object.keys(rest).length ? { ...moved, exprs: rest } : (({ exprs: _e, ...r }) => r)(moved);
        }),
      }));
      return null;
    }
    get().commit((p) => ({
      ...p,
      parts: p.parts.map((x) => (x.id === id ? { ...setPartField(x, field, v), exprs: { ...(x.exprs ?? {}), [field]: expr.trim() } } : x)),
    }));
    return null;
  },

  insertTemplate: (res) => {
    const { project } = get();
    const origin = project.parts.length ? freeSpot(project) : ([0, 0, 0] as Vec3);
    const merged = mergeTemplate(project, res, origin);
    get().commit(() => merged.project);
    set({ selection: merged.ids, selectedJoint: null, selectedFeature: null, openGroup: null, dialog: null, isolated: null });
    get().fitView();
  },
  arraySelection: (axis, count, step) => {
    const { selection, project } = get();
    if (!selection.length || count < 2 || !step) return;
    const parts = selectedParts(project, selection);
    const all: Part[] = [];
    const allJoints: Joint[] = [];
    const allAsm: Assembly[] = [];
    for (let i = 1; i < count; i++) {
      const d: Vec3 = [0, 0, 0];
      d[axis] = Math.round(step * i);
      const c = cloneParts(parts, project.joints, d, project.assemblies);
      all.push(...c.parts);
      allJoints.push(...c.joints);
      allAsm.push(...c.assemblies);
    }
    get().commit((p) => ({ ...p, parts: [...p.parts, ...all], joints: [...p.joints, ...allJoints], ...withAssemblies(p, allAsm) }));
    set({ selection: [...selection, ...all.map((x) => x.id)] });
  },
  alignSelection: (axis, to) => {
    const { selection, project } = get();
    const parts = selectedParts(project, selection);
    if (parts.length < 2) return;
    const box = unionBoxes(parts.map(partWorldBox))!;
    const units = groupUnits(parts);
    const moved = units.flatMap((u) => {
      const b = unionBoxes(u.map(partWorldBox))!;
      const target = to === "min" ? box.min[axis] : to === "max" ? box.max[axis] : (box.min[axis] + box.max[axis]) / 2;
      const cur = to === "min" ? b.min[axis] : to === "max" ? b.max[axis] : (b.min[axis] + b.max[axis]) / 2;
      const d: Vec3 = [0, 0, 0];
      d[axis] = Math.round(target - cur);
      return translateParts(u, d);
    });
    get().commit((p) => replaceParts(p, moved));
  },
  distributeSelection: (axis) => {
    const { selection, project } = get();
    const units = groupUnits(selectedParts(project, selection));
    if (units.length < 3) return;
    const boxes = units.map((u) => ({ u, b: unionBoxes(u.map(partWorldBox))! })).sort((a, b) => a.b.min[axis] - b.b.min[axis]);
    const first = boxes[0].b;
    const last = boxes[boxes.length - 1].b;
    const sizes = boxes.reduce((s, x) => s + (x.b.max[axis] - x.b.min[axis]), 0);
    const gap = (last.max[axis] - first.min[axis] - sizes) / (boxes.length - 1);
    let at = first.min[axis];
    const moved: Part[] = [];
    for (const x of boxes) {
      const d: Vec3 = [0, 0, 0];
      d[axis] = Math.round(at - x.b.min[axis]);
      moved.push(...translateParts(x.u, d));
      at += x.b.max[axis] - x.b.min[axis] + gap;
    }
    get().commit((p) => replaceParts(p, moved));
  },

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
      openGroup: null,
      section: null,
      dialog: null,
      editing: null,
      editPoints: [],
      edgeRound: false,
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
      openGroup: null,
      section: null,
      dialog: null,
      editing: null,
      editPoints: [],
      edgeRound: false,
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

/**
 * Copies of parts (and the joints among them), moved by `delta` (world ticks).
 * Parts copied from an assembly land in a new assembly of their own.
 */
function cloneParts(
  parts: Part[],
  joints: Joint[],
  delta: Vec3,
  assemblies: Assembly[] = [],
): { parts: Part[]; joints: Joint[]; assemblies: Assembly[] } {
  const idMap = new Map<string, string>();
  const groupMap = new Map<string, Assembly>();
  const moved = translateParts(parts, delta);
  const copies = moved.map((x) => {
    const id = newId("part");
    idMap.set(x.id, id);
    let group: string | undefined;
    if (x.group) {
      let g = groupMap.get(x.group);
      if (!g) {
        const src = assemblies.find((a) => a.id === x.group);
        g = { id: newId("asm"), name: src ? copyName(src.name) : "Assembly" };
        groupMap.set(x.group, g);
      }
      group = g.id;
    }
    const { hidden: _h, group: _g, ...rest } = x;
    return { ...rest, id, ...(group ? { group } : {}) };
  });
  const js = joints
    .filter((j) => idMap.has(j.a) && idMap.has(j.b))
    .map((j) => ({ ...j, id: newId("joint"), a: idMap.get(j.a)!, b: idMap.get(j.b)! }));
  return { parts: copies, joints: js, assemblies: [...groupMap.values()] };
}

/** "Drawer" -> "Drawer 2" -> "Drawer 3". */
function copyName(name: string): string {
  const m = name.match(/^(.*?)\s+(\d+)$/);
  return m ? `${m[1]} ${Number(m[2]) + 1}` : `${name} 2`;
}

const withAssemblies = (p: Project, add: Assembly[]) => (add.length ? { assemblies: [...(p.assemblies ?? []), ...add] } : {});

/** Drop assemblies with fewer than two parts left. */
function pruneAssemblies(p: Project): Project {
  if (!p.assemblies?.length) return p;
  const count = new Map<string, number>();
  for (const x of p.parts) if (x.group) count.set(x.group, (count.get(x.group) ?? 0) + 1);
  const keep = p.assemblies.filter((a) => (count.get(a.id) ?? 0) >= 2);
  if (keep.length === p.assemblies.length) return p;
  const ids = new Set(keep.map((a) => a.id));
  const out: Project = {
    ...p,
    parts: p.parts.map((x) => (x.group && !ids.has(x.group) ? (({ group: _g, ...rest }) => rest)(x) : x)),
  };
  if (keep.length) out.assemblies = keep;
  else delete out.assemblies;
  return out;
}

/** Selected parts bundled so an assembly moves as one unit (for align and distribute). */
function groupUnits(parts: Part[]): Part[][] {
  const by = new Map<string, Part[]>();
  const out: Part[][] = [];
  for (const p of parts) {
    if (!p.group) {
      out.push([p]);
      continue;
    }
    const list = by.get(p.group);
    if (list) list.push(p);
    else {
      const l = [p];
      by.set(p.group, l);
      out.push(l);
    }
  }
  return out;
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
