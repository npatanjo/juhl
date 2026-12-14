import { useEffect, useRef, useState } from "react";
import { SNAP_STEPS } from "../core/units";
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
import { Scene, viewRef } from "../scene/Scene";
import { useStore, type ViewName } from "../store";
import { Catalog } from "./Catalog";
import { Inspector } from "./Inspector";
import { Marquee } from "./Marquee";
import { PlanView } from "./PlanView";
import { ShortcutHelp } from "./ShortcutHelp";
import { ToolsView } from "./ToolsView";

const VIEWS: { id: ViewName; label: string; key: string }[] = [
  { id: "3d", label: "3D", key: "1" },
  { id: "top", label: "Top", key: "2" },
  { id: "front", label: "Front", key: "3" },
  { id: "side", label: "Side", key: "4" },
];

function confirmDiscard(): boolean {
  return !useStore.getState().dirty || window.confirm("You have unsaved changes. Discard them?");
}

export function App() {
  const screen = useStore((s) => s.screen);
  const setScreen = useStore((s) => s.setScreen);
  const project = useStore((s) => s.project);
  const dirty = useStore((s) => s.dirty);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const gizmo = useStore((s) => s.gizmo);
  const xray = useStore((s) => s.xray);
  const showLabels = useStore((s) => s.showLabels);
  const measuring = useStore((s) => s.measuring);
  const renderMode = useStore((s) => s.renderMode);
  const isolated = useStore((s) => s.isolated);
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
      if (viewRef.canvas) await saveCanvasImage(viewRef.canvas, `${project.name || "Furnature"}.png`);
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
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        st.redo();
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
        setTimeout(() => window.print(), 100);
      } else if (mod) return;
      else if (st.screen !== "design") return;
      else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        st.deleteSelection();
      } else if (k === "escape") {
        if (st.measuring) st.setViewOption({ measuring: false });
        else if (st.renderMode) st.setViewOption({ renderMode: false });
        else st.select(null);
      } else if (k === "r") st.rotateSelection(e.shiftKey ? 0 : 1);
      else if (k === "t") st.rotateSelection(2);
      else if (k === "q") st.setViewOption({ gizmo: st.gizmo === "rotate" ? "move" : "rotate" });
      else if (k === "g" || k === "w") st.setViewOption({ gizmo: "move" });
      else if (k === "x") st.setViewOption({ xray: !st.xray });
      else if (k === "m") st.setViewOption({ measuring: !st.measuring });
      else if (k === "l") st.setViewOption({ showLabels: !st.showLabels });
      else if (k === "h") {
        if (e.altKey) st.showAll();
        else st.hideSelection();
      } else if (k === "i") st.isolateSelection();
      else if (k === "f") st.setView(st.view);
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
        const v = VIEWS.find((x) => x.key === k);
        if (v) st.setView(v.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.title = `${project.name}${dirty ? " •" : ""} — Furnature`;
  }, [project.name, dirty]);

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">Furnature</div>
        <div className="group">
          <button onClick={doNew} title="New project">New</button>
          <button onClick={doOpen} title="Open a .furn file (Ctrl/⌘+O)">Open</button>
          <button onClick={() => doSave(false)} title="Save (Ctrl/⌘+S)">Save</button>
          <button onClick={() => doSave(true)} title="Save as (Shift+Ctrl/⌘+S)">Save as</button>
          <select
            value=""
            aria-label="Open an example"
            onChange={(e) => {
              const ex = EXAMPLES.find((x) => x.name === e.target.value);
              if (ex && confirmDiscard()) useStore.getState().loadProject(ex.make(), null);
            }}
          >
            <option value="">Examples…</option>
            {EXAMPLES.map((x) => (
              <option key={x.name}>{x.name}</option>
            ))}
          </select>
        </div>
        <div className="group">
          <button onClick={() => useStore.getState().undo()} disabled={!canUndo} title="Undo (Ctrl/⌘+Z)">Undo</button>
          <button onClick={() => useStore.getState().redo()} disabled={!canRedo} title="Redo (Shift+Ctrl/⌘+Z)">Redo</button>
        </div>
        <input
          className="project-name"
          value={project.name}
          aria-label="Project name"
          onChange={(e) => useStore.getState().renameProject(e.target.value)}
        />
        {dirty && <span className="dirty" title="Unsaved changes">●</span>}
        <div className="spacer" />
        <nav className="group segmented tabs">
          <button className={screen === "design" ? "active" : ""} onClick={() => setScreen("design")}>Design</button>
          <button className={screen === "plan" ? "active" : ""} onClick={() => setScreen("plan")}>Cut list &amp; plan</button>
          <button className={screen === "tools" ? "active" : ""} onClick={() => setScreen("tools")}>My tools</button>
        </nav>
      </header>
      {screen === "design" && (
        <div className="subbar">
          <div className="group segmented">
            <button className={gizmo === "move" ? "active" : ""} onClick={() => setOpt({ gizmo: "move" })} title="Move and resize (G)">
              ✥ Move
            </button>
            <button className={gizmo === "rotate" ? "active" : ""} onClick={() => setOpt({ gizmo: "rotate" })} title="Rotate to any angle (Q)">
              ⟳ Rotate
            </button>
          </div>
          <button className={measuring ? "active" : ""} onClick={() => setOpt({ measuring: !measuring })} title="Tape measure: click two points (M)">
            📏 Measure
          </button>
          <button className={xray ? "active" : ""} onClick={() => setOpt({ xray: !xray })} title="See through parts (X)">
            X-ray
          </button>
          <button className={showLabels ? "active" : ""} onClick={() => setOpt({ showLabels: !showLabels })} title="Show cut list letters on parts (L)">
            Labels
          </button>
          {isolated && (
            <button className="active" onClick={() => useStore.getState().isolateSelection()} title="Show everything again (I)">
              Showing {isolated.length} isolated · show all
            </button>
          )}
          <div className="sep" />
          <div className="group segmented">
            {VIEWS.map((v) => (
              <button key={v.id} className={view === v.id ? "active" : ""} onClick={() => setView(v.id)} title={`${v.label} view (${v.key})`}>
                {v.label}
              </button>
            ))}
          </div>
          <label className="snap">
            Snap
            <select
              value={project.settings.snap}
              onChange={(e) => useStore.getState().commit((p) => ({ ...p, settings: { ...p.settings, snap: Number(e.target.value) } }))}
            >
              {SNAP_STEPS.map((s) => (
                <option key={s.ticks} value={s.ticks}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="spacer" />
          <button className={renderMode ? "active" : ""} onClick={() => setOpt({ renderMode: !renderMode, measuring: false })} title="Realistic render with soft shadows">
            ✨ Render
          </button>
          {renderMode && <button onClick={doImage}>Save picture</button>}
          <button onClick={() => setShowKeys(true)} title="Keyboard shortcuts (?)">?</button>
        </div>
      )}
      {restore && (
        <div className="restore-bar" role="alert">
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
        <div className="error-bar" role="alert">
          {error} <button onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      <main className={`screen-${screen}`}>
        <div className="design" hidden={screen !== "design"}>
          <Catalog />
          <div className={`viewport${measuring ? " measuring" : ""}`}>
            <Scene />
            <Marquee />
            {project.parts.length === 0 && (
              <div className="empty-hint">
                <p>Add a board or sheet from the list on the left, or open an example from the toolbar.</p>
              </div>
            )}
            {measuring && <div className="mode-hint">Tape measure: click two points on parts. Esc to stop.</div>}
            {!renderMode && (
              <div className="help">
                Drag arrows to move · cones to resize · Q rotate · Shift+drag to box-select · click a selected part's face to
                cut there · ? for all keys
              </div>
            )}
          </div>
          {!renderMode && <Inspector />}
        </div>
        {screen === "plan" && <PlanView />}
        {screen === "tools" && <ToolsView />}
      </main>
      {showKeys && <ShortcutHelp onClose={() => setShowKeys(false)} />}
      {!isDesktop() && (
        <div className="web-badge" title="Running in a browser. Files download and upload instead of using native dialogs.">
          browser preview
        </div>
      )}
    </div>
  );
}
