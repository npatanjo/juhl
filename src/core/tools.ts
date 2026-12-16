/**
 * The tool library: what you own and what each tool can do.
 *
 * Tools are plain data. Each one lists the operations it can perform and the
 * limits on each, and the plan generator checks every cut and hole against
 * them. Adding a new tool (say, a router) means adding an entry here or in the
 * Tools screen, not changing the planner.
 */
import { inches, type Ticks } from "./units";

export type Operation =
  | "crosscut" // cut a board to length
  | "rip" // cut a board to width, along the grain
  | "sheet-cut" // cut plywood or MDF to size
  | "rough-cut" // demolition-grade cuts
  | "metal-cut"
  | "drill" // bore holes; needs a bit
  | "drive" // drive screws
  | "pocket-hole" // drill pocket holes; needs a jig and a drill
  | "curve-cut" // saw along a curve
  | "rout" // dados, grooves, rabbets and edge profiles with bits
  | "chisel" // chop and pare waste
  | "plane" // shave edges and chamfers
  | "shape" // rasp and file curves and round-overs
  | "sand" // smooth, ease edges
  | "turn" // shape wood on a lathe; maxDepth = largest diameter (swing), maxLength = between centers
  | "bore-long" // bore a long hole down a turning (a lamp cord)
  | "throw" // throw clay on a wheel; maxDepth = tallest piece
  | "fire" // fire clay; maxDepth = chamber width, maxLength = chamber height
  | "spin" // spin sheet metal over a chuck on a lathe
  | "metal-turn" // turn solid metal
  | "bend-tube" // bend metal tube; maxDepth = largest tube
  | "bend-wood" // bent lamination over a form
  | "sew" // sew covers and slings
  | "upholster" // staple fabric, wrap foam
  | "cut-foam"
  | "leather" // punch, edge and rivet leather
  | "print-3d"; // print templates; maxDepth = bed width, maxLength = bed depth

/** 1 = rough, 2 = good (most furniture), 3 = fine (visible joinery). */
export type Accuracy = 1 | 2 | 3;

export interface Capability {
  op: Operation;
  /** Deepest cut or hole in one pass (or the biggest piece, for machines: see Operation). */
  maxDepth?: Ticks;
  /** Longest piece a machine takes (see Operation). */
  maxLength?: Ticks;
  accuracy: Accuracy;
  /** Relative cutting rate: 1 = slow hand tool, 3 = fast power tool. */
  speed: 1 | 2 | 3;
  /** Can flip the work and cut from the other side to double the depth. */
  flipToDeepen?: boolean;
  /** Steepest bevel (blade tilt) in degrees; 0 or missing means square cuts only. */
  maxBevel?: number;
  /** Something else this capability needs, by tool id (e.g. a straightedge). */
  needs?: string[];
}

export type ToolKind = "saw" | "drill" | "driver" | "bit" | "jig" | "clamp" | "hand" | "measure" | "machine" | "router";

/** Router bit profiles a set covers. */
export type RouterProfile = "round" | "chamfer" | "cove" | "straight";

export interface Tool {
  id: string;
  name: string;
  kind: ToolKind;
  owned: boolean;
  caps: Capability[];
  /** Router bit sets: the profile and the sizes in the set (radius for round-overs and coves, width for straight bits, largest for chamfers). */
  routerBits?: { profile: RouterProfile; sizes: Ticks[] };
  /** Drill bits only. */
  bit?: { type: "twist" | "spade" | "forstner" | "countersink" | "brad"; diameter: Ticks; length: Ticks };
  notes?: string;
  /** Marks values that are guesses until confirmed. */
  assumed?: boolean;
}

const twistBit = (sixtyFourths: number, owned: boolean): Tool => {
  const d = sixtyFourths; // ticks are 1/64"
  const label = fraction64(d);
  return {
    id: `bit-twist-${d}`,
    name: `${label}" twist bit`,
    kind: "bit",
    owned,
    caps: [],
    bit: { type: "twist", diameter: d, length: d <= 8 ? inches(2) : d <= 16 ? inches(3) : inches(4.5) },
    assumed: true,
  };
};

function fraction64(n: number): string {
  let num = n,
    den = 64;
  while (num % 2 === 0 && den > 1) {
    num /= 2;
    den /= 2;
  }
  return den === 1 ? `${num}` : `${num}/${den}`;
}

/** A set of router bits of one profile. */
function routerSet(id: string, profile: RouterProfile, title: string, sizesIn: number[]): Tool {
  const sizes = sizesIn.map(inches);
  const list = profile === "chamfer" ? `up to ${fraction64(sizes[0])}"` : sizes.map((x) => `${fraction64(x)}"`).join(", ");
  return { id, name: `${title} (${list})`, kind: "router", owned: true, assumed: true, caps: [], routerBits: { profile, sizes } };
}

/** Common round-over radii, for snapping when you round an edge. */
export const ROUND_OVER_SIZES: Ticks[] = [1 / 16, 1 / 8, 3 / 16, 1 / 4, 3 / 8, 1 / 2, 5 / 8, 3 / 4].map(inches);

/** Sizes of the owned router bits of a profile (empty when there's no router or no such bits). */
export function routerBitSizes(tools: Tool[], profile: RouterProfile): Ticks[] {
  if (!tools.some((t) => t.owned && t.caps.some((c) => c.op === "rout"))) return [];
  const out = new Set<Ticks>();
  for (const t of tools) if (t.owned && t.routerBits?.profile === profile) for (const s of t.routerBits.sizes) out.add(s);
  return [...out].sort((a, b) => a - b);
}

/** Whether you own a bit for this profile and size (chamfer bits cut any size up to theirs). */
export function hasRouterBit(tools: Tool[], profile: RouterProfile, size: Ticks): boolean {
  const sizes = routerBitSizes(tools, profile);
  return profile === "chamfer" ? sizes.some((s) => size <= s) : sizes.some((s) => Math.abs(s - size) <= 1);
}

/**
 * Nate's tools, with typical limits filled in. Values marked `assumed` are
 * guesses until he confirms them (blade size, which pull saw, which bits).
 */
export function defaultTools(): Tool[] {
  const tools: Tool[] = [
    {
      id: "circular-saw",
      name: 'Circular saw (7-1/4")',
      kind: "saw",
      owned: true,
      assumed: true,
      notes: "Assumed 7-1/4\" blade: 2-7/16\" deep at 90°, 1/8\" kerf. Long rips need a straightedge.",
      caps: [
        { op: "crosscut", maxDepth: inches(2 + 7 / 16), accuracy: 2, speed: 3, flipToDeepen: true, maxBevel: 50 },
        { op: "rip", maxDepth: inches(2 + 7 / 16), accuracy: 2, speed: 3, flipToDeepen: true, maxBevel: 50 },
        { op: "sheet-cut", maxDepth: inches(2 + 7 / 16), accuracy: 2, speed: 3, maxBevel: 50 },
      ],
    },
    {
      id: "pull-saw",
      name: "Japanese pull saw (ryoba)",
      kind: "saw",
      owned: true,
      assumed: true,
      notes: "Assumed a ryoba with crosscut and rip teeth. Accurate but slow on long cuts.",
      caps: [
        { op: "crosscut", maxDepth: inches(4), accuracy: 3, speed: 1, flipToDeepen: true, maxBevel: 60 },
        { op: "rip", maxDepth: inches(4), accuracy: 3, speed: 1, flipToDeepen: true, maxBevel: 60 },
        { op: "sheet-cut", maxDepth: inches(1), accuracy: 2, speed: 1, maxBevel: 45 },
      ],
    },
    {
      id: "recip-saw",
      name: "Reciprocating saw",
      kind: "saw",
      owned: true,
      notes: "Fast but rough. Used only when a cut can be rough, or for metal with a metal blade.",
      caps: [
        { op: "crosscut", maxDepth: inches(6), accuracy: 1, speed: 3, maxBevel: 45 },
        { op: "rough-cut", maxDepth: inches(6), accuracy: 1, speed: 3 },
        { op: "curve-cut", maxDepth: inches(6), accuracy: 1, speed: 3 },
        { op: "metal-cut", maxDepth: inches(2), accuracy: 1, speed: 2 },
      ],
    },
    {
      id: "drill",
      name: "Drill",
      kind: "drill",
      owned: true,
      caps: [{ op: "drill", accuracy: 2, speed: 3 }],
    },
    {
      id: "driver",
      name: "Driver",
      kind: "driver",
      owned: true,
      caps: [{ op: "drive", accuracy: 2, speed: 3 }],
    },
    // Common shop tools: on by default. Uncheck what you don't have and the plan works around it.
    {
      id: "miter-saw",
      name: 'Miter saw (10")',
      kind: "saw",
      owned: true,
      assumed: true,
      notes: "Fast, square and angled crosscuts.",
      caps: [{ op: "crosscut", maxDepth: inches(3.5), accuracy: 3, speed: 3, maxBevel: 45 }],
    },
    {
      id: "table-saw",
      name: 'Table saw (10")',
      kind: "saw",
      owned: true,
      assumed: true,
      notes: "Accurate rips and sheet cuts.",
      caps: [
        { op: "rip", maxDepth: inches(3), accuracy: 3, speed: 3, flipToDeepen: true, maxBevel: 45 },
        { op: "sheet-cut", maxDepth: inches(3), accuracy: 3, speed: 2, maxBevel: 45 },
      ],
    },
    {
      id: "band-saw",
      name: "Band saw",
      kind: "saw",
      owned: true,
      assumed: true,
      notes: "Curves and resawing.",
      caps: [{ op: "curve-cut", maxDepth: inches(6), accuracy: 2, speed: 2 }],
    },
    {
      id: "pocket-jig",
      name: "Pocket hole jig",
      kind: "jig",
      owned: true,
      caps: [{ op: "pocket-hole", accuracy: 2, speed: 3, needs: ["drill"] }],
    },
    {
      id: "straightedge",
      name: "Straightedge guide / track",
      kind: "jig",
      owned: true,
      notes: "Without one, the plan uses the factory edge of a sheet as a guide.",
      caps: [],
    },
    { id: "clamps", name: "Clamps", kind: "clamp", owned: true, caps: [] },
    { id: "speed-square", name: "Speed square", kind: "measure", owned: true, caps: [] },
    { id: "tape", name: "Tape measure", kind: "measure", owned: true, assumed: true, caps: [] },
    {
      id: "chisels",
      name: "Chisel set",
      kind: "hand",
      owned: true,
      notes: "Cleans out notches, dados and mortises, and squares up corners.",
      caps: [{ op: "chisel", accuracy: 3, speed: 1 }],
    },
    {
      id: "jigsaw",
      name: "Jigsaw",
      kind: "saw",
      owned: true,
      notes: "Curves, cutouts and inside corners.",
      caps: [
        { op: "curve-cut", maxDepth: inches(2), accuracy: 2, speed: 3 },
        { op: "crosscut", maxDepth: inches(2), accuracy: 1, speed: 2, maxBevel: 45 },
      ],
    },
    {
      id: "coping-saw",
      name: "Coping saw",
      kind: "saw",
      owned: true,
      notes: "Cheap hand saw for curves in thin stock.",
      caps: [{ op: "curve-cut", maxDepth: inches(1), accuracy: 2, speed: 1 }],
    },
    {
      id: "router",
      name: "Router",
      kind: "router",
      owned: true,
      assumed: true,
      notes: "Fixed or plunge base with 1/4\" and 1/2\" collets. Dados, grooves, rabbets, round-overs, chamfers and coves, using the bits below.",
      caps: [{ op: "rout", maxDepth: inches(3 / 4), accuracy: 3, speed: 3 }],
    },
    routerSet("router-bits-roundover", "round", "Round-over bits", [1 / 8, 3 / 16, 1 / 4, 3 / 8, 1 / 2]),
    routerSet("router-bits-chamfer", "chamfer", "45° chamfer bit", [1 / 2]),
    routerSet("router-bits-cove", "cove", "Cove bits", [1 / 4, 3 / 8, 1 / 2]),
    routerSet("router-bits-straight", "straight", "Straight bits", [1 / 4, 1 / 2, 3 / 4]),
    {
      id: "block-plane",
      name: "Block plane",
      kind: "hand",
      owned: true,
      notes: "Chamfers and trimming edges flush.",
      caps: [{ op: "plane", accuracy: 3, speed: 2 }],
    },
    {
      id: "rasp",
      name: "Rasp and file",
      kind: "hand",
      owned: true,
      notes: "Shapes curves and round-overs by hand.",
      caps: [{ op: "shape", accuracy: 2, speed: 1 }],
    },
    {
      id: "sandpaper",
      name: "Sandpaper and a sanding block",
      kind: "hand",
      owned: true,
      assumed: true,
      notes: "Assumed on hand. 120, 180 and 220 grit.",
      caps: [{ op: "sand", accuracy: 2, speed: 1 }],
    },
    { id: "dowel-jig", name: "Doweling jig", kind: "jig", owned: true, caps: [], notes: "Lines up dowel holes in both parts." },
    { id: "shelf-pin-jig", name: "Shelf-pin jig", kind: "jig", owned: true, caps: [], notes: "Drills matching rows of shelf-pin holes." },
    {
      id: "bit-spade-set",
      name: "Spade bit set (1/4\" to 1-1/2\")",
      kind: "bit",
      owned: true,
      caps: [],
      bit: { type: "spade", diameter: inches(1.5), length: inches(6) },
      notes: "Fast, rough holes over 1/2\".",
    },
    {
      id: "bit-forstner-set",
      name: "Forstner bit set (1/4\" to 2\")",
      kind: "bit",
      owned: true,
      caps: [],
      bit: { type: "forstner", diameter: inches(2), length: inches(3.5) },
      notes: "Clean, flat-bottomed holes and mortises.",
    },
    {
      id: "bit-countersink",
      name: "Countersink bit",
      kind: "bit",
      owned: true,
      caps: [],
      bit: { type: "countersink", diameter: inches(3 / 8), length: inches(2) },
    },
    ...shopMachines(),
  ];
  // "A bunch of drill bits": assumed a common 29-piece set, 1/16" to 1/2" by 64ths.
  for (let d = 4; d <= 32; d++) tools.push(twistBit(d, true));
  return tools;
}

/** Lathe, pottery, metal, upholstery and printing tools. All on by default; uncheck what you don't have. */
function shopMachines(): Tool[] {
  const t = (id: string, name: string, kind: ToolKind, caps: Capability[], notes?: string, owned = true): Tool => ({
    id,
    name,
    kind,
    owned,
    assumed: true,
    caps,
    ...(notes ? { notes } : {}),
  });
  return [
    t("lathe", 'Wood lathe (12" swing, 16" between centers)', "machine", [{ op: "turn", maxDepth: inches(12), maxLength: inches(16), accuracy: 3, speed: 2, needs: ["turning-tools"] }], "A home-shop midi lathe with a faceplate and a 4-jaw chuck."),
    t("turning-tools", "Turning tools: roughing gouge, spindle and bowl gouges, parting tool, skew", "hand", [], "Plus outside calipers for the sizing cuts."),
    t("calipers", "Outside calipers", "measure", []),
    t("lamp-auger", 'Lamp auger (3/8" × 18")', "bit", [{ op: "bore-long", maxDepth: inches(18), accuracy: 2, speed: 2, needs: ["lathe"] }], "Bores a cord hole down a turning, through the tailstock."),
    t("spinning-tools", "Metal spinning tools (for the lathe)", "hand", [{ op: "spin", maxDepth: inches(12), accuracy: 2, speed: 1, needs: ["lathe"] }], "Spoon and roller tools and a tool rest for spinning aluminum or copper over a wood chuck."),
    t("metal-lathe", "Metal lathe", "machine", [{ op: "metal-turn", maxDepth: inches(7), maxLength: inches(12), accuracy: 3, speed: 2 }], "For solid metal parts. Without one, the plan sends them to a machine shop.", false),
    t("wheel", "Pottery wheel", "machine", [{ op: "throw", maxDepth: inches(14), accuracy: 2, speed: 2, needs: ["pottery-tools"] }], "Pieces taller than 14\" are thrown in sections and joined."),
    t("pottery-tools", "Throwing tools: ribs, needle tool, cut-off wire, trimming tools, sponge", "hand", []),
    t("kiln", 'Kiln (cone 6, 17" wide × 18" deep)', "machine", [{ op: "fire", maxDepth: inches(17), maxLength: inches(18), accuracy: 2, speed: 1 }]),
    t("tube-bender", 'Tube bender (up to 1" tube, 2" to 4" dies)', "machine", [{ op: "bend-tube", maxDepth: inches(1), accuracy: 2, speed: 2 }], "Bends round steel and aluminum tube without kinking it."),
    t("tube-cutter", "Tube cutter and deburring tool", "hand", [{ op: "metal-cut", maxDepth: inches(1.25), accuracy: 3, speed: 2 }]),
    t("welder", "MIG welder", "machine", [], "Welds steel tube frames. Without one, the plan has a metal shop do the welds."),
    t("vacuum-press", "Vacuum bag press", "machine", [{ op: "bend-wood", accuracy: 3, speed: 2 }], "Presses veneer layers onto a one-piece form. Clamps and a two-piece form work too."),
    t("sewing-machine", "Sewing machine (walking foot)", "machine", [{ op: "sew", accuracy: 2, speed: 3 }], "A walking foot feeds thick fabric and leather evenly."),
    t("staple-gun", "Upholstery staple gun", "hand", [{ op: "upholster", accuracy: 2, speed: 3 }]),
    t("foam-knife", "Electric carving knife (for foam)", "hand", [{ op: "cut-foam", accuracy: 2, speed: 3 }]),
    t("leather-tools", "Leather tools: punch, edge beveler, rivet setter", "hand", [{ op: "leather", accuracy: 2, speed: 2 }]),
    t("printer-3d", "3D printer (Bambu Lab A1 mini, 180 mm bed)", "machine", [{ op: "print-3d", maxDepth: inches(180 / 25.4), maxLength: inches(180 / 25.4), accuracy: 3, speed: 2 }], "Prints throwing ribs and profile gauges. Longer ones print in pieces."),
  ];
}

export function ownedTools(tools: Tool[]): Tool[] {
  return tools.filter((t) => t.owned);
}

export function findTool(tools: Tool[], id: string): Tool | undefined {
  return tools.find((t) => t.id === id);
}

/** The owned twist bit closest to `diameter`, within 1/64". */
export function bitFor(tools: Tool[], diameter: Ticks): Tool | undefined {
  let best: Tool | undefined;
  for (const t of tools) {
    if (!t.owned || t.bit?.type !== "twist") continue;
    const d = Math.abs(t.bit.diameter - diameter);
    if (d <= 1 && (!best || d < Math.abs(best.bit!.diameter - diameter))) best = t;
  }
  return best;
}

/** The owned spade or Forstner set that covers a diameter (sets hold common sizes up to their largest). */
export function boringBitFor(tools: Tool[], diameter: Ticks): Tool | undefined {
  const sets = tools.filter((t) => t.owned && (t.bit?.type === "forstner" || t.bit?.type === "spade") && t.bit.diameter >= diameter);
  // Forstner first: cleaner holes.
  return sets.find((t) => t.bit!.type === "forstner") ?? sets[0];
}

const STORAGE_KEY = "furniture.tools.v1";
const DEFAULTS_KEY = "furniture.tools.defaults";
/** Bump to turn newly-default tools on once for libraries saved before. */
const DEFAULTS_VERSION = 3;
/** Tools that became "owned by default" in defaults version 2 (Nate: most common shop tools on). */
const ON_IN_V2 = ["pocket-jig", "straightedge", "clamps", "speed-square", "chisels", "jigsaw", "coping-saw", "router", "block-plane", "rasp", "dowel-jig", "shelf-pin-jig", "bit-spade-set", "bit-forstner-set", "bit-countersink"];

/** Version 3 (Nate: "add router as a tool"): the router and its bit sets. */
const ON_IN_V3 = ["router", "router-bits-roundover", "router-bits-chamfer", "router-bits-cove", "router-bits-straight"];

/** Turn on tools that became defaults since the library was saved (once). */
export function upgradeDefaults(tools: Tool[], from: number): Tool[] {
  if (from >= DEFAULTS_VERSION) return tools;
  const on = [...(from < 2 ? ON_IN_V2 : []), ...ON_IN_V3];
  return tools.map((t) => (on.includes(t.id) ? { ...t, owned: true } : t));
}

/**
 * Merge a saved tool list with the defaults: tools added in a newer version
 * appear (not owned unless they default to owned), and capabilities a newer
 * version knows about (like bevel limits) are filled in without touching
 * limits the person edited.
 */
export function mergeTools(saved: Tool[], defaults: Tool[] = defaultTools()): Tool[] {
  const ids = new Set(saved.map((t) => t.id));
  const byId = new Map(defaults.map((t) => [t.id, t]));
  const out = saved.map((t) => {
    const d = byId.get(t.id);
    if (!d) return t;
    const caps = t.caps.map((c) => {
      const dc = d.caps.find((x) => x.op === c.op);
      return dc?.maxBevel !== undefined && c.maxBevel === undefined ? { ...c, maxBevel: dc.maxBevel } : c;
    });
    for (const dc of d.caps) if (!caps.some((c) => c.op === dc.op)) caps.push(dc);
    // The router moved to its own section with its bits listed separately.
    if (t.id === "router" && t.kind !== d.kind) return { ...t, caps, kind: d.kind, name: d.name, notes: d.notes };
    return { ...t, caps, ...(d.routerBits && !t.routerBits ? { routerBits: d.routerBits } : {}) };
  });
  for (const d of defaults) if (!ids.has(d.id)) out.push(d);
  return out;
}

/** The tool library lives outside projects so every design shares it. */
export function loadTools(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Tool[] {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((t) => typeof t?.id === "string" && Array.isArray(t.caps))) {
        const from = Number(storage?.getItem(DEFAULTS_KEY) ?? 1) || 1;
        return upgradeDefaults(mergeTools(parsed), from);
      }
    }
  } catch {
    /* fall through to defaults */
  }
  return defaultTools();
}

export function saveTools(tools: Tool[], storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  storage?.setItem(STORAGE_KEY, JSON.stringify(tools));
  storage?.setItem(DEFAULTS_KEY, String(DEFAULTS_VERSION));
}
