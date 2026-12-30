# Furniture

A desktop app for designing furniture you can build: lay out real lumber and
plywood in 3D, screw the parts together, and get a cut list, shopping list and
assembly steps that only use the tools you own.

This is **phase two** of the [plan](https://claude.ai/artifact/DiAkpu7BQ6KXEXp7zozsjh),
reworked as a mix of two apps: the woodworking workflow of **SketchList 3D**
(board-by-board design, assemblies, cabinet-style templates, joinery, reports)
and the feel of **Shapr3D** (a clean full-window view, floating panels, push
and pull with typed sizes, named sizes and formulas, a toolbar that offers the
next step). The look, icons and code are Furniture's own. Smaller ideas come
from SketchUp (box select, tape measure, hide and isolate, X-ray) and
OpenCutList (part letters, sheet layouts, CSV export).

**New here? Read the [user guide](docs/user-guide.md).** It walks through the
app from the first board to a printed plan, with every tool and shortcut.

## What it does today

### The workspace

- **The model fills the window.** Panels float over it: *Add / Parts / Sizes /
  Library* on the left, the selection's details on the right, view tools along
  the top, and the **smart bar** along the bottom. The smart bar changes with
  the selection: one part offers cuts, a sketch, turning, copies; two parts
  offer the joints that fit how they meet (housed, half-lap, miter, mortise and
  tenon, screws, pocket screws, dowels, glue); several offer group, align and
  space evenly; an assembly offers edit inside, ungroup and save to library.
- **Templates.** A cabinet (plywood box, back, shelves, overlay doors), a
  bookcase (shelves in dados), a table (legs and aprons joined with mortise and
  tenon under a glued-up top) and a drawer box (bottom in a groove), plus turned
  and thrown table lamps, a wood-frame lounge chair, a tube sling chair, a shell
  lounge chair and ottoman, and wall shelving on slotted standards. Pick the
  sizes, see a preview, add it.
- **Turned, thrown, bent and soft parts.** Turned wood, thrown clay, spun metal,
  lamp shades, bent tube, bent plywood shells, slings and cushions, each with a
  profile or curve you drag, and a material (wood, clay and glaze, metal,
  fabric, leather). Bought parts: swivel bases, lamp kits, wall standards and
  shelf brackets. The plan gives turning charts, throwing numbers and a
  throwing template (outside rib, inside rib, rim gauge) to print on paper or
  3D print (3MF/STL), shade patterns, tube bend schedules and cushion covers.
- **Log file.** Errors and crashes go to
  `~/Library/Logs/app.furnature.desktop/furniture.log`.
- **Named sizes and formulas.** Every template's sizes show up under *Sizes*.
  Change *Width* and the whole piece follows. Type a formula in any length
  field (`Height - 2*t`, `Width/2 - 1/8`); the field turns blue and follows it.
  Typing a plain number unlinks it. Arithmetic works anywhere (`24 - 3/4`).
- **Assemblies.** Select parts and press Ctrl/⌘+G. Clicking any part picks the
  whole assembly; double-click to edit inside it. The *Parts* tab shows the
  tree, every joint, and the overall size.
- **Library.** Save a selection (a drawer, a leg, a face frame) and drop it
  into any design.
- **Start with a wood and a shape.** The *Add* panel asks only what you're
  making it from (pine, oak, walnut, cherry…) and what shape (board, wide
  board, strip, rail, leg, post, thick top, panel). Sizes are dragged or typed
  on the model; which boards and sheets to buy is worked out in the plan, where
  each cut list line can be switched to other lumber.
- **Push and pull.** Drag the dot on a part's end or edge, or click it and type
  the size. Start typing a number mid-drag to switch to typing. Every other
  cut stays where it is in the room: a dado stays lined up with its shelf when
  End 1 is pulled, and a taper that runs to the end keeps running to it.
- **Drag a corner.** The small squares on the corners of the face you're
  looking at reshape the board. Slide one along its side to angle the end (a
  miter on a face, a bevel on an edge), drag it across to taper the side, or
  anywhere for both; past the end makes the part longer. The line you keep
  close to stays as it was and lights up, so a clean miter or taper is easy.
  Hold Shift to snap to common angles (5°, 10°, 15°, 22.5°, 30°, 45°, 60°, 75°;
  1°–45° for tapers). Click a corner, or start typing mid-drag, to type the
  end's angle. Esc cancels any drag.
- **Snapping to the real shape.** Moving and push/pull snap to where parts
  actually touch, cuts included: a board slid toward a miter, a bevel, a
  compound cut, a tapered leg or a part turned to an angle stops against the
  cut face, never inside it. Parallel faces line up flush. Hold Alt to drag
  without snapping.
- **Attach face to face (A).** Click a face on the selection, then the face it
  should sit against, angled cuts included; the part turns and moves so the
  faces meet.
- **Sketch.** Draw any outline on a face (click to add points, drag them,
  double-click to round one, type exact positions) and cut it through or to a
  depth. Presets for rectangles, circles, arches and corners.
- **Rows of copies, align and distribute.** Copies by gap, on center, or to
  fill a distance.
- **Section view.** Cut the model open left to right, top to bottom or front to
  back and slide the cut through it.
- The 3D view fills the window. The header is three small islands over it
  (file and name, Design / Plan / My tools, undo and help), view tools sit in
  a rail down the right edge with the inspector beside it, and the section
  cut gets its own bar at the top while it's on.
- Camera moves glide; parts glow under the pointer; screws only show through
  the wood for the part or joint you're looking at; every tool names itself
  (and its key) when you point at it.
- The view only draws when something changes, so an idle window costs no
  battery.

### Designing

- **3D design.** Shapr3D-style navigation (right-drag orbit, Shift+right or middle-drag pan, zoom to the pointer, trackpad gestures), Ctrl/⌘+1–8 standard views. Straight-on 2D views (view cube faces, keys 2–4, or 5 to look at the face under the pointer) drop the perspective and add a grid that follows the zoom, with shop-drawing sizes.
  *Render* switches to soft studio lighting with shadows; *Save picture* saves
  a PNG of the view.
- **Real lumber.** 1x, 5/4 and 2x boards, thick hardwood (6/4 and 8/4), 4x4,
  6x6, plywood and MDF, with actual sizes (a 2x4 is 1-1/2" x 3-1/2") and the
  lengths stores sell.
- **About 55 wood species.** Softwoods, domestic and imported hardwoods (oaks,
  ash, hickory, maples, cherry, walnut, mahogany, sapele, teak and more), and
  sheet goods like Baltic birch and hardwood plywoods. Each shows its color,
  grain figure, Janka hardness and where you can buy it. Colors are those of
  freshly planed wood, and the view is lit and tone-mapped so a face toward the
  light shows that color; no two boards are quite the same shade.
- **Finishes.** Clear oil, polyurethane, five stains and four paints per part,
  shown in 3D and added to the plan with quantities and steps.
- **Cuts and shaping.** Click a selected part again on a face to put a cut
  there: miters and bevels on ends, tapers, notches, dados, grooves, rabbets,
  mortises, holes, rows of shelf-pin holes, chamfers, round-overs and coves,
  arches and sketched shapes. Each cut has its own
  card with sizes, and the removed wood highlights in orange.
- **Move and rotate freely.** Drag arrows to move (or the squares between
  them to slide in a plane; type a number mid-drag for an exact distance),
  dots to resize, and rings (Q, or hold E while moving) to rotate to any angle in 15° steps, or type
  Turn, Tilt and Lean angles. Rotated groups stay exactly
  aligned. Turn, tip and stand up in 90° steps (R, Shift+R, T), mirror, drop to
  the floor, nudge with the arrow keys.
- **Selecting and seeing.** Drag on empty space to box-select, hide (H) and isolate (I)
  parts, X-ray (X), tape measure (M), cut list letters on parts (L), copy and
  paste. Press ? for every shortcut.
- **Joints.** Select two parts and join them with screws, pocket screws, dowels,
  glue, a housing (the bigger part gets a dado, rabbet, notch or mortise cut to
  fit), a half-lap (each part cut halfway), a miter (both ends cut from the
  outside corner to the inside corner) or a mortise and tenon (the tenon is
  added to the part's cut length). You choose whether a joint cuts the parts.
- **Autosave.** Work is kept in the background; if the app closes, it offers
  to restore it.

### The plan

- **Cut list** with a letter per part (A, B, C…), every cut and how each is made
  with your tools, including workarounds ("no chisel: file the bottom flat").
  Export it as CSV.
- **Shop drawings** for every part with cuts: top, front and end views with
  hidden lines, sizes, marks from End 1, and numbered notes.
- **Shopping list:** boards by standard length, plywood sheets, screws, dowels,
  glue, finish and sandpaper.
- **Cutting diagrams** for boards and for plywood sheets (rip strips, then
  crosscut, so a circular saw can make every cut).
- **Assembly** from the bottom up, with identical joints grouped; **finishing**
  steps; the tools you'll use; and **tools that would help** (for example, a
  doweling jig would make 8 steps easier).
- **Print or PDF.** Choose *Save as PDF* in the print dialog.
- **3D print anything.** Any design or part, as one model or separate pieces, scaled to fit your printer or full size in sections with pegs (3MF/STL).
- **Save and open** `.furn` project files (JSON inside). Examples are in the
  file menu (☰) under *Examples*: a pine bookshelf, a 2x4 bench and an oak
  side table with tapered legs and arched aprons.

## Running it

You need [Node.js](https://nodejs.org) 20+ and, for the desktop app,
[Rust](https://www.rust-lang.org/tools/install) plus the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS
(on a Mac: Xcode Command Line Tools).

```sh
npm install
npm run tauri dev      # desktop app with live reload
npm run tauri build    # installable app in src-tauri/target/release/bundle
```

### Share it with someone on a Mac

Send them a zip of a folder named `Furniture` holding `scripts/get-furniture.sh`
and `scripts/get-furniture-readme.txt` (as `READ ME FIRST.txt`), which has
step-by-step instructions for someone who isn't technical. They unzip it in
Downloads, open Terminal and run:

```sh
bash ~/Downloads/Furniture/get-furniture.sh
```

It downloads the newest code from GitHub, builds the app on their Mac, puts it
in Applications and opens it. Running it again updates to whatever is newest by
then, so the file never needs resending. It needs no password or GitHub account,
and offers to install Apple's Command Line Tools if they're missing. Everything
else it needs goes in `~/.furniture-build`; delete that folder to remove it.

### One command to get the latest and run it

On your Mac, the first time:

```sh
git clone https://github.com/npatanjo/juhl.git furniture
cd furniture
./scripts/run-latest.sh claude/project-thread-mw6xwy
```

After that, from the `furniture` folder, just run `./scripts/run-latest.sh`. It
pulls the newest code, installs packages only if they changed, and opens the
app. Pass a branch name to switch to it (phase two is
`claude/project-thread-mw6xwy`; once it's merged, use `main`).
Add `--web` to run it in your browser instead of building the desktop app.

No Rust? `npm run dev` runs the same app in a browser at
http://localhost:1420 (files download and upload instead of using native
dialogs).

You can also build the Mac or Windows app on GitHub: **Actions → Desktop build →
Run workflow**, then download the `.dmg` from the finished run. The app isn't
code-signed, so the first time, right-click it in Applications and choose
**Open**.

```sh
npm test               # unit tests (units, geometry, plans, editing)
npm run typecheck
```

## How it's built

| Layer | Choice |
| --- | --- |
| Desktop shell | Tauri 2 (`src-tauri/`) |
| UI | React + TypeScript (`src/ui/`) |
| 3D view | Three.js via React Three Fiber (`src/scene/`) |
| State, undo/redo | Zustand (`src/store.ts`) |
| Design logic | Plain TypeScript, no UI (`src/core/`) |
| Solids and cuts | Manifold (CSG, WebAssembly) via `manifold-3d` (`src/core/shape.ts`) |

All lengths are whole numbers of 1/64" (`src/core/units.ts`), so 23-5/8" stays
exactly 23-5/8". A part is a box cut from catalog stock plus a list of cuts in
its own coordinates (`src/core/features.ts`). Its orientation is an exact 90°
turn plus an optional free rotation about the world origin
(`src/core/frame.ts`), so parts rotated together stay exactly aligned. The 3D
view, volumes and shop drawings (`src/core/drawing.ts`) all come from the same
solid. Joint cuts are worked out from the joints each time rather than stored. The plan (`src/core/plan.ts`) is rebuilt from
the design every time and never edited by hand. Tool rules are data
(`src/core/tools.ts`), so a new tool means a new entry, not new code.

Named sizes live in `src/core/params.ts`: a small formula evaluator, plus
`applyParams`, which re-sizes and re-places every part that follows a formula
whenever the design changes. Templates (`src/core/templates.ts`) are plain
functions that build parts with formulas and work out their joints.

The tool library and the parts library are stored in the app (shared by every
project), not in `.furn` files.

## Assumptions to check

These are guesses until confirmed; the tools marked **check** in *My tools* can be
corrected right in the app.

- Circular saw is 7-1/4" (2-7/16" max depth at 90°, 1/8" kerf).
- Pull saw is a ryoba (crosscut and rip teeth), about 4" of useful depth.
- "A bunch of drill bits" is a standard 29-piece twist set, 1/16" to 1/2" by 64ths.
- Common shop tools start out owned, including a lathe, pottery wheel, kiln,
  tube bender, vacuum press, sewing machine and a Bambu Lab A1 mini 3D printer.
  Unchecking one in *My tools* switches the plan to buying that part or
  sending it out.
- Joints are "good" furniture accuracy, so the reciprocating saw is used only
  when nothing else can make a cut.
- Mac first, Windows possible from the same code.

## What's next (later phases)

Prices and cost, STL and DXF export, metal stock, box joints, drawer slides,
more templates, and a photo-real render. See the plan for
the full list.
