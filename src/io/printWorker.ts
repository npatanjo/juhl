/** Works out 3D prints off the main thread: curved parts can take a second or two. */
import wasmUrl from "manifold-3d/manifold.wasm?url";
import type { Project } from "../core/model";
import { buildPrintJob, type PrintOptions } from "../core/print3d";
import { initShapes } from "../core/shape";

export interface PrintRequest {
  id: number;
  project: Project;
  ids: string[];
  opts: PrintOptions;
}

const ready = initShapes(wasmUrl);

self.onmessage = async (e: MessageEvent<PrintRequest>) => {
  const { id, project, ids, opts } = e.data;
  const post = (self as unknown as Worker).postMessage.bind(self) as (m: unknown, t?: Transferable[]) => void;
  try {
    await ready;
    const job = buildPrintJob(project, ids, opts);
    post({ id, job }, job?.pieces.flatMap((p) => [p.verts.buffer, p.tris.buffer] as Transferable[]) ?? []);
  } catch (err) {
    post({ id, error: String((err as Error)?.message ?? err) });
  }
};
