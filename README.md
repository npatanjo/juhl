# Furnature

A desktop app for designing furniture you can build: lay out real lumber and
plywood in 3D, screw the parts together, and get a cut list, shopping list and
assembly steps that only use the tools you own.

This is **phase one** of the [plan](https://claude.ai/artifact/DiAkpu7BQ6KXEXp7zozsjh):
boards, screws and a cut list.

## What it does today

- **3D design.** Orbit, pan and zoom, plus Top, Front and Side views (keys 1–4).
- **Real lumber.** 1x, 5/4 and 2x boards, 4x4, 6x6, plywood and MDF, with actual
  sizes (a 2x4 is 1-1/2" x 3-1/2") and the lengths stores sell.
- **Wood species per part.** Pine, SPF, Douglas fir, southern yellow pine,
  poplar, red and white oak, maple, cherry, walnut, and plywood/MDF, shown with
  their color and grain. Only species actually sold in that stock are offered.
- **Move, resize, rotate.** Drag the arrows to move; parts snap to 1/16" (change
  it in the toolbar) and to other parts' faces. Drag the blue cones to change
  length and the green cones to change width (a rip). Turn, tip and stand parts
  up in 90° steps. Duplicate, mirror, delete. Undo and redo everything.
- **Type exact sizes.** Length fields take `23-5/8`, `23 5/8`, `2' 3-1/2"` or
  `23.625`, and show fractions back.
- **Screw joints.** Select two touching parts and click *Screw together* (or
  *Pocket screws*). Furnature picks a screw length and count, draws the screws,
  and warns if a screw would poke through or barely bite.
- **My tools.** Your circular saw, reciprocating saw, pull saw, drill, driver
  and drill bits are pre-filled with typical limits. Check off what you own,
  edit limits like cut depth, and add new tools.
- **Cut list and plan.** Parts grouped by stock, species and size, with how each
  cut is made and which tool makes it. A 4x4 crosscut becomes "cut, flip, cut";
  a 6x6 becomes "four sides with the circular saw, finish with the pull saw"; a
  pocket screw joint is flagged because there's no jig in your tool list.
  Shopping list with board counts by standard length, sheet estimates and screw
  boxes, a board-by-board cutting diagram, and assembly steps.
- **Print or PDF.** The plan prints cleanly; choose *Save as PDF* in the print
  dialog.
- **Save and open** `.furn` project files (JSON inside). Two examples, a pine
  bookshelf and a 2x4 bench, are in the toolbar's *Examples* menu.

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

### One command to get the latest and run it

On your Mac, the first time:

```sh
git clone -b claude/project-thread-b0kv4l https://github.com/npatanjo/juhl.git furnature
cd furnature
./scripts/run-latest.sh
```

After that, from the `furnature` folder, just run `./scripts/run-latest.sh`. It
pulls the newest code, installs packages only if they changed, and opens the
app. Once phase one is merged, switch to main with `./scripts/run-latest.sh main`.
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

All lengths are whole numbers of 1/64" (`src/core/units.ts`), so 23-5/8" stays
exactly 23-5/8". Parts are boxes cut from catalog stock and rotate in 90° steps,
so every bounding box is exact. The plan (`src/core/plan.ts`) is rebuilt from
the design every time and never edited by hand. Tool rules are data
(`src/core/tools.ts`), so a new tool means a new entry, not new code.

The tool library is stored in the app (shared by every project), not in
`.furn` files.

## Assumptions to check

These are guesses until confirmed; the tools marked **check** in *My tools* can be
corrected right in the app.

- Circular saw is 7-1/4" (2-7/16" max depth at 90°, 1/8" kerf).
- Pull saw is a ryoba (crosscut and rip teeth), about 4" of useful depth.
- "A bunch of drill bits" is a standard 29-piece twist set, 1/16" to 1/2" by 64ths.
- No clamps, straightedge guide, pocket hole jig, countersink bit or chisels
  yet. Turning any of them on in *My tools* changes the plan.
- Joints are "good" furniture accuracy, so the reciprocating saw is used only
  when nothing else can make a cut.
- Mac first, Windows possible from the same code.

## What's next (later phases)

Joints that cut into parts (dado, rabbet, half lap, mortise and tenon, dowels),
angled cuts and holes, sheet layouts, dimensioned drawings, prices, a realistic
render button, metal stock, and templates. See the plan for the full list.
