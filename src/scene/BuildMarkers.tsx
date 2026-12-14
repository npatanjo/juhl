/**
 * Small markers on the parts the last buildability check flagged. A marker
 * stays until you close the check or change that part.
 */
import { Html } from "@react-three/drei";
import { LEVEL_NAME, type BuildIssue } from "../core/buildability";
import { partWorldBox } from "../core/model";
import { toInches } from "../core/units";
import { useStore } from "../store";

export function BuildMarkers() {
  const check = useStore((s) => s.buildCheck);
  const parts = useStore((s) => s.project.parts);
  if (!check || !check.issues.length) return null;
  const byPart = new Map<string, BuildIssue[]>();
  for (const i of check.issues) for (const id of i.parts) byPart.set(id, [...(byPart.get(id) ?? []), i]);
  return (
    <>
      {parts.map((p) => {
        const list = byPart.get(p.id);
        // Changed since the check: its marker goes.
        if (!list || p.hidden || check.parts.get(p.id) !== p) return null;
        const b = partWorldBox(p);
        const at: [number, number, number] = [toInches((b.min[0] + b.max[0]) / 2), toInches(b.max[1]), toInches((b.min[2] + b.max[2]) / 2)];
        const worst = list[0].level;
        return (
          <Html key={p.id} position={at} center zIndexRange={[25, 15]} style={{ transform: "translateY(-14px)" }}>
            <button
              className={`build-marker lvl-${worst}`}
              title={list.map((i) => `${LEVEL_NAME[i.level]}: ${i.text}`).join("\n")}
              onClick={() => useStore.setState({ selection: [p.id], buildOpen: true })}
            >
              !
            </button>
          </Html>
        );
      })}
    </>
  );
}
