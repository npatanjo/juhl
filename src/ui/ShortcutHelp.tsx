const KEYS: [string, string][] = [
  ["Click", "Select a part. Click it again on a face to start cuts there."],
  ["Shift+click", "Add or remove a part from the selection"],
  ["Drag on empty space", "Box select (left to right: inside only; right to left: touching). Shift adds"],
  ["Right-drag / two-finger drag", "Orbit (Windows trackpad: Ctrl+Shift+drag)"],
  ["Middle-drag, Shift+right-drag / Shift+two-finger drag", "Pan (Windows trackpad: Ctrl+Alt+drag)"],
  ["Scroll / pinch", "Zoom toward the pointer"],
  ["Space", "Zoom to the part under the pointer"],
  ["Ctrl/⌘+1 … 8", "Home (3D); front, back, top, bottom, right, left (2D); nearest side"],
  ["Ctrl/⌘+arrow keys", "Turn the view 15° (Shift: 45°). In 2D: a quarter turn to the next side"],
  ["Ctrl/⌘+Shift+← / → in 2D", "Roll the view a quarter turn"],
  ["Right-drag in 2D", "Turn the view, back into 3D"],
  ["Double-click", "Open an assembly to edit the parts inside it"],
  ["Enter", "Edit the selected part on its own (the part editor). Enter or Esc again when done"],
  ["Part editor: V P L R C S", "Select, Point, Line, Rectangle, Circle, Curve (sketch right on a face)"],
  ["Part editor: Shift+click a corner", "Pick more corners, edges and points to move together"],
  ["Part editor: Tab while dragging a corner", "Move it the next way: length, thickness, width"],
  ["Part editor: Delete with points picked", "Put the corners back, remove added points"],
  ["Part editor: H T A N D G B U", "Hole, Taper, Angled end, Notch, Dado, Groove, Rabbet, Curved cut (click where it goes)"],
  ["Part editor: F K M", "Fillet, Chamfer, Measure"],
  ["Enter / Backspace while sketching", "Close the shape / take back the last point. Then drag to set the depth"],
  ["Drag a part", "Move it (snaps to other parts; type a number for an exact distance). Ctrl/⌘ as you start: drag a copy. On a selected part, click a face first, then drag it to push or pull that face"],
  ["Drag a picked top or bottom face", "Change thickness, snapping to real lumber"],
  ["Right-click a part", "Menu: edit part, make round, round edges, cut to fit, duplicate, mirror, hide…"],
  ["Drag an edge (Round mode)", "Round it over, snapping to your router bit sizes. Alt: any size"],
  ["Click a size dot", "Type the size (or start typing a number while dragging one)"],
  ["W or G", "Move arrows and push/pull dots. Type a number mid-drag for an exact distance"],
  ["Drag a corner square", "Angle the end (along the side) or taper the side (across). Click one to type the angle"],
  ["Shift while dragging a corner", "Snap to common angles: 15°, 22.5°, 30°, 45°…"],
  ["Alt while dragging", "Move, resize or turn without snapping"],
  ["Q", "Rotate rings (any angle, snaps to the angle step)"],
  ["Hold E", "Rotate rings while held; let go for the move arrows again"],
  ["A", "Attach face to face: click a face on the selection, then the face it sits against"],
  ["R / Shift+R / T", "Turn 90°, tip 90°, stand up"],
  ["Arrow keys", "Nudge by the snap step (Shift: 1\"). Alt+↑/↓ or Page Up/Down: up and down"],
  ["Ctrl/⌘+D", "Duplicate"],
  ["Ctrl/⌘+G / Shift+G", "Make an assembly / ungroup"],
  ["Ctrl/⌘+C / V", "Copy and paste"],
  ["Delete", "Delete the selection (in the shape editor: the picked dot)"],
  ["Double-click a dot", "In the shape editor or on a turning, shell or tube in 3D: sharp corner on or off"],
  ["Alt while dragging a dot", "In the shape editor: Smooth drag (neighbors follow) on or off for that drag"],
  ["H / Alt+H", "Hide the selection / show everything"],
  ["I", "Isolate the selection (show only it)"],
  ["X", "X-ray (see through parts)"],
  ["M", "Tape measure"],
  ["L", "Cut list letters on parts"],
  ["1 2 3 4", "3D view; top, front and side in 2D"],
  ["5", "Look straight at the face under the pointer, in 2D (off a part: the nearest side)"],
  ["F", "Frame the design"],
  ["Esc", "Cancel a drag, close a dialog or tool, leave an assembly or the part editor, or clear the selection"],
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
