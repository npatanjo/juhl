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

/** The floating bar across the top of the viewport: handles, view tools, cameras and snapping. */
export function ViewBar() {
  const gizmo = useStore((s) => s.gizmo);
  const xray = useStore((s) => s.xray);
  const showLabels = useStore((s) => s.showLabels);
  const measuring = useStore((s) => s.measuring);
  const section = useStore((s) => s.section);
  const view = useStore((s) => s.view);
  const snap = useStore((s) => s.project.settings.snap);
  const set = useStore((s) => s.setViewOption);
  const setView = useStore((s) => s.setView);

  const toggle = (on: boolean, icon: IconName, title: string, onClick: () => void) => (
    <button className={`icon-btn${on ? " active" : ""}`} title={title} aria-pressed={on} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );

  return (
    <div className="float viewbar" role="toolbar" aria-label="View">
      {toggle(gizmo === "move", "move", "Move handles (W)", () => set({ gizmo: "move" }))}
      {toggle(gizmo === "rotate", "rotate", "Rotate handles (Q)", () => set({ gizmo: "rotate" }))}
      <div className="vsep" />
      {toggle(measuring, "measure", "Tape measure (M)", () => set({ measuring: !measuring }))}
      <SectionButton />
      {toggle(xray, "xray", "See through (X)", () => set({ xray: !xray }))}
      {toggle(showLabels, "tag", "Part letters (L)", () => set({ showLabels: !showLabels }))}
      <div className="vsep" />
      {VIEWS.map((v) => toggle(view === v.id, v.icon, `${v.label} (${v.key})`, () => setView(v.id)))}
      <button className="icon-btn" title="Fit to screen (F)" onClick={() => setView(view)}>
        <Icon name="frame" />
      </button>
      <div className="vsep" />
      <select
        aria-label="Snap to"
        title="Moves and sizes snap to this step"
        value={snap}
        onChange={(e) => {
          const v = Number(e.target.value);
          useStore.getState().commit((p) => ({ ...p, settings: { ...p.settings, snap: v } }));
        }}
      >
        {SNAP_STEPS.map((s) => (
          <option key={s.ticks} value={s.ticks}>
            Snap {s.label}
          </option>
        ))}
      </select>
      {section && <SectionSlider />}
    </div>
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

function SectionSlider() {
  const section = useStore((s) => s.section)!;
  const parts = useStore((s) => s.project.parts);
  const set = useStore((s) => s.setViewOption);
  const box = unionBoxes(parts.filter((p) => !p.hidden).map(partWorldBox));
  const lo = box ? box.min[section.axis] : 0;
  const hi = box ? box.max[section.axis] : inches(36);
  return (
    <div className="section-ctl">
      <div className="vsep" />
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
