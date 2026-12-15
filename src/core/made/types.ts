/** What the plan says about made parts (see ../forms): one group per identical set of parts. */
import type { Stock } from "../catalog";
import type { Form } from "../forms";
import type { Material, MaterialKind } from "../materials";
import type { Part } from "../model";
import type { Species } from "../species";
import type { OpPlan } from "../steps";
import type { Tool } from "../tools";
import type { Ticks } from "../units";
import type { AddBuy } from "./shop";

export type MadeKind =
  | "turned-wood"
  | "shaped-wood"
  | "thrown"
  | "spun"
  | "turned-metal"
  | "shade"
  | "tube"
  | "bent-wood"
  | "sling"
  | "cushion"
  | "hardware";

export interface Station {
  /** From the bottom (End 1). */
  at: Ticks;
  diameter: Ticks;
}

export interface BlankPiece {
  length: Ticks;
  width: Ticks;
  count: number;
}

export interface TurningBlank {
  stock: Stock;
  species: Species;
  /**
   * "spindle": turned between centers, grain along the axis. "faceplate": a
   * disc, grain across. "shaped": an oval shaped by hand, `square` wide and
   * `thick` thick.
   */
  mode: "spindle" | "faceplate" | "shaped";
  /** Square size of the blank across the grain or across the disc (its width when shaped). */
  square: Ticks;
  /** Shaped blanks: thickness (less than `square`). */
  thick?: Ticks;
  /** Blank length (spindle) or thickness (faceplate). */
  length: Ticks;
  layers: number;
  pieces: BlankPiece[];
}

export interface ClayNumbers {
  body: Material;
  shrink: number;
  /** Wet size is finished size times this. */
  scale: number;
  wetHeight: Ticks;
  wetDiameter: Ticks;
  wetWall: Ticks;
  wetBase: Ticks;
  /** Clay to wedge, in pounds (with trimming and throwing allowance). */
  pounds: number;
  /** Thrown in this many sections, joined leather hard. */
  sections: number;
  /** Sizing marks at wet size. */
  wetStations: Station[];
  /** Glaze id (see materials.ts), and its name. */
  glazeId: string;
  glaze: string;
}

export interface ShadeNumbers {
  /** Flat pattern: an annular sector (radii in ticks, angle in degrees), or a rectangle when angle is 0. */
  pattern: { inner: number; outer: number; angle: number; width: Ticks; height: Ticks };
  top: Ticks;
  bottom: Ticks;
  height: Ticks;
  slant: Ticks;
  /** Harp size that puts the shade's top ring at the top of the harp. */
  harp: Ticks;
  yards: number;
}

export interface TubeNumbers {
  od: Ticks;
  wall: Ticks;
  bend: Ticks;
  cutLength: Ticks;
  /** Marks from the start of the tube to each bend's start, its angle, and how far to roll the tube before it. */
  bends: { mark: Ticks; angle: number; roll: number }[];
}

export interface BentNumbers {
  layers: number;
  veneer: Ticks;
  /** Developed (flat) length of the centerline. */
  flatLength: Ticks;
  width: Ticks;
  /** Leather and canvas slings: extra length to wrap round a rail at each end. */
  wrap: Ticks;
}

export interface CushionNumbers {
  foam: { length: Ticks; width: Ticks; thick: Ticks; name: string };
  /** Cover panels, cut sizes including 1/2" seams. */
  panels: { name: string; length: Ticks; width: Ticks; qty: number }[];
  /** Fabric yards (on the fabric's bolt width), or leather square feet. */
  yards?: number;
  sqft?: number;
  piping?: Ticks;
  zipper: Ticks;
  buttons: number;
}

export interface MadeGroup {
  key: string;
  label: string;
  kind: MadeKind;
  /** "Turned walnut", "Thrown stoneware", "Bent steel tube"... */
  title: string;
  parts: Part[];
  qty: number;
  /** Finished size [length, thickness, width]. */
  dims: [Ticks, Ticks, Ticks];
  /** The form at its finished size. */
  form: Form;
  materialName: string;
  /** What it's made of: a material (clay, metal, fabric...), or wood when there's none. */
  material?: Material;
  species: Species;
  ops: OpPlan[];
  /** Made here, bought, or sent out (when a tool isn't checked). */
  route: "make" | "buy" | "send";
  stations?: Station[];
  blank?: TurningBlank;
  clay?: ClayNumbers;
  spunDisc?: Ticks;
  shade?: ShadeNumbers;
  tube?: TubeNumbers;
  bent?: BentNumbers;
  cushion?: CushionNumbers;
}

export interface MaterialBuy {
  item: string;
  amount: string;
  note?: string;
}


/** What planning one group needs to know. */
export interface PlanContext {
  form: Form;
  /**
   * The part's material. For kinds that need one (`MadeKindDef.material`), it's the
   * default of that kind when the file didn't say, or named one that's since gone.
   */
  material?: Material;
  species: Species;
  tools: Tool[];
}

/** One kind of made part in the plan: how it's made and what to buy. One module per kind fills these in. */
export interface MadeKindDef {
  kind: MadeKind;
  /** "Turned", "Thrown"... (the plan title adds the material). */
  title: string;
  /** The kind of material it's made of, when it isn't wood. */
  material?: MaterialKind;
  /** Fills in the group's steps, numbers and route. */
  plan(g: MadeGroup, ctx: PlanContext): void;
  /** Adds what to buy for the group (all `g.qty` of them). */
  shop(g: MadeGroup, add: AddBuy): void;
}
