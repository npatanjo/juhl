import { isMetal, jointGeometry, miterCut, overlapBox, shapedPart, tenonGeometry } from "../core/joints";
import { isMade, type JointType, type Part } from "../core/model";
import { formatLength, inches } from "../core/units";

export interface JoinOption {
  type: JointType;
  label: string;
  title: string;
  primary?: boolean;
}

export interface JoinChoices {
  /** How the two parts sit: overlapping (cut a joint), touching (fasten), or apart. */
  kind: "overlap" | "touch" | "apart";
  options: JoinOption[];
  /** A short warning when the usual fasteners won't reach. */
  note?: string;
}

/** The joints that make sense for two parts, best first. */
export function joinChoices(a: Part, b: Part): JoinChoices {
  const overlap = overlapBox(a, b);
  // A part cut to fit another (or a turned one) overlaps it by box but meets it face to face.
  const fitted = !!overlap && (shapedPart(a) || shapedPart(b)) && !!(jointGeometry(a, b) ?? jointGeometry(b, a));
  if (overlap && !fitted) {
    const options: JoinOption[] = [
      { type: "housing", label: "Housed", title: "Cut a dado, rabbet, notch or mortise in the bigger part to fit the other", primary: true },
      { type: "half-lap", label: "Half-lap", title: "Cut both parts halfway so they lock together flush" },
    ];
    if (miterCut(a, b, overlap, "") && miterCut(b, a, overlap, ""))
      options.push({ type: "miter", label: "Miter", title: "Cut both ends at an angle so the corner shows no end grain" });
    return { kind: "overlap", options };
  }
  const g = jointGeometry(a, b) ?? jointGeometry(b, a);
  if (!g) return { kind: "apart", options: [] };
  const probe = (x: Part, y: Part) =>
    !!tenonGeometry(x, y, { id: "", type: "mortise-tenon", a: x.id, b: y.id, screwId: "", count: 0, modifiesParts: true });
  // Metal to metal: welded.
  if (isMetal(a) && isMetal(b))
    return { kind: "touch", options: [{ type: "weld", label: "Weld", title: "Weld the two metal parts together", primary: true }] };
  const options: JoinOption[] = [];
  if (probe(a, b) || probe(b, a))
    options.push({ type: "mortise-tenon", label: "Mortise & tenon", title: "A tenon on the end of one part fits a mortise in the other" });
  const reach = Math.min(g.throughDepth, g.biteDepth);
  options.push(
    { type: "screw", label: "Screws", title: "Screw through the thinner part", primary: reach <= inches(3) },
    { type: "pocket-screw", label: "Pocket screws", title: "Angled screws from hidden pockets" },
    { type: "dowel", label: "Dowels", title: "Glued dowels, nothing shows" },
    { type: "glue", label: "Glue", title: "Glue only" },
  );
  if (!isMade(a) && !isMade(b)) options.push({ type: "hinge", label: "Hinges", title: "Hang the first part on the second, like a door on a cabinet side" });
  return {
    kind: "touch",
    options,
    note: reach > inches(3) ? `They meet through ${formatLength(reach)} of wood, too far for a screw. Try dowels or glue.` : undefined,
  };
}
