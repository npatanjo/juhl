/**
 * Example designs, so there's something to look at on first launch.
 */
import { quarterTurn, type Mat3 } from "./core/geometry";
import { jointGeometry, recommendCount, recommendScrew } from "./core/joints";
import { emptyProject, makePart, newId, type JointType, type Part, type Project } from "./core/model";
import { inches } from "./core/units";

const STAND_UP: Mat3 = quarterTurn(2); // length vertical, thickness along X
/** Length vertical, width along X, thickness along Z (a panel facing you). */
const PANEL: Mat3 = [0, 0, 1, 1, 0, 0, 0, 1, 0];

function join(p: Project, a: Part, b: Part, type: JointType = "screw") {
  const g = jointGeometry(a, b);
  if (!g) throw new Error(`example parts ${a.name} and ${b.name} don't touch`);
  p.joints.push({
    id: newId("joint"),
    type,
    a: a.id,
    b: b.id,
    screwId: recommendScrew(g, type).id,
    count: recommendCount(g),
    modifiesParts: false,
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

export const EXAMPLES: { name: string; make: () => Project }[] = [
  { name: "Pine bookshelf", make: bookshelf },
  { name: "2x4 bench", make: bench },
];
