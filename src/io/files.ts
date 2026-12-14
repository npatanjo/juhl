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
