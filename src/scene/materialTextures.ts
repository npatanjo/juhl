/**
 * Looks for made parts that aren't wood: woven fabric, bouclé, leather grain,
 * speckled clay and brushed metal, drawn once on small canvases, plus a soft
 * studio reflection for metal so chrome reads as chrome (not black).
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Material } from "../core/materials";
import { FACE_TEX_INCHES } from "./woodTextures";

type Tex = NonNullable<Material["texture"]>;

/** Inches one texture tile covers. */
const TILE_INCHES: Record<Tex, number> = { weave: 1, boucle: 2, leather: 3, speckle: 4, brushed: 2 };

const cache = new Map<string, THREE.Texture>();

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** A grey-scale tile (128 = neutral) used both to shade the color and as a bump map. */
function draw(kind: Tex): HTMLCanvasElement {
  const N = 256;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  const img = g.createImageData(N, N);
  const r = rng(kind.length * 7919 + 17);
  // Tiles sit near white so, used as a color map, they shade the material's color only slightly.
  const put = (i: number, v: number) => {
    const x = Math.max(0, Math.min(255, v + 85));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = x;
    img.data[i * 4 + 3] = 255;
  };
  if (kind === "weave") {
    // Over-under threads, 16 per tile each way, with a little slub.
    const slub = Array.from({ length: 32 }, () => (r() - 0.5) * 30);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const tx = Math.floor(x / 16);
        const ty = Math.floor(y / 16);
        const fx = (x % 16) / 16;
        const fy = (y % 16) / 16;
        const warpOver = (tx + ty) % 2 === 0;
        const v = warpOver ? Math.sin(fx * Math.PI) : Math.sin(fy * Math.PI);
        put(y * N + x, 150 + v * 60 + (warpOver ? slub[tx % 32] : slub[(ty + 7) % 32]) + (r() - 0.5) * 18);
      }
  } else if (kind === "boucle") {
    const base = new Float32Array(N * N).fill(140);
    for (let k = 0; k < 900; k++) {
      const cx = r() * N, cy = r() * N, rad = 3 + r() * 6;
      for (let y = -rad; y <= rad; y++)
        for (let x = -rad; x <= rad; x++) {
          const d = Math.hypot(x, y) / rad;
          if (d > 1) continue;
          const px = (Math.floor(cx + x) + N) % N;
          const py = (Math.floor(cy + y) + N) % N;
          base[py * N + px] += (1 - d) * 22 * (r() > 0.5 ? 1 : -0.6);
        }
    }
    for (let i = 0; i < N * N; i++) put(i, base[i]);
  } else if (kind === "leather") {
    // Pebbled cells with soft creases between them.
    const pts = Array.from({ length: 220 }, () => [r() * N, r() * N]);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        let d1 = 1e9, d2 = 1e9;
        for (const [px, py] of pts) {
          const dx = Math.min(Math.abs(x - px), N - Math.abs(x - px));
          const dy = Math.min(Math.abs(y - py), N - Math.abs(y - py));
          const d = dx * dx + dy * dy;
          if (d < d1) [d1, d2] = [d, d1];
          else if (d < d2) d2 = d;
        }
        const edge = Math.sqrt(d2) - Math.sqrt(d1);
        put(y * N + x, 128 + Math.min(1, edge / 4) * 40 + (r() - 0.5) * 6);
      }
  } else if (kind === "speckle") {
    for (let i = 0; i < N * N; i++) put(i, 140 + (r() - 0.5) * 10);
    for (let k = 0; k < 500; k++) {
      const x = Math.floor(r() * N), y = Math.floor(r() * N);
      const dark = 40 + r() * 50;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (r() > 0.3) put(((y + dy) % N) * N + ((x + dx) % N), dark);
    }
  } else {
    // Brushed: fine streaks along the length.
    const rows = Array.from({ length: N }, () => (r() - 0.5) * 40);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) put(y * N + x, 140 + rows[y] + (r() - 0.5) * 8);
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** The tile for a material's texture, repeated so one tile covers its size in inches. */
export function materialTexture(kind: Tex): THREE.Texture {
  let t = cache.get(kind);
  if (!t) {
    t = new THREE.CanvasTexture(draw(kind));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    // Part UVs are in units of FACE_TEX_INCHES (see PartMesh).
    const [fu, fv] = FACE_TEX_INCHES;
    t.repeat.set(fu / TILE_INCHES[kind], fv / TILE_INCHES[kind]);
    cache.set(kind, t);
  }
  return t;
}

/** How strongly the bump map shows for each texture. */
export const BUMP: Record<Tex, number> = { weave: 0.9, boucle: 1.6, leather: 0.7, speckle: 0, brushed: 0.15 };

const envs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();

/** A soft studio reflection for metal, made once per renderer. Wood doesn't use it, so its colors stay calibrated. */
export function metalEnvironment(gl: THREE.WebGLRenderer): THREE.Texture {
  let env = envs.get(gl);
  if (!env) {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.04).texture;
    room.dispose?.();
    pmrem.dispose();
    envs.set(gl, env);
  }
  return env;
}
