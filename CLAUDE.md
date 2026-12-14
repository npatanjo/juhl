# Furnature: notes for working on this repo

Furnature is a desktop furniture-design app (Tauri 2, React, react-three-fiber,
zustand, manifold-3d). See README.md for what it does and how it's built.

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
- Open the app with `?debug` to get `window.__furnature` (store, camera, scene,
  toScreen) for browser testing.
