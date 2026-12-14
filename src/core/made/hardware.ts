/** Bought hardware in the plan: a line to buy, sized to the design. */
import type { HardwareForm } from "../forms";
import { formatLength, type Ticks } from "../units";
import type { MadeKindDef } from "./types";

const fl = (t: Ticks) => formatLength(Math.round(t));

export const HARDWARE_ITEMS: Record<HardwareForm["model"], (f: HardwareForm, d: Ticks[]) => string> = {
  "swivel-base": (f, d) => `${f.arms ?? 4}-star chrome swivel base, ${fl(d[2])} spread, ${fl(d[0])} tall`,
  "lamp-kit": (_f, d) => `Lamp kit: socket, ${Math.round(d[0] / 64)}" harp, finial, 1/8 IP threaded pipe, cord and plug`,
  "wall-standard": (_f, d) => `Slotted wall standard, ${fl(d[0])} long`,
  "shelf-bracket": (_f, d) => `Shelf bracket, ${fl(d[0])}`,
};


export const hardware: MadeKindDef = {
  kind: "hardware",
  title: "Hardware",
  plan(g) {
    const f = g.form as HardwareForm;
    g.title = HARDWARE_ITEMS[f.model](f, g.dims);
    g.route = "buy";
    g.ops = [{ label: `Buy: ${g.title}`, status: "ok", tools: [] }];
  },
  shop(g, add) {
    const f = g.form as HardwareForm;
    add(`hardware:${f.model}:${f.arms ?? ""}:${g.dims.join(",")}`, g.title, g.qty, "pc");
  },
};
