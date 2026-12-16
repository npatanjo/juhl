/**
 * The app was called "Furnature" before it became "Furniture", and its saved
 * settings (tools, library, autosave, theme, panel state) were stored under
 * "furnature.*" keys. Copy each one to its "furniture.*" key once, so nothing
 * is lost. Imported first in main.tsx so it runs before any module reads them.
 */
const OLD = "furnature.";
const NEW = "furniture.";

export function migrateStorage(storage: Storage): void {
  const oldKeys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(OLD)) oldKeys.push(k);
  }
  for (const k of oldKeys) {
    const nk = NEW + k.slice(OLD.length);
    const v = storage.getItem(k);
    if (storage.getItem(nk) === null && v !== null) storage.setItem(nk, v);
    storage.removeItem(k);
  }
}

if (typeof localStorage !== "undefined") {
  try {
    migrateStorage(localStorage);
  } catch {
    // Storage can be unavailable (private mode); settings then start fresh.
  }
}
