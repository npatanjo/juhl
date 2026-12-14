/** What every kind of made part provides. One module per kind fills this in (turned.ts, tube.ts...). */
import type { Manifold, ManifoldToplevel } from "manifold-3d";
import type { Dims } from "../features";
import type { Vec3 } from "../geometry";
import type { Ticks } from "../units";
import type { FormKind, FormOf, MadeOf, SolidOpts } from "./types";

export interface FormDef<K extends FormKind> {
  kind: K;
  /** The form read from a file, cleaned up; null when it can't be used. */
  clean(x: any): FormOf<K> | null;
  /** The size the shape itself takes up, [length, thickness, width] (0 where the part's size decides). */
  nativeSize(f: FormOf<K>): Vec3;
  /** The part's own size [length, thickness, width] for this form at a part's length and width. */
  dims(f: FormOf<K>, length: Ticks, width: Ticks): Vec3;
  /**
   * Which of the part's sizes the shape sets. When you reshape, these follow
   * the shape; when you change one of them, the shape stretches to fit.
   */
  shapeSets: { length: boolean; width: boolean };
  /**
   * Where the shape's own corner sits, in the coordinates it was drawn in:
   * what fitting it subtracts. A part keeps its shape still on screen by
   * moving this far when it's reshaped (say, the lowest dot of a profile raised).
   */
  origin(f: FormOf<K>): Vec3;
  /** The form stretched to a part's length and width, starting at 0, in whole ticks. */
  fit(f: FormOf<K>, length: Ticks, width: Ticks): FormOf<K>;
  /** Problems with the form at a part's size, for the panel and plan warnings. */
  issues(f: FormOf<K>, length: Ticks, width: Ticks): string[];
  /** The solid at the part's size `d` (inches, part coordinates). The caller must delete() it. */
  solid(m: ManifoldToplevel, f: FormOf<K>, d: Dims, o: SolidOpts): Manifold | null;
  /** What it can be made of. */
  materials: MadeOf[];
}
