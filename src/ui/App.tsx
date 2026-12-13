import { useEffect, useState } from "react";
import { SNAP_STEPS } from "../core/units";
import { EXAMPLES } from "../examples";
import { isDesktop, openProjectFile, saveProjectFile } from "../io/files";
import { Scene } from "../scene/Scene";
import { useStore, type ViewName } from "../store";
import { Catalog } from "./Catalog";
import { Inspector } from "./Inspector";
import { PlanView } from "./PlanView";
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
  const [error, setError] = useState<string | null>(null);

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
      } else if (k === "escape") st.select(null);
      else if (k === "r") st.rotateSelection(e.shiftKey ? 0 : 1);
      else if (k === "t") st.rotateSelection(2);
      else if (k === "f") st.setView(st.view);
      else {
        const v = VIEWS.find((x) => x.key === k);
        if (v) st.setView(v.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
        {screen === "design" && (
          <>
            <div className="group segmented">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  className={view === v.id ? "active" : ""}
                  onClick={() => setView(v.id)}
                  title={`${v.label} view (${v.key})`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <label className="snap">
              Snap
              <select
                value={project.settings.snap}
                onChange={(e) =>
                  useStore.getState().commit((p) => ({ ...p, settings: { ...p.settings, snap: Number(e.target.value) } }))
                }
              >
                {SNAP_STEPS.map((s) => (
                  <option key={s.ticks} value={s.ticks}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <nav className="group segmented tabs">
          <button className={screen === "design" ? "active" : ""} onClick={() => setScreen("design")}>Design</button>
          <button className={screen === "plan" ? "active" : ""} onClick={() => setScreen("plan")}>Cut list &amp; plan</button>
          <button className={screen === "tools" ? "active" : ""} onClick={() => setScreen("tools")}>My tools</button>
        </nav>
      </header>
      {error && (
        <div className="error-bar" role="alert">
          {error} <button onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      <main className={`screen-${screen}`}>
        <div className="design" hidden={screen !== "design"}>
          <Catalog />
          <div className="viewport">
            <Scene />
            {project.parts.length === 0 && (
              <div className="empty-hint">
                <p>Add a board or sheet from the list on the left, or open an example from the toolbar.</p>
              </div>
            )}
            <div className="help">
              Drag arrows to move · drag cones to resize · Shift+click to multi-select · R / Shift+R / T rotate ·
              Ctrl/⌘+D duplicate · Del delete
            </div>
          </div>
          <Inspector />
        </div>
        {screen === "plan" && <PlanView />}
        {screen === "tools" && <ToolsView />}
      </main>
      {!isDesktop() && <div className="web-badge" title="Running in a browser. Files download and upload instead of using native dialogs.">browser preview</div>}
    </div>
  );
}
