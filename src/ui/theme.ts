/**
 * Light and dark appearance. By default the app follows the computer's
 * setting (macOS Appearance); the switch in the header can pin it to light
 * or dark. The choice is kept between sessions.
 */

export type ThemePref = "system" | "light" | "dark";
export type Theme = "light" | "dark";

const KEY = "furnature.theme";

export function loadThemePref(): ThemePref {
  try {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function saveThemePref(p: ThemePref) {
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* not kept */
  }
}

export const media = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

export function resolveTheme(pref: ThemePref): Theme {
  if (pref !== "system") return pref;
  return media()?.matches ? "dark" : "light";
}

/** Colors for the 3D view in each theme. */
export const VIEW_COLORS: Record<
  Theme,
  {
    background: string;
    cell: string;
    section: string;
    shadow: number;
    edge: string;
    edgeOpacity: number;
    cube: { face: string; text: string; stroke: string; hover: string };
    /** The 2D views' grid: line color, and the darker lines through its starting corner. */
    grid2d: { line: string; axis: string; dim: string };
  }
> = {
  light: {
    background: "#eef0f3",
    cell: "#e1e4e8",
    section: "#bcc3cc",
    shadow: 0.16,
    edge: "#2a1d12",
    edgeOpacity: 0.42,
    cube: { face: "#ffffff", text: "#4b5260", stroke: "#aeb5c0", hover: "#ffd2b0" },
    grid2d: { line: "#6f7887", axis: "#4a5261", dim: "#2b3039" },
  },
  dark: {
    background: "#1d2026",
    cell: "#3e4552",
    section: "#5a6475",
    shadow: 0.32,
    edge: "#0d0a07",
    edgeOpacity: 0.6,
    cube: { face: "#3a404b", text: "#d3d7de", stroke: "#5d6573", hover: "#e0772e" },
    grid2d: { line: "#a3adbd", axis: "#c9d0db", dim: "#e3e7ee" },
  },
};
