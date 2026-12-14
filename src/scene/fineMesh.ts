/**
 * The fine display meshes for curved parts, built in a worker. One part's job
 * at a time per part: asking again for a part replaces its waiting job, so a
 * run of edits only builds the last shape.
 */
import type { Dims, Feature } from "../core/features";
import type { Form } from "../core/forms";
import { hasMeshData, partMeshData, putMeshData, type MeshData } from "../core/shape";
import type { FineJob } from "./meshWorker";

type Pending = { key: string; job: Omit<FineJob, "id">; done: ((ok: boolean) => void)[] };

let worker: Worker | null = null;
let broken = false;
let busy: { id: number; partId: string; p: Pending } | null = null;
const waiting = new Map<string, Pending>();
let nextId = 1;

function getWorker(): Worker | null {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL("./meshWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; data: MeshData | null }>) => {
      const b = busy;
      if (!b || e.data.id !== b.id) return;
      busy = null;
      putMeshData(b.p.key, "view", e.data.data);
      for (const fn of b.p.done) fn(true);
      pump();
    };
    worker.onerror = () => {
      // No worker (an old webview, say): build on the main thread instead.
      broken = true;
      worker = null;
      const b = busy;
      busy = null;
      if (b) waiting.set(b.partId, b.p);
      pump();
    };
  } catch {
    broken = true;
  }
  return worker;
}

function pump() {
  if (busy) return;
  const first = waiting.entries().next();
  if (first.done) return;
  const [partId, p] = first.value;
  waiting.delete(partId);
  if (hasMeshData(p.key, "view")) {
    for (const fn of p.done) fn(true);
    return pump();
  }
  const w = getWorker();
  if (!w) {
    partMeshData(p.key, p.job.dims, p.job.features, [], p.job.form, "view");
    for (const fn of p.done) fn(true);
    return void setTimeout(pump, 0);
  }
  const id = nextId++;
  busy = { id, partId, p };
  w.postMessage({ id, ...p.job } satisfies FineJob);
}

/** Build a part's fine mesh in the background. Resolves true when it's ready, false if a newer shape replaced it first. */
export function requestFineMesh(partId: string, key: string, dims: Dims, features: Feature[], form?: Form): Promise<boolean> {
  if (hasMeshData(key, "view")) return Promise.resolve(true);
  return new Promise((resolve) => {
    const old = waiting.get(partId);
    if (old && old.key === key) {
      old.done.push(resolve);
      return;
    }
    if (old) for (const fn of old.done) fn(false);
    waiting.set(partId, { key, job: { dims, features, form }, done: [resolve] });
    pump();
  });
}
