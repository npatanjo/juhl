/**
 * Procedural wood textures for the live 3D view, drawn once per species on a
 * canvas: long grain for faces, rings for end grain, and plies for plywood
 * edges. Realistic rendering is a later phase.
 */
import * as THREE from "three";
import { getSpecies, type Species } from "../core/species";

/** Inches of wood one face texture covers. */
export const FACE_TEX_INCHES: [number, number] = [24, 6];
export const END_TEX_INCHES = 6;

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

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

function finish(canvas: HTMLCanvasElement): THREE.Texture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function faceGrain(sp: Species): THREE.Texture {
  const [c, g] = makeCanvas(1024, 256);
  const r = rng(hash(sp.id));
  g.fillStyle = sp.color;
  g.fillRect(0, 0, c.width, c.height);
  if (sp.id === "mdf") {
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(80,55,30,${r() * 0.08})`;
      g.fillRect(r() * c.width, r() * c.height, 2, 2);
    }
    return finish(c);
  }
  g.strokeStyle = sp.grain;
  const lines = sp.type === "softwood" ? 26 : 40;
  for (let i = 0; i < lines; i++) {
    const y0 = r() * c.height;
    const amp = 2 + r() * (sp.type === "softwood" ? 14 : 6);
    const freq = 0.002 + r() * 0.006;
    const phase = r() * Math.PI * 2;
    g.globalAlpha = 0.15 + r() * (sp.type === "softwood" ? 0.45 : 0.3);
    g.lineWidth = 0.6 + r() * (sp.type === "softwood" ? 3 : 1.5);
    g.beginPath();
    for (let x = 0; x <= c.width; x += 8) {
      const y = y0 + Math.sin(x * freq * Math.PI * 2 + phase) * amp + Math.sin(x * 0.03 + i) * 0.8;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  // a few pores/flecks
  g.globalAlpha = 0.12;
  g.fillStyle = sp.grain;
  for (let i = 0; i < 600; i++) g.fillRect(r() * c.width, r() * c.height, 3 + r() * 6, 1);
  g.globalAlpha = 1;
  return finish(c);
}

function endGrain(sp: Species): THREE.Texture {
  const [c, g] = makeCanvas(256, 256);
  const r = rng(hash(sp.id) ^ 0x9e3779b9);
  g.fillStyle = sp.color;
  g.fillRect(0, 0, 256, 256);
  if (sp.id === "mdf") return finish(c);
  // darken end grain a touch, then rings around a pith below the piece
  g.fillStyle = "rgba(60,35,15,0.18)";
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = sp.grain;
  const cx = 128 + (r() - 0.5) * 200;
  const cy = 420 + r() * 200;
  for (let rad = 20; rad < 800; rad += 6 + r() * 10) {
    g.globalAlpha = 0.25 + r() * 0.35;
    g.lineWidth = 0.8 + r() * 2;
    g.beginPath();
    g.arc(cx, cy, rad, 0, Math.PI * 2);
    g.stroke();
  }
  g.globalAlpha = 1;
  return finish(c);
}

function plyEdge(sp: Species): THREE.Texture {
  const [c, g] = makeCanvas(64, 64);
  // Plies run across the thickness: alternating light and darker veneers.
  const n = 7;
  for (let i = 0; i < n; i++) {
    g.fillStyle = i % 2 ? sp.grain : sp.color;
    g.fillRect(0, (i * c.height) / n, c.width, c.height / n + 1);
  }
  g.fillStyle = "rgba(60,40,20,0.25)";
  for (let i = 1; i < n; i++) g.fillRect(0, (i * c.height) / n, c.width, 1);
  return finish(c);
}

export type TexKind = "face" | "end" | "ply";

export function woodTexture(speciesId: string, kind: TexKind): THREE.Texture {
  const key = `${speciesId}:${kind}`;
  let t = cache.get(key);
  if (!t) {
    const sp = getSpecies(speciesId);
    t = kind === "face" ? faceGrain(sp) : kind === "end" ? endGrain(sp) : plyEdge(sp);
    cache.set(key, t);
  }
  return t;
}

/** Small swatch (data URL) for species pickers. */
export function swatch(speciesId: string): string {
  const tex = woodTexture(speciesId, "face");
  const img = tex.image as HTMLCanvasElement;
  const [c, g] = makeCanvas(64, 32);
  g.drawImage(img, 0, 0, 256, 128, 0, 0, 64, 32);
  return c.toDataURL();
}

export { hash as hashString };
