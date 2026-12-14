/**
 * Builds the fine meshes for looking at curved parts, off the main thread.
 * A thrown pot at full display detail can take a few hundred milliseconds to
 * build; here that never holds up the pointer.
 */
import wasmUrl from "manifold-3d/manifold.wasm?url";
import type { Dims, Feature } from "../core/features";
import { VIEW_DETAIL, type Form } from "../core/forms";
import { buildSolid, initShapes, solidMesh } from "../core/shape";

export interface FineJob {
  id: number;
  dims: Dims;
  features: Feature[];
  form?: Form;
}

const ready = initShapes(wasmUrl);

self.onmessage = async (e: MessageEvent<FineJob>) => {
  const { id, dims, features, form } = e.data;
  try {
    await ready;
    const s = buildSolid(dims, features, [], form, VIEW_DETAIL);
    const data = s && s.numTri() > 0 ? solidMesh(s) : null;
    s?.delete();
    const transfer = data ? [data.positions.buffer, data.normals.buffer, data.kind.buffer] : [];
    (self as unknown as Worker).postMessage({ id, data }, transfer as Transferable[]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, data: null, error: String(err) });
  }
};
