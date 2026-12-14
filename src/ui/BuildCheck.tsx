/**
 * "Can I build this?" Runs only when you ask (the header button), unless you
 * turn on Live check, which reruns it a moment after each edit. Results are
 * ranked worst first, each with a fix; clicking one selects its parts.
 */
import { useEffect } from "react";
import { LEVEL_NAME, type BuildIssue, type BuildLevel } from "../core/buildability";
import { useStore } from "../store";
import { Icon } from "./icons";

const LIVE_DELAY_MS = 700;

/** Header button: runs the check and opens the results. */
export function BuildCheckButton() {
  const open = useStore((s) => s.buildOpen);
  const check = useStore((s) => s.buildCheck);
  const live = useStore((s) => s.buildLive);
  const worst = check?.issues[0]?.level;
  return (
    <button
      className={`icon-btn build-btn${open ? " active" : ""}${worst ? ` lvl-${worst}` : ""}`}
      title={live ? "Buildability (live check is on)" : "Check buildability: can you make this with your tools?"}
      onClick={() => {
        const s = useStore.getState();
        if (open) return s.setViewOption({ buildOpen: false });
        s.runBuildCheck();
        s.setViewOption({ buildOpen: true });
      }}
    >
      <Icon name="warn" />
      {check && check.issues.length > 0 && <span className="build-count">{check.issues.length}</span>}
      {live && <span className="build-live-dot" />}
    </button>
  );
}

/** With Live check on, rerun after edits settle (never mid-drag). */
export function useLiveBuildCheck() {
  const live = useStore((s) => s.buildLive);
  const project = useStore((s) => s.project);
  const tools = useStore((s) => s.tools);
  const dragging = useStore((s) => s.dragging);
  useEffect(() => {
    if (!live || dragging) return;
    const t = window.setTimeout(() => useStore.getState().runBuildCheck(), LIVE_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [live, project, tools, dragging]);
}

const ORDER: BuildLevel[] = ["impossible", "tool", "hard"];

export function BuildCheckPanel() {
  useLiveBuildCheck();
  const open = useStore((s) => s.buildOpen);
  const check = useStore((s) => s.buildCheck);
  const live = useStore((s) => s.buildLive);
  if (!open) return null;
  const s = useStore.getState();
  const issues = check?.issues ?? [];
  const pick = (i: BuildIssue) => {
    const ids = i.parts.filter((id) => s.project.parts.some((p) => p.id === id));
    if (ids.length) useStore.setState({ selection: ids, selectedJoint: null, selectedFeature: null });
  };
  return (
    <div className="float build-panel" role="dialog" aria-label="Buildability">
      <div className="build-head">
        <h3>Can I build this?</h3>
        <button className="icon-btn" title="Close and clear the markers" onClick={() => s.setViewOption({ buildOpen: false, buildCheck: live ? s.buildCheck : null })}>
          <Icon name="close" />
        </button>
      </div>
      <div className="build-actions">
        <button onClick={() => s.runBuildCheck()}>Check again</button>
        <label className="build-live" title="Rerun the check a moment after each change">
          <input type="checkbox" checked={live} onChange={(e) => s.setBuildLive(e.target.checked)} />
          Live check
        </label>
      </div>
      {issues.length === 0 ? (
        <div className="build-ok">
          <Icon name="check" /> Everything can be made with your tools.
        </div>
      ) : (
        <div className="build-list">
          {ORDER.map((lvl) => {
            const rows = issues.filter((i) => i.level === lvl);
            if (!rows.length) return null;
            return (
              <section key={lvl}>
                <div className={`build-level lvl-${lvl}`}>
                  {LEVEL_NAME[lvl]} <span>{rows.length}</span>
                </div>
                {rows.map((i, k) => (
                  <button key={k} className="build-item" onClick={() => pick(i)} disabled={!i.parts.length}>
                    <div className="build-text">{i.text}</div>
                    <div className="build-fix">{i.fix}</div>
                  </button>
                ))}
              </section>
            );
          })}
        </div>
      )}
      <div className="build-note">It only warns: nothing here stops you from drawing what you like.</div>
    </div>
  );
}
