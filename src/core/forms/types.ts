/**
 * Made parts: things that aren't cut square from a board or sheet.
 *
 * - turned: a profile spun round the part's length. Wood on a lathe, clay on
 *   a wheel, spun metal, or a lamp shade (a thin open shell).
 * - tube: bent metal tube along a path of points, with a bend radius.
 * - bent: a curve swept across the part's width. Bent plywood shells, leather
 *   or canvas slings.
 * - cushion: a foam cushion or pad with a cover.
 * - hardware: bought parts with a shape, like a swivel base or a lamp kit.
 *
 * A part's form is stored at the part's actual size, starting at 0 (see
 * `fitForm` in index.ts): what you see in the shape editor is what's stored.
 * All lengths are ticks.
 */
import type { Vec3 } from "../geometry";
import type { MaterialKind } from "../materials";
import type { Ticks } from "../units";

export interface ProfilePoint {
  /** Distance along the axis from the bottom (the part's End 1). */
  x: Ticks;
  /** Radius at that point. */
  r: Ticks;
  /** A crisp corner instead of a smooth curve through this point. */
  sharp?: boolean;
}

export interface TurnedForm {
  kind: "turned";
  /** Outside of the piece, bottom to top. Closed to the axis at both ends unless hollow. */
  profile: ProfilePoint[];
  /** Hollow, with walls this thick (clay, spun metal, shades). */
  wall?: Ticks;
  /** Hollow pieces: thickness of the closed bottom. */
  base?: Ticks;
  /** Hollow pieces: open at the bottom too (shades, spun flares). */
  openBottom?: boolean;
  /** Solid pieces: a hole straight through on the axis (a lamp cord). */
  bore?: Ticks;
  /** Clay: glaze id (see materials.ts). */
  glaze?: string;
  /** Wood: the board it's turned from (a stock id), when it was made from a board in the design. */
  blank?: string;
  /**
   * Flattened: an oval section, its thickness this many thousandths of its
   * width (100-999). Can't be turned on a lathe: it's shaped by hand from a
   * board. Missing means round.
   */
  flat?: number;
}

export interface TubeForm {
  kind: "tube";
  /** Outside diameter. */
  od: Ticks;
  /** Wall thickness. */
  wall: Ticks;
  /** Bend radius at the centerline. */
  bend: Ticks;
  /** Centerline points. Corners are bent at `bend`. */
  path: Vec3[];
  /** Joined back to the first point (a loop). */
  closed?: boolean;
}

export interface CurvePoint {
  x: Ticks;
  y: Ticks;
  sharp?: boolean;
}

export interface BentForm {
  kind: "bent";
  /** Centerline in the part's length-thickness plane, swept across the width. */
  curve: CurvePoint[];
  /** Thickness of the shell, sling or strap. */
  thick: Ticks;
  /** How far the middle of the width bows up (a dished seat). */
  dish?: Ticks;
}

export type CushionStyle = "boxed" | "knife" | "bun";

export interface CushionForm {
  kind: "cushion";
  /** Foam thickness. */
  thick: Ticks;
  /** How much the middle crowns above the edges. */
  crown: Ticks;
  style: CushionStyle;
  /** Button tufts: rows across the length, columns across the width. */
  tufts?: [number, number];
  piping?: boolean;
  /** Foam id (see materials.ts). */
  foam: string;
}

export type HardwareModel = "swivel-base" | "lamp-kit" | "wall-standard" | "shelf-bracket";

export interface HardwareForm {
  kind: "hardware";
  model: HardwareModel;
  /** Swivel bases: number of legs. */
  arms?: number;
}

export type Form = TurnedForm | TubeForm | BentForm | CushionForm | HardwareForm;
export type FormKind = Form["kind"];
export type FormOf<K extends FormKind> = Extract<Form, { kind: K }>;

/** What a made part is made of: wood, or a material kind (see materials.ts). */
export type MadeOf = "wood" | MaterialKind;

/** How finely to build curved solids: 1 for full detail, lower while dragging so it keeps up with the pointer. */
export interface SolidOpts {
  detail: number;
}
export const FULL_DETAIL: SolidOpts = { detail: 1 };
export const DRAFT_DETAIL: SolidOpts = { detail: 0.6 };
/** For looking at: parts at rest in the 3D view. Snapping, drawings and plans use FULL_DETAIL. */
export const VIEW_DETAIL: SolidOpts = { detail: 2 };
