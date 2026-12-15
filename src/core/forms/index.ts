/**
 * Made parts (see types.ts). Each kind lives in its own module and fills in
 * a `FormDef` (def.ts); this file holds the table of kinds and the few
 * functions the rest of the app calls. To add a kind: add its type to
 * types.ts, write its module, and add it to FORMS. The compiler then points
 * at every other place that needs it (materials, the plan, the editor).
 *
 * Stored forms are always at the part's actual size, starting at 0, in whole
 * ticks: `fitForm` puts them there, and the store does that on every change
 * (see `fitMadePart` in madeEdit.ts). So what the shape editor shows is what's
 * stored, and building a solid never stretches anything.
 */
import type { Manifold, ManifoldToplevel } from "manifold-3d";
import type { Dims } from "../features";
import type { Vec3 } from "../geometry";
import type { Ticks } from "../units";
import { bent } from "./bent";
import { cushion } from "./cushion";
import type { FormDef } from "./def";
import { hardware } from "./hardware";
import { tube } from "./tube";
import { turned } from "./turned";
import { FULL_DETAIL, type Form, type FormKind, type FormOf, type MadeOf, type SolidOpts } from "./types";

export * from "./types";
export { cross, curveTurn, fairSamples, polylineLength, smoothCurve } from "./curves";
export { ovalRatio, flatFor, profileSamples, profileOutline, isStraightProfile, defaultTurned, spindleProfile, vaseProfile, flareProfile, drumProfile, baseProfile, turnedSection } from "./turned";
export { tubeRun, TUBE_PRESETS, defaultTube, type TubeRun } from "./tube";
export { curveSamples, bentOutline, BENT_PRESETS, defaultBent } from "./bent";
export { defaultCushion } from "./cushion";
export { HARDWARE, STANDARD_PITCH } from "./hardware";

/** Every kind of made part. */
export const FORMS: { [K in FormKind]: FormDef<K> } = { turned, tube, bent, cushion, hardware };

const def = <K extends FormKind>(f: FormOf<K>): FormDef<K> => FORMS[f.kind as K];

/** The form's own size [length, thickness, width] (0 where the part's size decides). */
export const nativeSize = (f: Form): Vec3 => def(f).nativeSize(f);

/** The part's own size [length, thickness, width] for a form at a part's length and width. */
export const formDims = (f: Form, length: Ticks, width: Ticks): Vec3 => def(f).dims(f, length, width);

/** The form at a part's length and width, starting at 0, in whole ticks. Returns `f` itself when it already fits. */
export const fitForm = <F extends Form>(f: F, length: Ticks, width: Ticks): F => def(f).fit(f, length, width) as F;

/** Where the shape's own corner sits in the coordinates it was drawn in (what fitting subtracts). */
export const formOrigin = (f: Form): Vec3 => def(f).origin(f);

/** Which part sizes the shape sets (they follow the shape when you reshape it). */
export const shapeSets = (f: Form) => def(f).shapeSets;

/** What a made part can be made of. */
export const materialChoices = (f: Form): MadeOf[] => def(f).materials;

/** Problems with a form at a part's size, for the panel and plan warnings. */
export const formIssues = (f: Form, length: Ticks, width: Ticks): string[] => def(f).issues(fitForm(f, length, width), length, width);

/** Text key for everything that decides a form's shape (for caching). */
export function formKey(f: Form | undefined): string {
  return f ? JSON.stringify(f) : "";
}

/** A form read from a file, cleaned up; null when it can't be used. */
export function cleanForm(x: any): Form | null {
  if (!x || typeof x !== "object" || !(x.kind in FORMS)) return null;
  return FORMS[x.kind as FormKind].clean(x);
}

/** The solid for a form at the part's size `d` (ticks), in inches. The caller must delete() it. */
export function formSolid(m: ManifoldToplevel, form: Form, d: Dims, o: SolidOpts = FULL_DETAIL): Manifold | null {
  try {
    return def(form).solid(m, fitForm(form, d[0], d[2]), d, o);
  } catch (e) {
    console.error("Couldn't build the made part", e);
    return null;
  }
}
