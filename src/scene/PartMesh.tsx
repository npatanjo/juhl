import { Edges } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { VIEW_COLORS } from "../ui/theme";
import { getStock } from "../core/catalog";
import { faceFrame, type Dims, type FaceId, type Feature } from "../core/features";
import { findFinish } from "../core/finishes";
import { findGlaze, findMaterial, type Material } from "../core/materials";
import { localSize, meshKey, partSize, type Part } from "../core/model";
import { featuresKey } from "../core/features";
import { hasMeshData, onShapesReady, partMeshData, removedMeshData, type MeshData } from "../core/shape";
import { getSpecies } from "../core/species";
import { toInches } from "../core/units";
import { useStore } from "../store";
import { requestFineMesh } from "./fineMesh";
import { pointHover } from "./PointTools";
import { BUMP, materialTexture, metalEnvironment } from "./materialTextures";
import { END_TEX_INCHES, FACE_TEX_INCHES, hashString, woodTexture } from "./woodTextures";

const NO_RAYCAST = () => {};

/** True once the CSG engine has loaded (cut parts are boxes until then). */
export function useShapesReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => onShapesReady(() => setReady(true)), []);
  return ready;
}

/**
 * A box with UVs in real inches, so grain is the same scale on every part and
 * runs along the part's length. Material groups: 0/1 = ends (±x),
 * 2/3 = faces (±y), 4/5 = edges (±z).
 */
function boxGeometry(L: number, T: number, W: number, seed: number, plyEdges: boolean): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(L, T, W);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let face = 0; face < 6; face++) {
    const kind = face < 2 ? 0 : face < 4 ? 1 : 2;
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      const [u, v] = uvFor(kind, pos.getX(i) + L / 2, pos.getY(i) + T / 2, pos.getZ(i) + W / 2, T, seed, plyEdges);
      uv.setXY(i, u, v);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** Texture coordinates from a point in the part (inches from its corner), by which way the surface faces. */
function uvFor(kind: number, x: number, y: number, z: number, T: number, seed: number, plyEdges: boolean): [number, number] {
  const offU = (seed % 997) / 97;
  const offV = (seed % 389) / 53;
  const [fu, fv] = FACE_TEX_INCHES;
  if (kind === 1) return [x / fu + offU, z / fv + offV];
  if (kind === 2) return plyEdges ? [x / fu, y / T] : [x / fu + offU, y / fv + offV * 0.37];
  return plyEdges ? [z / fu, y / T] : [z / END_TEX_INCHES + offU, y / END_TEX_INCHES];
}

/** Mesh data from the CSG engine, centered like BoxGeometry, with grain-aligned UVs and material groups. */
function csgGeometry(m: MeshData, d: Dims, seed: number, plyEdges: boolean): THREE.BufferGeometry {
  const [L, T, W] = d;
  const n = m.triangles * 3;
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
    pos[i * 3] = x - L / 2;
    pos[i * 3 + 1] = y - T / 2;
    pos[i * 3 + 2] = z - W / 2;
    const [u, v] = uvFor(m.kind[Math.floor(i / 3)], x, y, z, T, seed, plyEdges);
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(m.normals.slice(), 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  // Triangles are sorted by kind: ends, faces, edges -> material 0, 2, 4.
  let start = 0;
  for (const kind of [0, 1, 2]) {
    let count = 0;
    while (start + count < m.triangles && m.kind[start + count] === kind) count++;
    if (count) geo.addGroup(start * 3, count * 3, kind * 2);
    start += count;
  }
  geo.computeBoundingSphere();
  return geo;
}

function removedGeometry(m: MeshData, d: Dims): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos = m.positions.slice();
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] -= d[0] / 2;
    pos[i + 1] -= d[1] / 2;
    pos[i + 2] -= d[2] / 2;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(m.normals.slice(), 3));
  return geo;
}

interface Props {
  part: Part;
  /** Own features plus cuts made by joints. */
  features: Feature[];
  selected: boolean;
  primary: boolean;
  /** The part a drag just snapped to: its edges light up. */
  snapped?: boolean;
  xray?: boolean;
  render?: boolean;
  /** Cuts to show as orange "removed material". */
  highlight?: Feature[];
  /** A face to tint (picked or hovered in the panel). */
  face?: FaceId | null;
  onSelect: (id: string, e: ThreeEvent<MouseEvent>) => void;
  /** Pressed: the start of dragging the part or a face of it (see DirectDrag). */
  onGrab?: (id: string, e: ThreeEvent<PointerEvent>) => void;
  /** Right-clicked: the part's menu. */
  onMenu?: (id: string, e: ThreeEvent<MouseEvent>) => void;
}

/** A board's own shade: within a few percent of the species color, slightly warmer or cooler. */
function boardTone(seed: number): THREE.Color {
  const a = ((seed >>> 3) % 1000) / 1000;
  const b = ((seed >>> 13) % 1000) / 1000;
  const light = 0.95 + a * 0.07;
  const warm = (b - 0.5) * 0.04;
  return new THREE.Color(light * (1 + warm), light, light * (1 - warm));
}

/** The part's orientation as a three.js quaternion (inside its frame). */
export function rotQuaternion(part: Part): THREE.Quaternion {
  const m = part.rot;
  const m4 = new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(m4);
}

export function frameQuaternion(part: Part): THREE.Quaternion {
  const f = part.frame;
  return f ? new THREE.Quaternion(f[0], f[1], f[2], f[3]) : new THREE.Quaternion();
}

/** Center of the part's box inside its frame, in inches. */
export function baseCenter(part: Part): THREE.Vector3 {
  const s = partSize(part).map(toInches);
  return new THREE.Vector3(toInches(part.pos[0]) + s[0] / 2, toInches(part.pos[1]) + s[1] / 2, toInches(part.pos[2]) + s[2] / 2);
}

/**
 * One part. The outer group carries the part's frame (any angle), the inner
 * group sits at the part's center inside that frame (the move handles attach
 * to it), and the mesh carries the 90° orientation.
 */
export const PartMesh = memo(function PartMesh({ part, features, selected, snapped, xray, render, highlight, face, onSelect, onGrab, onMenu }: Props) {
  const stock = getStock(part.stockId);
  const dims = localSize(part, stock);
  const [L, T, W] = dims.map(toInches);
  const species = getSpecies(part.speciesId);
  const finish = findFinish(part.finishId);
  const form = part.form;
  const material = findMaterial(part.materialId);
  // Bent wood is a lamination: its edges show the layers like plywood.
  const plyEdges = (!form && stock.speciesGroup === "plywood") || (form?.kind === "bent" && !material);
  const seed = useMemo(() => hashString(part.id), [part.id]);
  const ready = useShapesReady();
  const key = meshKey(dims, features, form);
  // While a profile or curve is being dragged, the shape rebuilds at lower
  // detail so it follows the pointer; it sharpens up when the drag ends.
  const dragging = useStore((s) => s.dragging);
  const settled = useRef(key);
  const draft = !!form && dragging && key !== settled.current;
  if (!dragging) settled.current = key;

  // Curved parts at rest get a finer mesh for looking at. It's built in the
  // background (it can take a moment), and the regular one shows until then.
  const [fineKey, setFineKey] = useState<string | null>(null);
  const wantFine = !!form && ready && !draft;
  const fine = wantFine && (fineKey === key || hasMeshData(key, "view"));
  useEffect(() => {
    if (!wantFine || fine) return;
    let cancelled = false;
    // A short wait first, so a quick run of edits only builds the last one.
    const t = window.setTimeout(() => {
      void requestFineMesh(part.id, key, dims, features, form).then((ok) => {
        if (ok && !cancelled) setFineKey(key);
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wantFine, fine]);

  const geo = useMemo(() => {
    if ((features.length || form) && ready) {
      const data = partMeshData(key, dims, features, [], form, draft ? "draft" : fine ? "view" : "full");
      if (data) return csgGeometry(data, [L, T, W], seed, plyEdges);
    }
    return boxGeometry(L, T, W, seed, plyEdges);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, seed, plyEdges, ready, draft, fine]);
  useEffect(() => () => geo.dispose(), [geo]);
  // Outlines come from the regular mesh: the creases are the same, and finding them on the fine one takes a while.
  // (Same object before and after the fine mesh arrives, so they're only found once.)
  const edgeGeo = useMemo(() => {
    if (!form || !ready) return undefined;
    const data = partMeshData(key, dims, features, [], form);
    return data ? removedGeometry(data, [L, T, W]) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);
  useEffect(() => () => edgeGeo?.dispose(), [edgeGeo]);

  const hKey = highlight?.length ? featuresKey(highlight) : "";
  const removed = useMemo(() => {
    if (!hKey || !ready) return null;
    const data = removedMeshData(`${meshKey(dims, highlight!, form)}`, dims, highlight!, form);
    return data ? removedGeometry(data, [L, T, W]) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hKey, ready, L, T, W, form]);

  const sectioned = useStore((s) => !!s.section);
  const edgeColor = VIEW_COLORS[useStore((s) => s.theme)];
  const gl = useThree((s) => s.gl);
  const redraw = useThree((s) => s.invalidate);
  // A new mesh (the finer one arriving, say) casts a new shadow.
  useEffect(() => {
    gl.shadowMap.needsUpdate = true;
    redraw();
  }, [geo, gl, redraw]);
  const glaze = form?.kind === "turned" ? form.glaze : undefined;
  const materials = useMemo(() => {
    if (material) {
      const mat = madeMaterial(material, glaze, gl, { selected, render, xray, sectioned, seed });
      return [mat, mat, mat, mat, mat, mat];
    }
    const mk = (map: THREE.Texture | null) => {
      const mat = new THREE.MeshStandardMaterial({
        map,
        // With a section cut open, show the inside faces instead of a hollow shell.
        side: sectioned ? THREE.DoubleSide : THREE.FrontSide,
        roughness: finish?.roughness ?? 0.78,
        metalness: 0,
        transparent: !!xray,
        opacity: xray ? 0.3 : 1,
        depthWrite: !xray,
        emissive: new THREE.Color(selected && !render ? "#e0772e" : "#000000"),
        emissiveIntensity: selected && !render ? 0.14 : 0,
      });
      // No two boards are quite the same color: a small, steady shift per part.
      mat.color = boardTone(seed);
      if (finish?.tint) mat.color.multiply(new THREE.Color(finish.tint));
      if (finish?.paint) {
        mat.map = null;
        mat.color = new THREE.Color(finish.paint);
      }
      return mat;
    };
    if (!render) {
      // While modeling: plain, flat tones (no grain), like a modeling app. End grain reads a
      // shade darker so the board's direction is still clear. Textures come back in render.
      const flatMat = (shade: number) => {
        const mat = mk(null);
        mat.color = new THREE.Color(finish?.paint ?? species.color).multiplyScalar(shade);
        if (finish?.tint && !finish.paint) mat.color.multiply(new THREE.Color(finish.tint));
        if (!finish?.paint) mat.color.multiply(boardTone(seed));
        mat.roughness = 0.9;
        return mat;
      };
      const faceMat = flatMat(1);
      const end = flatMat(plyEdges ? 0.9 : 0.82);
      const edge = plyEdges ? end : faceMat;
      return [end, end, faceMat, faceMat, edge, edge];
    }
    const faceMat = mk(woodTexture(species.id, "face"));
    const end = mk(woodTexture(species.id, plyEdges ? "ply" : "end"));
    const edge = plyEdges ? mk(woodTexture(species.id, "ply")) : faceMat;
    return [end, end, faceMat, faceMat, edge, edge];
  }, [species.id, species.color, plyEdges, selected, xray, render, finish, sectioned, seed, material, glaze, gl]);
  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials]);

  // A soft glow under the pointer, so you can see what a click will pick.
  const [hovered, setHovered] = useState(false);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (render || selected) return;
    for (const m of new Set(materials)) {
      m.emissive.set(hovered ? "#e0772e" : "#000000");
      m.emissiveIntensity = hovered ? 0.07 : 0;
    }
    invalidate();
  }, [hovered, materials, render, selected, invalidate]);

  const frameQ = useMemo(() => frameQuaternion(part), [part.frame]);
  const position = useMemo(() => baseCenter(part), [part]);
  const quaternion = useMemo(() => rotQuaternion(part), [part.rot]);

  return (
    <group quaternion={frameQ}>
      <group position={position} userData={{ partId: part.id }}>
        <mesh
          geometry={geo}
          material={materials}
          quaternion={quaternion}
          castShadow
          receiveShadow
          // Nothing can be picked mid-drag, so skip hit-testing a curved part's thousands of triangles on every pointer move.
          raycast={dragging ? NO_RAYCAST : THREE.Mesh.prototype.raycast}
          onClick={(e) => onSelect(part.id, e)}
          onPointerDown={onGrab ? (e) => onGrab(part.id, e) : undefined}
          onContextMenu={onMenu ? (e) => onMenu(part.id, e) : undefined}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
            // A selected part can be dragged to move it.
            if (selected && !render && !pointHover.on) document.body.style.cursor = "move";
          }}
          onPointerOut={() => {
            setHovered(false);
            if (document.body.style.cursor === "move" && !dragging) document.body.style.cursor = "";
          }}
          userData={{ partId: part.id }}
        >
          {!render && !draft && (
            <Edges geometry={edgeGeo} threshold={form ? 30 : 20} color={snapped ? "#3b82f6" : selected ? "#e0772e" : xray ? "#6d5236" : edgeColor.edge} lineWidth={selected || snapped ? 2 : 1} transparent opacity={selected || snapped ? 1 : edgeColor.edgeOpacity} />
          )}
          {removed && (
            <mesh geometry={removed} renderOrder={5}>
              <meshBasicMaterial color="#ff7a00" transparent opacity={0.45} depthTest={false} depthWrite={false} />
            </mesh>
          )}
          {face && <FaceTint face={face} dims={[L, T, W]} />}
        </mesh>
      </group>
    </group>
  );
});

/** A material for a made part that isn't wood: clay (glazed or bare), metal, fabric, leather, a shade. */
function madeMaterial(
  m: Material,
  glazeId: string | undefined,
  gl: THREE.WebGLRenderer,
  o: { selected: boolean; render?: boolean; xray?: boolean; sectioned: boolean; seed: number },
): THREE.MeshStandardMaterial {
  const glaze = m.kind === "clay" ? findGlaze(glazeId) : undefined;
  const glazed = !!glaze?.color;
  // Grain and weave only in render mode; plain color while modeling.
  const tex = m.texture && !glazed && o.render ? materialTexture(m.texture) : null;
  const shade = m.kind === "shade";
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(glazed ? glaze!.color : m.color),
    roughness: glazed ? glaze!.roughness : m.roughness,
    metalness: m.metalness,
    map: tex && m.texture !== "brushed" ? tex : null,
    bumpMap: tex && BUMP[m.texture!] ? tex : null,
    bumpScale: tex ? BUMP[m.texture!] : 0,
    // Shades and shells are open: show their insides.
    side: shade || o.sectioned || m.kind === "metal" ? THREE.DoubleSide : THREE.FrontSide,
    transparent: !!o.xray,
    opacity: o.xray ? 0.3 : 1,
    depthWrite: !o.xray,
  });
  if (m.metalness > 0.5) {
    mat.envMap = metalEnvironment(gl);
    mat.envMapIntensity = 0.9;
  }
  if (shade && o.render) {
    // A lit shade glows from the bulb inside.
    mat.emissive = new THREE.Color(m.color).multiplyScalar(0.55);
    mat.emissiveIntensity = 1;
  } else {
    mat.emissive = new THREE.Color(o.selected && !o.render ? "#e0772e" : "#000000");
    mat.emissiveIntensity = o.selected && !o.render ? 0.14 : 0;
  }
  // Fabrics and leather vary a touch from piece to piece, like boards do.
  if (m.kind !== "metal") mat.color.multiply(boardTone(o.seed));
  return mat;
}

/** A thin orange sheet on one face of the part (part coordinates, centered). */
function FaceTint({ face, dims }: { face: FaceId; dims: Dims }) {
  const f = faceFrame(face, dims);
  const size: [number, number, number] = [0, 0, 0];
  size[f.u] = f.su;
  size[f.v] = f.sv;
  size[f.n] = 0.02;
  const p: [number, number, number] = [0, 0, 0];
  p[f.n] = f.plane - dims[f.n] / 2 - f.inward * 0.012;
  return (
    <mesh position={p} renderOrder={4}>
      <boxGeometry args={size} />
      <meshBasicMaterial color="#ff7a00" transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}
