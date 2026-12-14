const KEYS: [string, string][] = [
  ["Click", "Select a part. Click it again on a face to start cuts there."],
  ["Shift+click", "Add or remove a part from the selection"],
  ["Shift+drag", "Box select (left to right: inside only; right to left: touching)"],
  ["G", "Move and resize handles"],
  ["Q", "Rotate rings (any angle, snaps to the angle step)"],
  ["R / Shift+R / T", "Turn 90°, tip 90°, stand up"],
  ["Arrow keys", "Nudge by the snap step (Shift: 1\"). Alt+↑/↓ or Page Up/Down: up and down"],
  ["Ctrl/⌘+D", "Duplicate"],
  ["Ctrl/⌘+C / V", "Copy and paste"],
  ["Delete", "Delete the selection"],
  ["H / Alt+H", "Hide the selection / show everything"],
  ["I", "Isolate the selection (show only it)"],
  ["X", "X-ray (see through parts)"],
  ["M", "Tape measure"],
  ["L", "Cut list letters on parts"],
  ["1 2 3 4", "3D, top, front and side views"],
  ["F", "Frame the design"],
  ["Esc", "Clear selection, or leave measure or render mode"],
  ["Ctrl/⌘+Z / Shift+Z", "Undo / redo"],
  ["Ctrl/⌘+S / O / P", "Save / open / print the plan"],
];

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts</h2>
        <table className="keys">
          <tbody>
            {KEYS.map(([k, v]) => (
              <tr key={k}>
                <td>
                  <kbd>{k}</kbd>
                </td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="btn-row">
          <button className="primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
