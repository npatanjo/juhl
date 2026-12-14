/**
 * Opening and saving .furn files. In the desktop app this uses native file
 * dialogs; in a browser (for development) it falls back to download/upload.
 */
import { parseProject, serializeProject, type Project } from "../core/model";

export const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const FILTERS = [{ name: "Furnature project", extensions: ["furn"] }];

export async function openProjectFile(): Promise<{ project: Project; path: string | null } | null> {
  if (isDesktop()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await open({ multiple: false, directory: false, filters: FILTERS });
    if (!path || Array.isArray(path)) return null;
    return { project: parseProject(await readTextFile(path)), path };
  }
  const file = await pickFile(".furn,application/json");
  if (!file) return null;
  return { project: parseProject(await file.text()), path: null };
}

/** Save; asks for a location when there is no path yet or `saveAs` is set. Returns the path used. */
export async function saveProjectFile(project: Project, path: string | null, saveAs = false): Promise<string | null | false> {
  const text = serializeProject(project);
  const fileName = `${(project.name || "Untitled").replace(/[\\/:*?"<>|]/g, "-")}.furn`;
  if (isDesktop()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    let target = path;
    if (!target || saveAs) {
      target = await save({ defaultPath: fileName, filters: FILTERS });
      if (!target) return false;
      if (!target.endsWith(".furn")) target += ".furn";
    }
    await writeTextFile(target, text);
    return target;
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/** Save any text file (CSV and so on). Returns false if cancelled. */
export async function saveTextAs(fileName: string, text: string, filter: { name: string; extensions: string[] }): Promise<boolean> {
  if (isDesktop()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    const target = await save({ defaultPath: fileName, filters: [filter] });
    if (!target) return false;
    await writeTextFile(target, text);
    return true;
  }
  download(new Blob([text], { type: "text/plain" }), fileName);
  return true;
}

/** Save a binary file (STL, 3MF). Returns false if cancelled. */
export async function saveBinaryAs(fileName: string, bytes: Uint8Array, filter: { name: string; extensions: string[] }): Promise<boolean> {
  if (isDesktop()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    let target = await save({ defaultPath: fileName, filters: [filter] });
    if (!target) return false;
    if (!filter.extensions.some((x) => target!.toLowerCase().endsWith(`.${x}`))) target += `.${filter.extensions[0]}`;
    await writeFile(target, bytes);
    return true;
  }
  download(new Blob([bytes as BlobPart], { type: "application/octet-stream" }), fileName);
  return true;
}

/** Save a picture of the 3D view as a PNG. */
export async function saveCanvasImage(canvas: HTMLCanvasElement, fileName: string): Promise<boolean> {
  const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/png"));
  if (!blob) throw new Error("The 3D view couldn't be captured.");
  if (isDesktop()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    let target = await save({ defaultPath: fileName, filters: [{ name: "PNG image", extensions: ["png"] }] });
    if (!target) return false;
    if (!target.endsWith(".png")) target += ".png";
    await writeFile(target, new Uint8Array(await blob.arrayBuffer()));
    return true;
  }
  download(blob, fileName);
  return true;
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const AUTOSAVE_KEY = "furnature.autosave.v2";

export interface Autosave {
  savedAt: number;
  filePath: string | null;
  /** True when it holds changes that were never saved to a file. */
  unsaved: boolean;
  text: string;
}

export function writeAutosave(project: Project, filePath: string | null, unsaved: boolean) {
  try {
    const a: Autosave = { savedAt: Date.now(), filePath, unsaved, text: serializeProject(project) };
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(a));
  } catch {
    /* storage full or unavailable */
  }
}

export function readAutosave(): (Autosave & { project: Project }) | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const a = JSON.parse(raw) as Autosave;
    return { ...a, project: parseProject(a.text) };
  } catch {
    return null;
  }
}

export function clearAutosave() {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* ignore */
  }
}
