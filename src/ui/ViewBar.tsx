import { partWorldBox } from "../core/model";
import { unionBoxes, type Axis } from "../core/geometry";
import { formatLength, inches, SNAP_STEPS } from "../core/units";
import { useStore, type ViewName } from "../store";
import { Icon, type IconName } from "./icons";
import { MenuButton } from "./Popover";

const VIEWS: { id: ViewName; icon: IconName; label: string; key: string }[] = [
  { id: "3d", icon: "cube", label: "3D view", key: "1" },
  { id: "top", icon: "top", label: "Top view", key: "2" },
  { id: "front", icon: "front", label: "Front view", key: "3" },
  { id: "side", icon: "side", label: "Side view", key: "4" },
];

const AXIS_NAME = ["Left to right", "Bottom to top", "Back to front"];

/**
 * The tool rail down the right edge of the viewport: handles, view tools,
 * cameras and snapping. Tips open to the left, menus too.
 */
export function ViewBar() {
  const gizmo = useStore((s) => s.gizmo);
  const xray = useStore((s) => s.xray);
  const showLabels = useStore((s) => s.showLabels);
  const measuring = useStore((s) => s.measuring);
  const view = useStore((s) => s.view);
  const set = useStore((s) => s.setViewOption);
  const setView = useStore((s) => s.setView);

  const toggle = (on: boolean, icon: IconName, title: string, onClick: () => void) => (
    <button key={title} className={`icon-btn${on ? " active" : ""}`} title={title} aria-pressed={on} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );

  return (
    <div className="float rail" role="toolbar" aria-label="View" aria-orientation="vertical" data-tip-side="left">
      {toggle(gizmo === "move", "move", "Move handles (W)", () => set({ gizmo: "move" }))}
      {toggle(gizmo === "rotate", "rotate", "Rotate handles (Q, or hold E)", () => set({ gizmo: "rotate" }))}
      <div className="rsep" />
      {toggle(measuring, "measure", "Tape measure (M)", () => set({ measuring: !measuring }))}
      <SectionButton />
      {toggle(xray, "xray", "See through (X)", () => set({ xray: !xray }))}
      {toggle(showLabels, "tag", "Part letters (L)", () => set({ showLabels: !showLabels }))}
      <div className="rsep" />
      {VIEWS.map((v) => toggle(view === v.id, v.icon, `${v.label} (${v.key})`, () => setView(v.id)))}
      <button className="icon-btn" title="Fit to screen (F)" onClick={() => setView(view)}>
        <Icon name="frame" />
      </button>
      <div className="rsep" />
      <SnapButton />
    </div>
  );
}

/** The grid step, shown as its fraction; click to pick another. */
function SnapButton() {
  const snap = useStore((s) => s.project.settings.snap);
  const label = SNAP_STEPS.find((s) => s.ticks === snap)?.label ?? formatLength(snap);
  return (
    <MenuButton className="icon-btn snap-btn" title="Snap: moves and sizes snap to this step" button={() => <span className="snap-val">{label.replace('"', "")}</span>}>
      {(close) => (
        <>
          <div className="menu-label">Snap moves and sizes to</div>
          {SNAP_STEPS.map((s) => (
            <button
              key={s.ticks}
              className={s.ticks === snap ? "active" : ""}
              onClick={() => {
                useStore.getState().commit((p) => ({ ...p, settings: { ...p.settings, snap: s.ticks } }));
                close();
              }}
            >
              {s.label}
              {s.ticks === snap && <span className="menu-check"><Icon name="check" size={16} /></span>}
            </button>
          ))}
        </>
      )}
    </MenuButton>
  );
}

function SectionButton() {
  const section = useStore((s) => s.section);
  const set = useStore((s) => s.setViewOption);
  return (
    <MenuButton
      title="Section view: cut the model open"
      className={`icon-btn${section ? " active" : ""}`}
      button={() => <Icon name="section" />}
    >
      {(close) => (
        <>
          <div className="menu-label">Cut the view open</div>
          {([0, 1, 2] as Axis[]).map((axis) => (
            <button
              key={axis}
              className={section?.axis === axis ? "active" : ""}
              onClick={() => {
                const st = useStore.getState();
                const box = unionBoxes(st.project.parts.filter((p) => !p.hidden).map(partWorldBox));
                const at = box ? Math.round((box.min[axis] + box.max[axis]) / 2) : inches(12);
                set({ section: { axis, at, flip: false } });
                close();
              }}
            >
              {AXIS_NAME[axis]}
            </button>
          ))}
          {section && (
            <>
              <hr />
              <button
                onClick={() => {
                  set({ section: null });
                  close();
                }}
              >
                Close the section
              </button>
            </>
          )}
        </>
      )}
    </MenuButton>
  );
}

/** While the view is cut open: where the cut is, which side shows, and closing it. Floats at the top. */
export function SectionBar() {
  const section = useStore((s) => s.section);
  if (!section) return null;
  return (
    <div className="float section-bar" role="toolbar" aria-label="Section view">
      <span className="section-name">
        <Icon name="section" size={16} /> Section
      </span>
      <SectionSlider />
    </div>
  );
}

function SectionSlider() {
  const section = useStore((s) => s.section)!;
  const parts = useStore((s) => s.project.parts);
  const set = useStore((s) => s.setViewOption);
  const box = unionBoxes(parts.filter((p) => !p.hidden).map(partWorldBox));
  const lo = box ? box.min[section.axis] : 0;
  const hi = box ? box.max[section.axis] : inches(36);
  return (
    <div className="section-ctl">
      <input
        type="range"
        aria-label="Section position"
        min={lo}
        max={hi}
        step={1}
        value={Math.min(hi, Math.max(lo, section.at))}
        onChange={(e) => set({ section: { ...section, at: Number(e.target.value) } })}
      />
      <span className="small muted section-at">{formatLength(Math.round(section.at - lo))}</span>
      <button
        className="icon-btn small"
        title="Show the other side"
        onClick={() => set({ section: { ...section, flip: !section.flip } })}
      >
        <Icon name="mirror" size={16} />
      </button>
      <button className="icon-btn small" title="Close the section" onClick={() => set({ section: null })}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
