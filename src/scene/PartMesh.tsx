import { Edges } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { forwardRef, useMemo } from "react";
import * as THREE from "three";
import { getStock } from "../core/catalog";
import { localSize, partSize, type Part } from "../core/model";
import { getSpecies } from "../core/species";
import { toInches } from "../core/units";
import { END_TEX_INCHES, FACE_TEX_INCHES, hashString, woodTexture } from "./woodTextures";

/**
 * A box with UVs in real inches, so grain is the same scale on every part and
 * runs along the part's length. Material groups: 0/1 = ends (±x),
 * 2/3 = faces (±y), 4/5 = edges (±z).
 */
function partGeometry(L: number, T: number, W: number, seed: number, plyEdges: boolean): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(L, T, W);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const offU = (seed % 997) / 97;
  const offV = (seed % 389) / 53;
  const [fu, fv] = FACE_TEX_INCHES;
  for (let face = 0; face < 6; face++) {
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      const x = pos.getX(i) + L / 2;
      const y = pos.getY(i) + T / 2;
      const z = pos.getZ(i) + W / 2;
      let u = 0,
        v = 0;
      if (face === 2 || face === 3) {
        u = x / fu + offU;
        v = z / fv + offV;
      } else if (face === 4 || face === 5) {
        if (plyEdges) {
          u = x / fu;
          v = y / T;
        } else {
          u = x / fu + offU;
          v = y / fv + offV * 0.37;
        }
      } else {
        if (plyEdges) {
          u = z / fu;
          v = y / T;
        } else {
          u = z / END_TEX_INCHES + offU;
          v = y / END_TEX_INCHES;
        }
      }
      uv.setXY(i, u, v);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

interface Props {
  part: Part;
  selected: boolean;
  primary: boolean;
  dimmed?: boolean;
  onSelect: (e: ThreeEvent<MouseEvent>) => void;
}

export const PartMesh = forwardRef<THREE.Group, Props>(function PartMesh({ part, selected, dimmed, onSelect }, ref) {
  const stock = getStock(part.stockId);
  const [L, T, W] = localSize(part, stock).map(toInches);
  const species = getSpecies(part.speciesId);
  const plyEdges = stock.speciesGroup === "plywood";
  const seed = useMemo(() => hashString(part.id), [part.id]);
  const geo = useMemo(() => partGeometry(L, T, W, seed, plyEdges), [L, T, W, seed, plyEdges]);

  const materials = useMemo(() => {
    const mk = (map: THREE.Texture) =>
      new THREE.MeshStandardMaterial({
        map,
        roughness: 0.78,
        metalness: 0,
        transparent: !!dimmed,
        opacity: dimmed ? 0.35 : 1,
        emissive: new THREE.Color(selected ? "#ff8a00" : "#000000"),
        emissiveIntensity: selected ? 0.12 : 0,
      });
    const face = mk(woodTexture(species.id, "face"));
    const end = mk(woodTexture(species.id, plyEdges ? "ply" : "end"));
    const edge = plyEdges ? mk(woodTexture(species.id, "ply")) : face;
    return [end, end, face, face, edge, edge];
  }, [species.id, plyEdges, selected, dimmed]);

  // Orientation matrix -> rotation, and bounding-box corner -> center position.
  const { position, quaternion } = useMemo(() => {
    const m = part.rot;
    const m4 = new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
    const q = new THREE.Quaternion().setFromRotationMatrix(m4);
    const s = partSize(part).map(toInches);
    const p = new THREE.Vector3(
      toInches(part.pos[0]) + s[0] / 2,
      toInches(part.pos[1]) + s[1] / 2,
      toInches(part.pos[2]) + s[2] / 2,
    );
    return { position: p, quaternion: q };
  }, [part]);

  return (
    <group ref={ref} position={position} userData={{ partId: part.id }}>
      <mesh
        geometry={geo}
        material={materials}
        quaternion={quaternion}
        castShadow
        receiveShadow
        onClick={onSelect}
        userData={{ partId: part.id }}
      >
        <Edges threshold={15} color={selected ? "#ff7a00" : "#5a3d22"} lineWidth={selected ? 2 : 1} />
      </mesh>
    </group>
  );
});
