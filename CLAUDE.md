# Furniture: notes for working on this repo

Furniture is a desktop furniture-design app (Tauri 2, React, react-three-fiber,
zustand, manifold-3d). See README.md for what it does and how it's built.

## Read the code map first (required)

`docs/code-map.md` says what lives where, the key types and flows, and which
files to open for common tasks. Start every piece of work by reading it, then
open only the files you need instead of exploring the whole codebase.

Keep it current: any commit that adds, removes, renames or moves a file, or
changes a key type, flow or "where to look" answer, updates the code map in
the same commit. Purely local changes inside a file don't need it.

## Keep the user guide current (required)

`docs/user-guide.md` is the user guide. The owner wants it kept up to date with
every change, so:

- Any change a user can see or feel goes in the same commit as its guide
  update: a new or changed tool, button, panel, shortcut, cut, joint, plan
  section, file option or default.
- Rename things in the guide when the UI text changes, and remove what's gone.
- Write it for a woodworker, not a programmer: plain words, the names the app
  shows on screen, short steps. No code names.
- When a key changes, update all three: the guide's shortcut table,
  `src/ui/ShortcutHelp.tsx` (the in-app **?** list), and the README if it
  mentions the key.
- Purely internal changes (refactors, tests, performance with no visible
  difference) don't need a guide change.

## Commands

- `npm test` runs the vitest suite (`tests/`).
- `npm run typecheck` runs `tsc --noEmit`.
- `npx vite build` builds the web bundle; `npm run tauri dev` runs the desktop app.

## Conventions

- All lengths are integer 1/64" ticks (`src/core/units.ts`). Don't store floats
  of inches in the model.
- Design logic lives in `src/core/` with no UI imports, and has tests in
  `tests/`. UI is in `src/ui/`, the 3D view in `src/scene/`.
- Open the app with `?debug` to get `window.__furniture` (store, camera, scene,
  gl, three (R3F state getter), toScreen, templates, templateDefaults,
  examples, partToScreen, partToWorld) for browser testing. Insert a template with
  `store.getState().insertTemplate(t.build(templateDefaults(t)))`.

## Keeping drags smooth

- Snapping (`src/core/snapping.ts`) looks things up through a per-shape grid
  and caches each part's surfaces by shape, so curved parts with thousands of
  facets stay fast. `tests/snapIndex.test.ts` checks the grid finds exactly
  what checking every pair would; keep it passing if you change snapping.
- Touch checks run the CSG engine; `SnapSession.along` takes a time budget per
  pointer move and caches answers, so a drag never waits on them.
- Don't subscribe a big component (App, panels) to the whole `project`: it
  re-renders everything, 3D view included, on every step of a drag. Select
  only the fields it shows.

## Made parts (turned, thrown, bent, soft, bought)

- A part is a `BoardPart` or a `MadePart` (`isMade(p)`). Board-only helpers
  (stock, thickness, restock) take `BoardPart`; don't read a made part's stock.
- Each shape kind is a module in `src/core/forms/` filling in a `FormDef`
  (`FORMS` is the table); each plan kind is a module in `src/core/made/`
  filling in a `MadeKindDef` (`MADE`). The UI keys its editor panels
  (`MadeEditor.tsx` `FIELDS`) and plan cards (`MadePlan.tsx` `DETAILS`) by
  kind too, so a new kind is a compile error until every table has it.
- Shapes are stored at the part's size, starting at 0, in whole ticks.
  `fitMadePart` (madeEdit.ts, called from the store's `reconcile`) is the only
  place that keeps shape and size in step. Edit `part.form` directly.
- Shopping lines are keyed by ids (`AddBuy`), never by their display text.

## Golden plans

`tests/golden.test.ts` snapshots every template's plan with a full and a small
tool set. If a change moves a number on purpose, run `npx vitest run -u
tests/golden.test.ts`, read the snapshot diff, and say what moved and why in
the commit message.
