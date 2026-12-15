import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { EXAMPLES } from "../examples";
import {
  clearAutosave,
  isDesktop,
  openProjectFile,
  readAutosave,
  saveCanvasImage,
  saveProjectFile,
  writeAutosave,
} from "../io/files";
import * as THREE from "three";
import { putBack, shapePoints } from "../core/facets";
import { isMade, localSize } from "../core/model";
import { orbitView } from "../scene/Navigation";
import { faceAtScreen, partAtScreen, Scene, viewRef } from "../scene/Scene";
import { useStore, type ViewKey } from "../store";
import { nearestFlat, rollFlat, turnFlat } from "../core/flatView";
import { Dialogs } from "./Dialogs";
import { BuildCheckButton, BuildCheckPanel } from "./BuildCheck";
import { ContextMenu } from "./ContextMenu";
import { BrandMark, FileMenu } from "./FileMenu";
import { Icon } from "./icons";
import { LeftPanel } from "./LeftPanel";
import { SmartBar } from "./SmartBar";
import { FlatBar, SectionBar, ViewBar } from "./ViewBar";
import { Inspector } from "./Inspector";
import { Marquee } from "./Marquee";
import { EDIT_KEYS, PartEditor } from "./PartEditor";
import { ShortcutHelp } from "./ShortcutHelp";
import { ToolsView } from "./ToolsView";
import { Tooltips } from "./Tooltip";
import { media, resolveTheme, type ThemePref } from "./theme";

// The plan (cut list, drawings, steps) loads separately, so the modeler starts faster.
const loadPlan = () => import("./PlanView");
const PlanView = lazy(() => loadPlan().then((m) => ({ default: m.PlanView })));

const VIEW_KEYS: Record<string, ViewKey> = { "1": "3d", "2": "top", "3": "front", "4": "right" };

/** Ctrl/⌘ + number views: 1 the 3D home view, 2 to 7 the sides in 2D, 8 the side nearest to where you're looking from. */
const STD_VIEWS: Record<string, ViewKey | null> = {
  "1": "3d",
  "2": "front",
  "3": "back",
  "4": "top",
  "5": "bottom",
  "6": "right",
  "7": "left",
  "8": null,
};
const HOME_DIR: [number, number, number] = [0.75, 0.6, 1];

/** 5: look straight at the face under the pointer; off any part, the side nearest to how you're looking. */
function lookAtPointer(x: number, y: number) {
  const st = useStore.getState();
  const hit = faceAtScreen(x, y);
  if (hit) return st.lookAtFace(hit.partId, hit.normal, hit.local);
  const dir = viewDir();
  if (dir) st.setFlat(nearestFlat(dir));
}

/** The way the view looks from (toward the camera). */
function viewDir(): [number, number, number] | null {
  const c = viewRef.camera;
  const t = (viewRef.controls as unknown as { target?: THREE.Vector3 } | null)?.target;
  if (!c || !t) return null;
  const d = c.position.clone().sub(t).normalize();
  return [d.x, d.y, d.z];
}

/**
 * Keys in the part editor. Returns true when the key was the editor's: tool
 * keys, Esc stepping back (sketch, then tool, then out), Enter to finish,
 * Delete for the picked cut. Keys that would move or turn the part do nothing.
 */
function editorKey(e: KeyboardEvent, k: string): boolean {
  const st = useStore.getState();
  const ed = st.editing;
  if (!ed) return false;
  // A cut waiting for its depth (or any drag) finishes first: its own keys handle it.
  if (st.dragging) return true;
  if (k === "escape") {
    if (st.measuring) st.setViewOption({ measuring: false });
    else if (ed.tool !== "select") st.setEditTool("select");
    else if (st.editPoints.length) st.pickPoints([]);
    else if (st.selectedFeature) st.selectFeature(null);
    else st.leaveEditor();
    return true;
  }
  if (k === "enter") {
    e.preventDefault();
    if (ed.tool !== "select") st.setEditTool("select");
    else st.leaveEditor();
    return true;
  }
  if (k === "delete" || k === "backspace") {
    e.preventDefault();
    const part = st.project.parts.find((p) => p.id === ed.partId);
    if (st.editPoints.length && part && !isMade(part)) {
      // Picked corners go back where they were; added points go away.
      const d = localSize(part);
      const pts = shapePoints(part.features, d);
      st.setShapePoints(part.id, putBack(pts, st.editPoints.filter((i) => i < pts.length), d));
      st.pickPoints([]);
      return true;
    }
    const f = st.selectedFeature;
    if (f) st.removeFeature(f.partId, f.featureId);
    return true;
  }
  if (k === "m") {
    if (ed.tool !== "select") st.setEditTool("select");
    st.setViewOption({ measuring: !st.measuring });
    return true;
  }
  const tool = EDIT_KEYS[k];
  if (tool) {
    // The drawing and cutting tools are for boards (their buttons are greyed out for other parts).
    const part = st.project.parts.find((p) => p.id === ed.partId);
    if (tool === "select" || (part && !isMade(part))) st.setEditTool(ed.tool === tool ? "select" : tool);
    return true;
  }
  // The part stays put in the editor.
  if (["q", "e", "w", "i", "r", "t", "pageup", "pagedown"].includes(k) || k.startsWith("arrow")) {
    e.preventDefault();
    return true;
  }
  return false;
}

export function confirmDiscard(): boolean {
  return !useStore.getState().dirty || window.confirm("You have unsaved changes. Discard them?");
}

/** Keeps the resolved theme in the store and on <html data-theme>, following the system while the preference is "system". */
const THEME_NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
const THEME_LABEL: Record<ThemePref, string> = { system: "Appearance: match my computer", light: "Appearance: light", dark: "Appearance: dark" };

/** Cycles the appearance: match the computer, light, dark. */
function ThemeButton() {
  const pref = useStore((s) => s.themePref);
  const set = useStore((s) => s.setThemePref);
  return (
    <button className="icon-btn" onClick={() => set(THEME_NEXT[pref])} title={`${THEME_LABEL[pref]}. Click to change.`} aria-label={THEME_LABEL[pref]}>
      <Icon name={pref === "system" ? "appearance" : pref === "light" ? "sun" : "moon"} />
    </button>
  );
}

function useThemeSync() {
  const pref = useStore((s) => s.themePref);
  useEffect(() => {
    const apply = () => {
      const t = resolveTheme(pref);
      document.documentElement.dataset.theme = t;
      document.documentElement.style.colorScheme = t;
      if (useStore.getState().theme !== t) useStore.setState({ theme: t });
    };
    apply();
    const m = media();
    if (pref !== "system" || !m) return;
    m.addEventListener("change", apply);
    return () => m.removeEventListener("change", apply);
  }, [pref]);
}

export function App() {
  useThemeSync();
  const screen = useStore((s) => s.screen);
  const setScreen = useStore((s) => s.setScreen);
  // Only what the header needs: subscribing to the whole design would redraw
  // the entire app, 3D view included, on every step of a drag.
  const projectName = useStore((s) => s.project.name);
  const partCount = useStore((s) => s.project.parts.length);
  const openGroupName = useStore((s) => (s.openGroup ? s.project.assemblies?.find((a) => a.id === s.openGroup)?.name : undefined));
  const dirty = useStore((s) => s.dirty);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const measuring = useStore((s) => s.measuring);
  const attach = useStore((s) => s.attach);
  const edgeRound = useStore((s) => s.edgeRound);
  const editing = useStore((s) => !!s.editing);
  const renderMode = useStore((s) => s.renderMode);
  const openGroup = useStore((s) => s.openGroup);
  const setOpt = useStore((s) => s.setViewOption);
  const [error, setError] = useState<string | null>(null);
  const [restore, setRestore] = useState(() => {
    const a = readAutosave();
    return a && a.unsaved && a.project.parts.length ? a : null;
  });
  const [showKeys, setShowKeys] = useState(false);

  const doSave = async (saveAs = false) => {
    try {
      const st = useStore.getState();
      const path = await saveProjectFile(st.project, st.filePath, saveAs);
      if (path !== false) st.markSaved(path);
    } catch (e) {
      setError(`Couldn't save: ${(e as Error).message ?? e}`);
    }
  };
  const doOpen = async () => {
    if (!confirmDiscard()) return;
    try {
      const r = await openProjectFile();
      if (r) useStore.getState().loadProject(r.project, r.path);
    } catch (e) {
      setError((e as Error).message ?? String(e));
    }
  };
  const doNew = () => {
    if (confirmDiscard()) useStore.getState().newProject();
  };
  const doImage = async () => {
    try {
      if (viewRef.canvas) await saveCanvasImage(viewRef.canvas, `${useStore.getState().project.name || "Furnature"}.png`);
    } catch (e) {
      setError(`Couldn't save the picture: ${(e as Error).message ?? e}`);
    }
  };

  // Autosave a copy of the design a moment after every change, so a crash or a closed window loses nothing.
  const timer = useRef<number | undefined>(undefined);
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (s.project === prev.project && s.dirty === prev.dirty) return;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          const st = useStore.getState();
          if (!st.project.parts.length && !st.dirty) return;
          writeAutosave(st.project, st.filePath, st.dirty);
        }, 1200);
      }),
    [],
  );

  // Fetch the plan screen once things are quiet, so opening it is instant.
  useEffect(() => {
    const idle = (window as any).requestIdleCallback as ((fn: () => void) => number) | undefined;
    if (idle) idle(() => void loadPlan());
    else setTimeout(() => void loadPlan(), 2000);
  }, []);

  // Set while E is held down for the rotate rings.
  const heldRotate = useRef(false);
  // Where the pointer is, for Space (zoom to the part under it).
  const pointer = useRef({ x: -1, y: -1 });
  useEffect(() => {
    const track = (e: PointerEvent) => void (pointer.current = { x: e.clientX, y: e.clientY });
    window.addEventListener("pointermove", track, { passive: true });
    return () => window.removeEventListener("pointermove", track);
  }, []);

  // A picked menu (wood, thickness, finish) lets go of the keyboard, so the next
  // shortcut works instead of jumping the menu to a choice starting with that letter.
  useEffect(() => {
    const done = (e: Event) => {
      if (e.target instanceof HTMLSelectElement && !e.target.closest(".dialog, .modal")) e.target.blur();
    };
    document.addEventListener("change", done, true);
    return () => document.removeEventListener("change", done, true);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, select, textarea")) return;
      const st = useStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        // Not in the middle of a drag (or a cut waiting for its depth): that finishes first.
        if (st.dragging) return;
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        if (!st.dragging) st.redo();
      } else if (mod && k === "s") {
        e.preventDefault();
        doSave(e.shiftKey);
      } else if (mod && k === "o") {
        e.preventDefault();
        doOpen();
      } else if (mod && k === "d") {
        e.preventDefault();
        st.duplicateSelection();
      } else if (mod && k === "c") {
        st.copySelection();
      } else if (mod && k === "v") {
        st.paste();
      } else if (mod && k === "a") {
        e.preventDefault();
        st.selectAll();
      } else if (mod && k === "p") {
        e.preventDefault();
        st.setScreen("plan");
        void loadPlan().then(() => setTimeout(() => window.print(), 150));
      } else if (mod && k === "g") {
        e.preventDefault();
        if (e.shiftKey) st.ungroupSelection();
        else st.makeAssembly();
      } else if (mod && st.screen === "design" && STD_VIEWS[k] !== undefined) {
        // Shapr3D's standard views: Ctrl/⌘ + 1 home (3D); 2 front, 3 back, 4 top, 5 bottom, 6 right, 7 left (2D); 8 nearest side.
        e.preventDefault();
        const v = STD_VIEWS[k];
        if (v === "3d") st.aimView({ dir: HOME_DIR });
        else if (v) st.setView(v);
        else {
          const dir = viewDir();
          if (dir) st.setFlat(nearestFlat(dir));
        }
      } else if (mod && st.screen === "design" && k.startsWith("arrow")) {
        e.preventDefault();
        if (st.view === "2d") {
          // 2D: a quarter turn to the next side, staying 2D (Shift+left/right rolls the view in its plane).
          const dx = k === "arrowleft" ? -1 : k === "arrowright" ? 1 : 0;
          const dy = k === "arrowup" ? 1 : k === "arrowdown" ? -1 : 0;
          if (e.shiftKey && dx) st.setFlat(rollFlat(st.flat, dx), true);
          else st.setFlat(turnFlat(st.flat, dx, dy), true);
          return;
        }
        // Turn the view 15° (Shift: 45°).
        const a = THREE.MathUtils.degToRad(e.shiftKey ? 45 : 15);
        if (k === "arrowleft") orbitView(-a, 0);
        if (k === "arrowright") orbitView(a, 0);
        if (k === "arrowup") orbitView(0, -a);
        if (k === "arrowdown") orbitView(0, a);
      } else if (mod) return;
      else if (st.screen !== "design") return;
      else if (st.editing && !st.dialog && editorKey(e, k)) return;
      else if (k === "enter" && st.selection.length === 1 && !st.dialog && !st.attach) {
        e.preventDefault();
        st.editPart(st.selection[0]);
      } else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        st.deleteSelection();
      } else if (k === "escape") {
        if (st.dialog) {
          // Escaping a sketch that was just started discards it.
          if (st.dialog.kind === "sketch" && st.dialog.isNew) st.discardNewFeature(st.dialog.partId, st.dialog.featureId);
          st.setViewOption({ dialog: null });
        }
        else if (st.attach) st.setViewOption({ attach: null });
        else if (st.edgeRound) st.setViewOption({ edgeRound: false });
        else if (st.measuring) st.setViewOption({ measuring: false });
        else if (st.renderMode) st.setViewOption({ renderMode: false });
        else if (st.openGroup) {
          const g = st.openGroup;
          st.select(null);
          st.selectAssembly(g);
        } else st.select(null);
      } else if (k === "r") st.rotateSelection(e.shiftKey ? 0 : 1);
      else if (k === "t") st.rotateSelection(2);
      else if (k === "q") st.setViewOption({ gizmo: st.gizmo === "rotate" ? "move" : "rotate" });
      else if (k === "e") {
        // Hold E for the rotate rings; letting go brings the move arrows back.
        if (!e.repeat && st.gizmo === "move" && !heldRotate.current) {
          heldRotate.current = true;
          st.setViewOption({ gizmo: "rotate" });
        }
      }
      else if (k === "g" || k === "w") st.setViewOption({ gizmo: "move" });
      else if (k === "x") st.setViewOption({ xray: !st.xray });
      else if (k === "m") st.setViewOption({ measuring: !st.measuring, attach: null });
      else if (k === "a" && st.selection.length) st.setViewOption({ attach: st.attach ? null : { step: "from" }, measuring: false });
      else if (k === "l") st.setViewOption({ showLabels: !st.showLabels });
      else if (k === "h") {
        if (e.altKey) st.showAll();
        else st.hideSelection();
      } else if (k === "i") st.isolateSelection();
      else if (k === "f") st.fitView();
      else if (k === "5") lookAtPointer(pointer.current.x, pointer.current.y);
      else if (k === " ") {
        // Space: zoom to the part under the pointer (or the selection, or everything).
        e.preventDefault();
        const id = partAtScreen(pointer.current.x, pointer.current.y);
        if (id) st.aimView({ ids: [id] });
        else st.fitView();
      }
      else if (k === "?") setShowKeys((v) => !v);
      else if (k.startsWith("arrow") || k === "pageup" || k === "pagedown") {
        if (!st.selection.length) return;
        e.preventDefault();
        const step = e.shiftKey ? 64 : st.project.settings.snap;
        const d: [number, number, number] = [0, 0, 0];
        if (k === "arrowleft") d[0] = -step;
        if (k === "arrowright") d[0] = step;
        if (k === "arrowup") d[e.altKey ? 1 : 2] = e.altKey ? step : -step;
        if (k === "arrowdown") d[e.altKey ? 1 : 2] = e.altKey ? -step : step;
        if (k === "pageup") d[1] = step;
        if (k === "pagedown") d[1] = -step;
        st.moveSelectionBy(d);
      } else {
        const v = VIEW_KEYS[k];
        if (v) st.setView(v);
      }
    };
    // Letting go of E (or leaving the window) puts the move arrows back, once any ring drag is done.
    const release = () => {
      if (!heldRotate.current) return;
      heldRotate.current = false;
      const back = () => {
        const st = useStore.getState();
        if (st.gizmo === "rotate") st.setViewOption({ gizmo: "move" });
      };
      if (!useStore.getState().dragging) return back();
      const stop = useStore.subscribe((st) => {
        if (st.dragging) return;
        stop();
        back();
      });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "e") release();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.title = `${projectName}${dirty ? " •" : ""} — Furnature`;
  }, [projectName, dirty]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="island left">
          <span className="brand" title="Furnature">
            <BrandMark />
          </span>
          <FileMenu onNew={doNew} onOpen={doOpen} onSave={() => doSave(false)} onSaveAs={() => doSave(true)} onImage={doImage} />
          <div className="isep" />
          <input
            className="project-name"
            value={projectName}
            aria-label="Project name"
            onChange={(e) => useStore.getState().renameProject(e.target.value)}
          />
          {dirty && <span className="dirty-dot" title="Unsaved changes" />}
        </div>
        <nav className="island tabs" aria-label="Screens">
          <button className={screen === "design" ? "active" : ""} onClick={() => setScreen("design")}>
            <Icon name="cube" size={16} /> Design
          </button>
          <button className={screen === "plan" ? "active" : ""} onClick={() => setScreen("plan")}>
            <Icon name="plan" size={16} /> Plan
          </button>
          <button className={screen === "tools" ? "active" : ""} onClick={() => setScreen("tools")}>
            <Icon name="wrench" size={16} /> My tools
          </button>
        </nav>
        <div className="island right">
          <button className="icon-btn" onClick={() => useStore.getState().undo()} disabled={!canUndo} title="Undo (Ctrl/⌘+Z)">
            <Icon name="undo" />
          </button>
          <button className="icon-btn" onClick={() => useStore.getState().redo()} disabled={!canRedo} title="Redo (Shift+Ctrl/⌘+Z)">
            <Icon name="redo" />
          </button>
          <div className="isep" />
          <BuildCheckButton />
          <ThemeButton />
          {screen === "design" && (
            <>
              <button
                className={`icon-btn${renderMode ? " active" : ""}`}
                onClick={() => setOpt({ renderMode: !renderMode, measuring: false })}
                title="Render: studio lighting and soft shadows"
              >
                <Icon name="render" />
              </button>
              <button className="icon-btn" onClick={() => setShowKeys(true)} title="Keyboard shortcuts (?)">
                <Icon name="help" />
              </button>
            </>
          )}
        </div>
      </header>
      {restore && (
        <div className="banner restore-bar" role="alert">
          Furnature kept a copy of “{restore.project.name}” with changes that weren't saved (
          {new Date(restore.savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}).
          <button
            className="primary"
            onClick={() => {
              const st = useStore.getState();
              st.loadProject(restore.project, restore.filePath);
              useStore.setState({ dirty: true });
              setRestore(null);
            }}
          >
            Restore it
          </button>
          <button
            onClick={() => {
              clearAutosave();
              setRestore(null);
            }}
          >
            Discard
          </button>
        </div>
      )}
      {error && (
        <div className="banner error-bar" role="alert">
          {error} <button onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      <main className={`screen-${screen}`}>
        <div className="stage" hidden={screen !== "design"}>
          <div className={`viewport${measuring ? " measuring" : ""}`} onContextMenu={(e) => e.preventDefault()}>
            <Scene />
            <Marquee />
          </div>
          {!renderMode && !editing && <LeftPanel />}
          {!renderMode && (
            <div className="right-dock">
              <Inspector />
              <ViewBar />
            </div>
          )}
          {!renderMode && !editing && <SmartBar />}
          {!renderMode && <PartEditor />}
          {renderMode && (
            <div className="float smartbar">
              <span className="sb-tip">Render view. Right-drag to orbit, scroll to zoom.</span>
              <button className="sb" onClick={doImage}>
                <Icon name="file" />
                Save picture
              </button>
              <button className="sb" onClick={() => setOpt({ renderMode: false })}>
                <Icon name="close" />
                Done
              </button>
            </div>
          )}
          {partCount === 0 && !renderMode && (
            <div className="empty-hint">
              <div className="empty-card">
                <BrandMark size={34} />
                <h2>Start a design</h2>
                <p>Add a board from the panel on the left, build a cabinet or table from a template, or open an example.</p>
                <div className="btn-row">
                  <button className="primary" onClick={() => setOpt({ dialog: { kind: "wizard" } })}>
                    Start from a template
                  </button>
                  <button onClick={() => useStore.getState().loadProject(EXAMPLES[2].make(), null)}>Open the oak table</button>
                </div>
              </div>
            </div>
          )}
          {!renderMode && <SectionBar />}
          {!renderMode && <FlatBar />}
          {measuring && <div className="mode-hint">Tape measure: click two points. Esc to stop.</div>}
          {edgeRound && !measuring && !editing && <div className="mode-hint">Round edges: drag an edge in to round it over. Sizes snap to your router bits. Esc when done.</div>}
          {attach && (
            <div className="mode-hint">
              {attach.step === "from"
                ? "Attach: click the face of the selected part that should touch."
                : "Now click the face it should sit against. It can be an angled cut."}{" "}
              Esc to stop.
            </div>
          )}
          {openGroup && !measuring && !attach && !editing && (
            <div className="mode-hint">
              Editing “{openGroupName}”. Click outside or press Esc to close it.
            </div>
          )}
          <Dialogs />
          <ContextMenu />
          <BuildCheckPanel />
        </div>
        {screen === "plan" && (
          <Suspense fallback={null}>
            <PlanView />
          </Suspense>
        )}
        {screen === "tools" && <ToolsView />}
      </main>
      {showKeys && <ShortcutHelp onClose={() => setShowKeys(false)} />}
      <Tooltips />
      {!isDesktop() && (
        <div className="web-badge" title="Running in a browser. Files download and upload instead of using native dialogs.">
          browser preview
        </div>
      )}
    </div>
  );
}
