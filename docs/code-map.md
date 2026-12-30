# Code map

Read this first. It says where things live so you can open only the files a
task needs. Keep it current: any change that adds, removes, renames or moves a
file, or changes a key type or flow below, updates this map in the same commit.

## Layout

| Path | What's there |
| --- | --- |
| `src/core/` | All design logic. No UI or three.js imports. Tested in `tests/`. |
| `src/core/forms/` | Made-part shapes (turned, tube, bent, cushion, hardware): one module per kind. |
| `src/core/made/` | Plans for made parts: one module per kind. |
| `src/scene/` | The 3D view (react-three-fiber): part meshes, handles, drags. |
| `src/ui/` | Panels, bars, dialogs, plan and tools screens (React). |
| `src/io/` | Files (.furn open/save, export), the log file, and `migrateStorage.ts` (moves old `furnature.*` saved settings to `furniture.*` at startup). |
| `src/store.ts` | The zustand store: project, undo/redo, selection, view state, every edit action. |
| `src-tauri/` | Desktop shell (Tauri 2, Rust). Rarely touched. |
| `tests/` | Vitest suites, one per area. `golden.test.ts` snapshots every template's plan. |
| `scripts/` | `run-latest.sh` pulls and runs the app from a clone (development). `get-furniture.sh` is one file to send to someone: finds the newest branch, builds the app and installs it on their Mac. `get-furniture-readme.txt` is the plain-language guide sent with it; keep the two in step. |
| `docs/user-guide.md` | The user guide. Update it with every visible change (see CLAUDE.md). |

## Key types and rules

- **Units:** every length is an integer count of 1/64" ticks (`core/units.ts`:
  `inches()`, `toInches()`, `formatLength()`, `parseLength()`). The 3D view works
  in inches.
- **Project** (`core/model.ts`): `parts`, `joints`, `assemblies`, `params`.
- **Part** = `BoardPart` | `MadePart` (`isMade(p)`; made parts have `form`).
  `pos` (world ticks, min corner), `rot` (90° Mat3), optional `frame`
  (quaternion about the world origin, `core/frame.ts`), `features`, `exprs`.
  Part-local axes: x = length, y = thickness, z = width.
  `localToWorld` / `worldToLocal` / `partMatrix` / `partWorldBox` convert.
- **Feature** (`core/features.ts`): cuts in part-local ticks (end-cut, taper,
  notch, dado, groove, rabbet, mortise, hole, edge-profile, arc, profile
  sketch, part-cut, facets). `cuttersFor()` turns them into cutter shapes;
  `describeFeature`, `featureIssues`, `defaultFeature`, `setEdgeRound`.
  A new feature type is a compile error until `shape.ts`, `steps.ts`,
  `drawing.ts`, `mirror.ts`, `reshape.ts` and `joints.ts` handle it.
- **Facets** (moved corners, `core/facets.ts`): a board shaped by the convex
  hull of its box corners plus added points, so every face is flat (one cut
  per sloped face, `plane` cutters). Points are stored per axis from the
  nearer side (`FacetPoint.far`) so they follow resizes; `shapePoints` reads
  them, `withShapePoints` writes them, `shapeWithPoints` (`core/partEdit.ts`)
  grows the part when a point goes past an end or edge. `movePoints` /
  `moveFace` do the snapped drags.
- **Joint** (`core/model.ts`, logic in `core/joints.ts`): joint cuts are derived
  from joints (`partFeatures(part, joints, byId)`), never stored on parts.
  Contact: plain boards at the same angle use box math (`findContact`); parts
  at different angles, made parts and parts with fit cuts or facets use their
  real solids (`core/contact.ts` `solidContact`, cached, measured on a face
  of A's box with the joint line midway along an angled or coped shoulder).
  `fastenGeometry` tries both ways round. A tenon at an angle gets a mortise
  as a `part-cut` notch with `tenon` set (an oriented box); `cutSpec` keeps
  shaping cuts on the body (`span`) and spares the tenon's root (`spare`),
  and lists each tenon as a `TenonCut` so the plan writes one tenon step
  (`steps.ts` `tenonOps`) instead of its cheek and shoulder cuts.
  `tenonGeometry` measures only the end-face contact (`solidContact(a, b,
  only)`); `defaultTenon` narrows and shortens a tenon until it sits inside
  the other part. Through/bite into a bent or tube part follow its material
  (`solidRun`), and bought hardware only bites 1/4".
  Joint types include `hinge` (screw kind `hinge`: cup or butt hinges in
  `core/hardware.ts`) and `weld` (metal to metal, no screw); their steps are
  in `steps.ts` `jointOps`.
  Made wooden parts list their cuts in the plan (`buildPlan`, `WOOD_MADE`).
- **Form** (`core/forms/types.ts`): `FORMS` table of `FormDef`s; shapes are
  stored at the part's size, starting at 0. `fitMadePart` (`core/madeEdit.ts`,
  called from the store's `reconcile`) keeps shape and size in step; during a
  drag `reconcile` fits against the drag's start (`dragBase`), and live dot
  drags build from the start part (`dragShapeDot`). A turned form with
  `flat` (permille) is oval: `ovalRatio`, planned as `shaped-wood`
  (`core/made/shaped.ts`).
- **Tool** (`core/tools.ts`): the tool library, saved in localStorage;
  `DEFAULTS_VERSION` + `upgradeDefaults` turn new defaults on once;
  `routerBitSizes`, `hasRouterBit`.
- **Plan** (`core/plan.ts` `buildPlan`): cut list, made groups (route
  make/buy/send), shopping, layouts, assembly, finishing, warnings. Each step
  is an `OpPlan` with status ok / workaround / rough / missing, chosen in
  `core/steps.ts`. Cut-list groups match parts that are the same turned end
  for end or flipped (`turnedKey`, `shapeKey` ignores which part a fit cut
  came from); the assembly screen groups identical joints (`PlanView`).

## Flows

- **Edits:** UI calls a store action → `commit(fn)` (one undo step) or
  `beginDrag` / `dragUpdate(fn)` / `endDrag` (one undo step for a whole drag;
  `cancelDrag` on Esc) → `reconcile` re-evaluates formulas (`core/params.ts`)
  and refits made parts. A field edited directly drops its formula; during a
  drag that's judged against the project when the drag began (`dragBase`),
  since drags rebuild parts from their starting copies.
- **Shapes:** `core/shape.ts` builds each part's solid with manifold-3d
  (`initShapes()` first; tests call it in `beforeAll`). Curved parts get fine
  display meshes in a worker (`scene/fineMesh.ts`, `scene/meshWorker.ts`).
- **Snapping:** `core/snapping.ts` (`SnapSession` with a time budget, grid
  index per shape, `worldSolid`, `overlapVolume`, `mateTransform`). Keep
  `tests/snapIndex.test.ts` passing.
- **3D view:** `scene/Scene.tsx` (canvas, lights, floor, which handles show,
  pointer filter that puts drawn-on-top handles first; `viewRef`,
  `partAtScreen` and `faceAtScreen` for code outside the canvas; cameras in
  `ViewRig.tsx`; in 2D the floor gives way to `FlatGrid.tsx`) → `PartMesh.tsx` (one
  mesh per part; flat colors while modeling, textures in Render) and handles.
- **Theme:** `ui/theme.ts` (pref, `VIEW_COLORS` for viewport/grid/edges);
  `useThemeSync` in `App.tsx` sets `html[data-theme]`; dark overrides are the
  `[data-theme="dark"]` block in `styles.css`.

- **3D print:** `ui/PrintDialog.tsx` → `io/printJob.ts` (newest request wins)
  → `io/printWorker.ts` → `buildPrintJob` in `core/print3d.ts` (real solids
  with tenons from `cutSpec`, fuse or joint clearance, `layDown`, `cutUp` with
  peg holes) → `toStl` / `to3mf` in `core/printFile.ts` (mm, z up).

## Where to look for common tasks

| Task | Files |
| --- | --- |
| New cut type | `core/features.ts`, `core/shape.ts`, `core/steps.ts`, `core/drawing.ts`, `core/mirror.ts`, `core/reshape.ts`, `ui/FeatureEditor.tsx`, `ui/SmartBar.tsx` (Add a cut menu) |
| New made-part kind | `core/forms/<kind>.ts` + `FORMS`, `core/made/<kind>.ts` + `MADE`, `ui/MadeEditor.tsx` `FIELDS`, `ui/MadePlan.tsx` `DETAILS` |
| Move / resize / rotate handles | `scene/Handles.tsx` (arrows, rings, resize dots, corner squares, `OnScreen`, `useGizmoAnchor`) |
| Drag a part (selects on press, move, copy, typed distance) or a picked face (in the part editor: any face) | `scene/DirectDrag.tsx` |
| Orbit, pan, zoom, trackpad gestures, view keys | `scene/Navigation.tsx` (buttons, wheel, `orbitView`, right-drag out of 2D), `ui/App.tsx` (Space, 1–5, Ctrl/⌘+1–8, Ctrl/⌘+arrows), `scene/ViewRig.tsx` (answers `setView` / `setFlat` / `aimView` / `fitView`) |
| 2D views (straight on, grid, sizes, look at a face) | `core/flatView.ts` (`FlatView`, standard views, `turnFlat`, `rollFlat`, `faceFlat` / `partFaceFlat`, `gridStep`; tests in `tests/flatView.test.ts`), `scene/ViewRig.tsx` (`Cameras`: perspective and flat cameras, the glide that narrows into 2D, `fitFlat`; `dragStep` / `stepNote`: every drag's snap step, the visible grid step in 2D), `scene/FlatGrid.tsx` (`FlatGrid` shader grid, `FlatSizes` dimensions), `ui/ViewBar.tsx` (`FlatBar`), store `view` / `flat` / `lookAtFace` / `flatSizes` |
| Box select | `ui/Marquee.tsx` (left-drag on empty space; `viewRef.pressHits()` tells a press on a part from one on empty space) |
| Round edges / chamfer in 3D | `scene/EdgeHandles.tsx` (store `edgeShape`), `core/features.ts` `setEdgeProfile`, `core/edgeChain.ts` (edges that carry on across a joint) |
| Part editor (one part full screen, modeling tools) | `ui/PartEditor.tsx` (palette `EDIT_TOOLS`, bottom bar, Copy cuts to…), `scene/FaceTools.tsx` (sketch on a face in 3D, depth push, click-to-place cuts), `core/partEdit.ts` (`sketchCut`, `snapOnFace`, `placeCut`, `matchingParts`, `copyCuts`, `mirrorAxesFor`, `shapeWithPoints`), store `editing` / `editPart` / `leaveEditor` / `setEditTool`, editor keys in `editorKey` (`ui/App.tsx`), face hover in `EditorHover` (`scene/Scene.tsx`) |
| Corners, edges and points in the part editor (pick, drag, Point tool, arrows) | `scene/PointTools.tsx` (hover/pick on screen, drags, hints), `core/facets.ts` (hull, snapping, `moveFace`, `rayEnters`, `snapOnEdge`, `snapOnShapeFace`), store `editPoints` / `pickPoints` / `setShapePoints`; plan steps in `core/steps.ts` `facetOps` |
| Oval (flattened) turnings | `core/forms/turned.ts` (`flat`, `ovalRatio`, `flatFor`), `core/made/shaped.ts` (plan), Section/Thickness in `ui/MadeEditor.tsx`, Add tile in `ui/LeftPanel.tsx` (`madePart("oval")`) |
| Camera framing (fit, Space, view keys) | `scene/ViewRig.tsx`: `fitView` (3D) fits the box corners into the space `viewInsets` leaves between the panels; `fitFlat` (2D) also clears the bars (`barInsets`) and leaves room for sizes |
| Attach face to face | `pickAttachFace` / `withFace` in `scene/Scene.tsx`, `core/snapping.ts` (`faceAt`, `alignedMate`), `mateParts` in `store.ts` |
| View cube (bottom right) | `ViewCube` in `scene/Scene.tsx`, colors in `ui/theme.ts` |
| Shape dots in 3D (turned, bent, tube) | `scene/ShapeDots.tsx`; 2D editor in `ui/MadeEditor.tsx` |
| Cut to fit (trim / notch) | `core/fitCut.ts`, part-cut in `core/features.ts` (a notch around a made part carries its `form`: cutter kind `form`), ops in `core/steps.ts` `fitCutOps` |
| Joints between parts at an angle, or with turned/oval parts | `core/contact.ts` (`solidContact`, `frameMatrix`), `core/joints.ts` (`bySolid`, `fastenGeometry`, `tenonGeometry`, `mortiseFeature`, `cutSpec`), tests in `tests/angledJoints.test.ts` |
| Right-click menu | `ui/ContextMenu.tsx` (opened from `scene/Scene.tsx`) |
| Smart bar (bottom) | `ui/SmartBar.tsx`, `ui/Popover.tsx` |
| Left panel (Add, Parts, Sizes, Library) | `ui/LeftPanel.tsx`, starting shapes in `core/shapes.ts` |
| Inspector (right) | `ui/Inspector.tsx`, `ui/FeatureEditor.tsx`, `ui/MadeEditor.tsx` |
| Dialogs (array, template wizard, sketch, save to library) | `ui/Dialogs.tsx`; the shared frame is `ui/Modal.tsx` |
| 3D print a design or part | `core/print3d.ts`, `ui/PrintDialog.tsx`, `io/printJob.ts`, `io/printWorker.ts`; tests in `tests/print3d.test.ts` |
| STL and 3MF files, laying pieces out on plates | `core/printFile.ts` (also used by the throwing templates) |
| Header, modes, keyboard shortcuts | `ui/App.tsx`; the **?** list is `ui/ShortcutHelp.tsx` |
| Buildability check | `core/buildability.ts`, `ui/BuildCheck.tsx`, `scene/BuildMarkers.tsx` |
| Plan screen, printing | `ui/PlanView.tsx`, `ui/ShopDrawing.tsx`, `ui/MadePlan.tsx`, `core/plan.ts`, `core/layout.ts`, `core/drawing.ts` |
| How a step is done with your tools | `core/steps.ts` (`pickMethod`, `planSawCut`, `edgeMethods`) |
| Tools screen | `ui/ToolsView.tsx`, `core/tools.ts` |
| Lumber and sheets | `core/catalog.ts`, wood looks in `core/species.ts`, `scene/woodTextures.ts` |
| Templates | `core/templates.ts` (casework, `builder`), `core/madeTemplates.ts` (lamps, chairs, shelving: `kit()` with `fit` for cut-to-fit and `join`, which picks the direction with no joint issues; `member` places a raked part between two points). `tests/templates.test.ts` checks every template, at default, smallest and largest sizes, is fully joined with no joint, buildability or plan problems (`softGoods` in `core/buildability.ts` are the parts allowed to sit loose) |
| Curves, smoothing, print templates | `core/forms/curves.ts`, `core/madeEdit.ts` (`fairCurve`, `fairPath`, `fairSketch`), `core/profileTemplates.ts` |
| File format, open/save | `io/files.ts`, `core/model.ts` (`serializeProject`, `parseProject`, `FILE_VERSION`; files tagged with the old `furnature` format still open) |
| Formulas and named sizes | `core/params.ts` |
| Icons | `ui/icons.tsx` |
| Styles | `src/styles.css` (one file; dark overrides near the end) |

## Testing in a browser

`npx vite build && npx vite preview`, open `/?debug`, and use
`window.__furniture` (`store`, `camera`, `scene`, `toScreen(x, y, z)`, `partToScreen(id, x, y, z)` for a point in a part's own ticks,
`templates`, `templateDefaults`, `examples`; set up in `scene/Scene.tsx`) from Playwright. Headless GPU
timings mean nothing; profile JS instead.
