/** Asks the print worker for a job. Only the newest request is worth finishing, so a new one stops the last. */
import type { Project } from "../core/model";
import { buildPrintJob, type PrintJob, type PrintOptions } from "../core/print3d";
import { onShapesReady } from "../core/shape";

let worker: Worker | null = null;
let busy = false;
let nextId = 1;

export function requestPrintJob(project: Project, ids: string[], opts: PrintOptions): { result: Promise<PrintJob>; cancel: () => void } {
  if (busy) stopPrintWorker();
  const id = nextId++;
  const here = () =>
    new Promise<PrintJob>((resolve, reject) => {
      // No worker (an old webview, say): work it out on the main thread.
      onShapesReady(() => {
        try {
          resolve(buildPrintJob(project, ids, opts)!);
        } catch (e) {
          reject(e);
        }
      });
    });
  const result = new Promise<PrintJob>((resolve, reject) => {
    try {
      worker ??= new Worker(new URL("./printWorker.ts", import.meta.url), { type: "module" });
    } catch {
      here().then(resolve, reject);
      return;
    }
    const w = worker;
    busy = true;
    w.onmessage = (e: MessageEvent<{ id: number; job?: PrintJob; error?: string }>) => {
      if (e.data.id !== id) return;
      busy = false;
      if (e.data.job) resolve(e.data.job);
      else reject(new Error(e.data.error ?? "The shapes couldn't be worked out."));
    };
    w.onerror = () => {
      stopPrintWorker();
      here().then(resolve, reject);
    };
    w.postMessage({ id, project, ids, opts });
  });
  return {
    result,
    cancel: () => {
      if (busy && id === nextId - 1) stopPrintWorker();
    },
  };
}

/** Let go of the worker and its memory (the dialog closed). */
export function stopPrintWorker() {
  worker?.terminate();
  worker = null;
  busy = false;
}
