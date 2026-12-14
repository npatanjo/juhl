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
  | "sand"; // smooth, ease edges

/** 1 = rough, 2 = good (most furniture), 3 = fine (visible joinery). */
export type Accuracy = 1 | 2 | 3;

export interface Capability {
  op: Operation;
  /** Deepest cut or hole in one pass. */
  maxDepth?: Ticks;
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

export type ToolKind = "saw" | "drill" | "driver" | "bit" | "jig" | "clamp" | "hand" | "measure";

export interface Tool {
  id: string;
  name: string;
  kind: ToolKind;
  owned: boolean;
  caps: Capability[];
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
    // Accessories (not owned yet; turning them on unlocks joints and better cuts)
    {
      id: "pocket-jig",
      name: "Pocket hole jig",
      kind: "jig",
      owned: false,
      caps: [{ op: "pocket-hole", accuracy: 2, speed: 3, needs: ["drill"] }],
    },
    {
      id: "straightedge",
      name: "Straightedge guide / track",
      kind: "jig",
      owned: false,
      notes: "Without one, the plan uses the factory edge of a sheet as a guide.",
      caps: [],
    },
    { id: "clamps", name: "Clamps", kind: "clamp", owned: false, caps: [] },
    { id: "speed-square", name: "Speed square", kind: "measure", owned: false, caps: [] },
    { id: "tape", name: "Tape measure", kind: "measure", owned: true, assumed: true, caps: [] },
    {
      id: "chisels",
      name: "Chisel set",
      kind: "hand",
      owned: false,
      notes: "Cleans out notches, dados and mortises, and squares up corners.",
      caps: [{ op: "chisel", accuracy: 3, speed: 1 }],
    },
    {
      id: "jigsaw",
      name: "Jigsaw",
      kind: "saw",
      owned: false,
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
      owned: false,
      notes: "Cheap hand saw for curves in thin stock.",
      caps: [{ op: "curve-cut", maxDepth: inches(1), accuracy: 2, speed: 1 }],
    },
    {
      id: "router",
      name: "Router with straight, chamfer and round-over bits",
      kind: "saw",
      owned: false,
      notes: "Dados, grooves, rabbets and edge profiles.",
      caps: [{ op: "rout", maxDepth: inches(3 / 4), accuracy: 3, speed: 3 }],
    },
    {
      id: "block-plane",
      name: "Block plane",
      kind: "hand",
      owned: false,
      notes: "Chamfers and trimming edges flush.",
      caps: [{ op: "plane", accuracy: 3, speed: 2 }],
    },
    {
      id: "rasp",
      name: "Rasp and file",
      kind: "hand",
      owned: false,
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
    { id: "dowel-jig", name: "Doweling jig", kind: "jig", owned: false, caps: [], notes: "Lines up dowel holes in both parts." },
    { id: "shelf-pin-jig", name: "Shelf-pin jig", kind: "jig", owned: false, caps: [], notes: "Drills matching rows of shelf-pin holes." },
    {
      id: "bit-spade-set",
      name: "Spade bit set (1/4\" to 1-1/2\")",
      kind: "bit",
      owned: false,
      caps: [],
      bit: { type: "spade", diameter: inches(1.5), length: inches(6) },
      notes: "Fast, rough holes over 1/2\".",
    },
    {
      id: "bit-forstner-set",
      name: "Forstner bit set (1/4\" to 2\")",
      kind: "bit",
      owned: false,
      caps: [],
      bit: { type: "forstner", diameter: inches(2), length: inches(3.5) },
      notes: "Clean, flat-bottomed holes and mortises.",
    },
    {
      id: "bit-countersink",
      name: "Countersink bit",
      kind: "bit",
      owned: false,
      caps: [],
      bit: { type: "countersink", diameter: inches(3 / 8), length: inches(2) },
    },
  ];
  // "A bunch of drill bits": assumed a common 29-piece set, 1/16" to 1/2" by 64ths.
  for (let d = 4; d <= 32; d++) tools.push(twistBit(d, true));
  return tools;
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

const STORAGE_KEY = "furnature.tools.v1";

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
    return { ...t, caps };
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
      if (Array.isArray(parsed) && parsed.every((t) => typeof t?.id === "string" && Array.isArray(t.caps)))
        return mergeTools(parsed);
    }
  } catch {
    /* fall through to defaults */
  }
  return defaultTools();
}

export function saveTools(tools: Tool[], storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  storage?.setItem(STORAGE_KEY, JSON.stringify(tools));
}
