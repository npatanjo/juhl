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

/**
 * Long-grain face texture, 24" x 6", seamless in both directions. The species'
 * figure decides the pattern: flat-sawn arches, straight lines, quartersawn
 * flecks, ribbon bands or bold stripes; pores add short dark dashes.
 */
function faceGrain(sp: Species): THREE.Texture {
  const [c, g] = makeCanvas(1024, 256);
  const W = c.width;
  const H = c.height;
  const r = rng(hash(sp.id));
  g.fillStyle = sp.color;
  g.fillRect(0, 0, W, H);
  if (sp.figure === "none") {
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(80,55,30,${r() * 0.08})`;
      g.fillRect(r() * W, r() * H, 2, 2);
    }
    return finish(c);
  }
  // Wraps a drawing so the texture tiles without seams.
  const wrapped = (draw: (dx: number, dy: number) => void) => {
    for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) draw(dx, dy);
  };
  // Broad color variation along the board.
  for (let i = 0; i < 6; i++) {
    const y = r() * H;
    const h = 20 + r() * 60;
    g.globalAlpha = 0.05 + r() * 0.07;
    g.fillStyle = r() < 0.5 ? sp.grain : "#ffffff";
    wrapped((_, dy) => g.fillRect(0, y + dy, W, h));
  }
  g.globalAlpha = 1;
  g.strokeStyle = sp.grain;
  const wavy = (y0: number, amp: number, cycles: number, phase: number, width: number, alpha: number) => {
    g.globalAlpha = alpha;
    g.lineWidth = width;
    wrapped((_, dy) => {
      g.beginPath();
      for (let x = 0; x <= W; x += 8) {
        const t = (x / W) * Math.PI * 2;
        const y = y0 + dy + Math.sin(t * cycles + phase) * amp + Math.sin(t * cycles * 3 + phase * 2) * amp * 0.15;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    });
  };
  const softwood = sp.type === "softwood";
  // Straight background grain (every figure has some).
  const lines = sp.figure === "stripe" ? 18 : softwood ? 22 : 40;
  for (let i = 0; i < lines; i++)
    wavy(r() * H, 1 + r() * (softwood ? 6 : 3), 1 + Math.floor(r() * 3), r() * 6.28, 0.5 + r() * (softwood ? 2.5 : 1.2), 0.12 + r() * (softwood ? 0.4 : 0.25));

  if (sp.figure === "cathedral") {
    // Flat-sawn arches: nested, stretched ellipses opening toward one end.
    const arches = 2 + Math.floor(r() * 2);
    for (let a = 0; a < arches; a++) {
      const cx = (a + 0.3 + r() * 0.4) * (W / arches);
      const cy = H * (0.3 + r() * 0.4);
      const rings = softwood ? 7 : 10;
      for (let k = 0; k < rings; k++) {
        const rx = 120 + k * (softwood ? 34 : 26) + r() * 10;
        const ry = 6 + k * (softwood ? 9 : 7) + r() * 3;
        g.globalAlpha = (softwood ? 0.3 : 0.2) + r() * 0.25;
        g.lineWidth = softwood ? 1.5 + r() * 2.5 : 0.8 + r() * 1.2;
        wrapped((dx, dy) => {
          g.beginPath();
          g.ellipse(cx + dx, cy + dy, rx, ry, 0, Math.PI * 0.5, Math.PI * 1.5);
          g.stroke();
        });
      }
    }
  } else if (sp.figure === "ray") {
    // Quartersawn: light, shiny flecks across the grain.
    g.fillStyle = "#ffffff";
    for (let i = 0; i < 260; i++) {
      const x = r() * W;
      const y = r() * H;
      const len = 8 + r() * 40;
      g.globalAlpha = 0.08 + r() * 0.18;
      wrapped((dx, dy) => {
        g.beginPath();
        g.ellipse(x + dx, y + dy, len, 1.5 + r() * 3, 0, 0, Math.PI * 2);
        g.fill();
      });
    }
  } else if (sp.figure === "ribbon") {
    // Ribbon stripe: bands of light and dark along the length.
    let y = 0;
    while (y < H) {
      const h = 8 + r() * 22;
      g.globalAlpha = 0.06 + r() * 0.1;
      g.fillStyle = r() < 0.5 ? sp.grain : "#fff4e6";
      g.fillRect(0, y, W, h);
      y += h;
    }
  } else if (sp.figure === "stripe") {
    // Bold dark stripes.
    for (let i = 0; i < 14; i++) wavy(r() * H, 2 + r() * 8, 1 + Math.floor(r() * 2), r() * 6.28, 2 + r() * 6, 0.45 + r() * 0.4);
  }

  // Pores: short dark dashes along the grain.
  const pores = Math.round(sp.pores * 5000);
  g.fillStyle = sp.grain;
  for (let i = 0; i < pores; i++) {
    g.globalAlpha = 0.15 + r() * 0.25;
    g.fillRect(r() * W, r() * H, 2 + r() * 6, 1);
  }
  // a few lighter flecks for every wood
  g.globalAlpha = 0.1;
  for (let i = 0; i < 400; i++) g.fillRect(r() * W, r() * H, 3 + r() * 6, 1);
  g.globalAlpha = 1;
  return finish(c);
}

function endGrain(sp: Species): THREE.Texture {
  const [c, g] = makeCanvas(256, 256);
  const r = rng(hash(sp.id) ^ 0x9e3779b9);
  g.fillStyle = sp.color;
  g.fillRect(0, 0, 256, 256);
  if (sp.figure === "none") return finish(c);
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
