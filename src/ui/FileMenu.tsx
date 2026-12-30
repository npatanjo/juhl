import { EXAMPLES } from "../examples";
import { useStore } from "../store";
import { confirmDiscard } from "./App";
import { Icon } from "./icons";
import { MenuButton } from "./Popover";

/** Furniture's mark: three planks, stacked and offset. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="14.5" width="18" height="5" rx="1.6" fill="#c8641d" />
      <rect x="5" y="9" width="16" height="5" rx="1.6" fill="#e0772e" />
      <rect x="3" y="3.5" width="14" height="5" rx="1.6" fill="#f2a160" />
    </svg>
  );
}

const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

export function FileMenu(props: { onNew: () => void; onOpen: () => void; onSave: () => void; onSaveAs: () => void; onImage: () => void }) {
  const hasParts = useStore((s) => s.project.parts.length > 0);
  return (
    <MenuButton className="icon-btn" title="File" button={() => <Icon name="menu" />}>
      {(close) => {
        const run = (fn: () => void) => () => {
          close();
          fn();
        };
        return (
          <>
            <button onClick={run(props.onNew)}>
              <Icon name="file" size={16} /> New design
            </button>
            <button onClick={run(props.onOpen)}>
              <Icon name="file" size={16} /> Open…<span className="kbd-hint">{mod}O</span>
            </button>
            <button onClick={run(props.onSave)}>
              <Icon name="check" size={16} /> Save<span className="kbd-hint">{mod}S</span>
            </button>
            <button onClick={run(props.onSaveAs)}>
              <Icon name="duplicate" size={16} /> Save as…<span className="kbd-hint">⇧{mod}S</span>
            </button>
            <hr />
            <button onClick={run(() => useStore.getState().setViewOption({ dialog: { kind: "wizard" } }))}>
              <Icon name="wizard" size={16} /> New from a template…
            </button>
            <button onClick={run(props.onImage)}>
              <Icon name="render" size={16} /> Save a picture of the view
            </button>
            <button disabled={!hasParts} onClick={run(() => useStore.getState().setViewOption({ dialog: { kind: "print3d" } }))}>
              <Icon name="print3d" size={16} /> 3D print…
            </button>
            <hr />
            <div className="menu-label">Examples</div>
            {EXAMPLES.map((x) => (
              <button
                key={x.name}
                onClick={run(() => {
                  if (confirmDiscard()) useStore.getState().loadProject(x.make(), null);
                })}
              >
                <Icon name="cube" size={16} /> {x.name}
              </button>
            ))}
          </>
        );
      }}
    </MenuButton>
  );
}
