/**
 * Example designs, so there's something to look at on first launch.
 */
import { apply, mul, quarterTurn, type Mat3, type Vec3 } from "./core/geometry";
import { jointGeometry, recommendCount, recommendScrew } from "./core/joints";
import { emptyProject, makePart, newId, type JointType, type Part, type Project } from "./core/model";
import { inches } from "./core/units";

const STAND_UP: Mat3 = quarterTurn(2); // length vertical, thickness along X
/** Length vertical, width along X, thickness along Z (a panel facing you). */
const PANEL: Mat3 = [0, 0, 1, 1, 0, 0, 0, 1, 0];

/** The quarter-turn orientation that sends the part's local axes where asked. */
function orient(want: [Vec3, Vec3][]): Mat3 | null {
  for (let a = 0; a < 4; a++)
    for (let b = 0; b < 4; b++)
      for (let c = 0; c < 4; c++) {
        const m = mul(quarterTurn(1, c), mul(quarterTurn(0, b), quarterTurn(2, a)));
        if (want.every(([l, w]) => apply(m, l).every((x, i) => x === w[i]))) return m;
      }
  return null;
}

function join(p: Project, a: Part, b: Part, type: JointType = "screw", glue = false) {
  const g = jointGeometry(a, b);
  if (!g) throw new Error(`example parts ${a.name} and ${b.name} don't touch`);
  p.joints.push({
    id: newId("joint"),
    type,
    a: a.id,
    b: b.id,
    screwId: recommendScrew(g, type).id,
    count: type === "glue" ? 0 : recommendCount(g, type),
    modifiesParts: false,
    ...(glue ? { glue: true } : {}),
  });
}

export function bookshelf(): Project {
  const p = emptyProject("Pine bookshelf");
  const H = inches(36);
  const inner = inches(30);
  const t = inches(0.75);
  const back = inches(7 / 32); // the back panel sits behind everything, at the smallest z
  const left = makePart("board-1x10", { name: "Side", length: H, rot: STAND_UP, pos: [0, 0, back] });
  const right = makePart("board-1x10", { name: "Side", length: H, rot: STAND_UP, pos: [t + inner, 0, back] });
  const shelves = [inches(2), inches(17), H - t].map((y, i) =>
    makePart("board-1x10", {
      name: i === 0 ? "Bottom shelf" : i === 2 ? "Top" : "Shelf",
      length: inner,
      pos: [t, y, back],
    }),
  );
  const backPanel = makePart("sheet-ply-1/4", {
    name: "Back",
    speciesId: "pine-ply",
    length: H,
    width: inner + 2 * t,
    rot: PANEL,
    pos: [0, 0, 0],
  });
  p.parts.push(left, right, ...shelves, backPanel);
  for (const s of shelves) {
    join(p, left, s);
    join(p, right, s);
  }
  join(p, backPanel, left);
  join(p, backPanel, right);
  return p;
}

export function bench(): Project {
  const p = emptyProject("2x4 bench");
  const legH = inches(16.5);
  const len = inches(36);
  const depth = inches(11.25);
  const legs: Part[] = [];
  for (const x of [inches(3), len - inches(3) - inches(1.5)])
    for (const z of [0, depth - inches(3.5)])
      legs.push(makePart("board-2x4", { name: "Leg", length: legH, rot: STAND_UP, pos: [x, 0, z] }));
  const top = makePart("board-2x12", { name: "Top", speciesId: "douglas-fir", length: len, width: depth, pos: [0, legH, 0] });
  p.parts.push(...legs, top);
  for (const l of legs) join(p, top, l);
  return p;
}

/** A red oak side table: tapered legs, arched aprons, a glued-up top with eased edges. */
export function sideTable(): Project {
  const p = emptyProject("Oak side table");
  const H = inches(24);
  const S = inches(18); // leg footprint
  const leg = inches(1.75);
  const t = inches(0.75);
  const inset = inches(0.25);
  const apronW = inches(3.5);
  const finishId = "danish-oil";
  const speciesId = "red-oak";
  const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
  const neg = (v: Vec3): Vec3 => v.map((x) => -x) as Vec3;

  // Legs stand up (length along Y) with Face 1 and Edge 1 facing in, so all four are the same part.
  const legFeatures = () => [
    { id: newId("cut"), type: "taper" as const, side: "face1" as const, from: 0, to: inches(19), depthFrom: inches(0.5), depthTo: 0 },
    { id: newId("cut"), type: "taper" as const, side: "edge1" as const, from: 0, to: inches(19), depthFrom: inches(0.5), depthTo: 0 },
  ];
  const legs = (
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ] as const
  ).map(([i, k]) => {
    const inX = i ? neg(X) : X;
    const inZ = k ? neg(Z) : Z;
    return makePart("board-8/4x4", {
      name: "Leg",
      speciesId,
      finishId,
      length: H - t,
      width: leg,
      // Face 1 and Edge 1 face in; at two of the corners they trade places.
      rot:
        orient([
          [X, Y],
          [Y, inX],
          [neg(Z), inZ],
        ]) ??
        orient([
          [X, Y],
          [Y, inZ],
          [neg(Z), inX],
        ])!,
      pos: [i ? S - leg : 0, 0, k ? S - leg : 0],
      features: legFeatures(),
    });
  });

  // Aprons stand on edge with Edge 1 down, and an arch cut into it.
  const span = S - 2 * leg;
  const arch = () => [{ id: newId("cut"), type: "arc" as const, side: "edge1" as const, from: inches(3), to: span - inches(3), rise: inches(0.75) }];
  const apronY = H - t - apronW;
  const apron = (along: Vec3, pos: Vec3) =>
    makePart("board-1x4", {
      name: "Apron",
      speciesId,
      finishId,
      length: span,
      rot: orient([
        [X, along],
        [Z, Y],
      ])!,
      pos,
      features: arch(),
    });
  const front = apron(X, [leg, apronY, inset]);
  const back = apron(X, [leg, apronY, S - inset - t]);
  const left = apron(Z, [inset, apronY, leg]);
  const right = apron(Z, [S - inset - t, apronY, leg]);

  // Top: two boards edge-glued, ends and outside edges eased.
  const over = inches(1);
  const half = (S + 2 * over) / 2;
  const ease = () => [{ id: newId("cut"), type: "edge-profile" as const, profile: "round" as const, size: inches(1 / 8), edges: ["face1-edge1" as const, "face1-end1" as const, "face1-end2" as const] }];
  const topFront = makePart("board-1x12", {
    name: "Top board",
    speciesId,
    finishId,
    length: S + 2 * over,
    width: half,
    pos: [-over, H - t, -over],
    features: ease(),
  });
  // The back board is the same part turned around, so Edge 1 is on the outside.
  const topBack = makePart("board-1x12", {
    name: "Top board",
    speciesId,
    finishId,
    length: S + 2 * over,
    width: half,
    rot: quarterTurn(1, 2),
    pos: [-over, H - t, -over + half],
    features: ease(),
  });

  p.parts.push(...legs, front, back, left, right, topFront, topBack);
  const [fl, fr, bl, br] = legs;
  join(p, front, fl, "dowel", true);
  join(p, front, fr, "dowel", true);
  join(p, back, bl, "dowel", true);
  join(p, back, br, "dowel", true);
  join(p, left, fl, "dowel", true);
  join(p, left, bl, "dowel", true);
  join(p, right, fr, "dowel", true);
  join(p, right, br, "dowel", true);
  join(p, topFront, topBack, "glue");
  join(p, topFront, front);
  join(p, topBack, back);
  return p;
}

export const EXAMPLES: { name: string; make: () => Project }[] = [
  { name: "Pine bookshelf", make: bookshelf },
  { name: "2x4 bench", make: bench },
  { name: "Oak side table", make: sideTable },
];
