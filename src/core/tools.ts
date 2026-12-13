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
  | "pocket-hole"; // drill pocket holes; needs a jig and a drill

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
  bit?: { type: "twist" | "spade" | "forstner" | "countersink"; diameter: Ticks; length: Ticks };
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
        { op: "crosscut", maxDepth: inches(2 + 7 / 16), accuracy: 2, speed: 3, flipToDeepen: true },
        { op: "rip", maxDepth: inches(2 + 7 / 16), accuracy: 2, speed: 3, flipToDeepen: true },
        { op: "sheet-cut", maxDepth: inches(2 + 7 / 16), accuracy: 2, speed: 3 },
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
        { op: "crosscut", maxDepth: inches(4), accuracy: 3, speed: 1, flipToDeepen: true },
        { op: "rip", maxDepth: inches(4), accuracy: 3, speed: 1, flipToDeepen: true },
        { op: "sheet-cut", maxDepth: inches(1), accuracy: 2, speed: 1 },
      ],
    },
    {
      id: "recip-saw",
      name: "Reciprocating saw",
      kind: "saw",
      owned: true,
      notes: "Fast but rough. Used only when a cut can be rough, or for metal with a metal blade.",
      caps: [
        { op: "crosscut", maxDepth: inches(6), accuracy: 1, speed: 3 },
        { op: "rough-cut", maxDepth: inches(6), accuracy: 1, speed: 3 },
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
    { id: "chisels", name: "Chisel set", kind: "hand", owned: false, caps: [] },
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

const STORAGE_KEY = "furnature.tools.v1";

/** The tool library lives outside projects so every design shares it. */
export function loadTools(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Tool[] {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((t) => typeof t?.id === "string" && Array.isArray(t.caps)))
        return parsed;
    }
  } catch {
    /* fall through to defaults */
  }
  return defaultTools();
}

export function saveTools(tools: Tool[], storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  storage?.setItem(STORAGE_KEY, JSON.stringify(tools));
}
