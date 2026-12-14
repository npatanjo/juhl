import { useEffect, useRef, useState } from "react";
import { partCorners } from "../core/model";
import { projectToScreen, viewRef } from "../scene/Scene";
import { useStore } from "../store";

/**
 * Shift+drag in the 3D view to select with a box, as in SketchUp: dragging
 * left to right selects parts entirely inside the box; right to left also
 * selects parts the box touches.
 */
export function Marquee() {
  const [rect, setRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const start = useRef<{ x: number; y: number; active: boolean } | null>(null);
  /** The view controls were switched off for a modifier click. */
  const held = useRef(false);

  useEffect(() => {
    const host = viewRef.canvas?.parentElement?.parentElement ?? document.querySelector(".viewport");
    if (!host) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      // Shift, Ctrl and Cmd clicks pick parts. The view's own controls would
      // read them as a pan and slide the view, so they sit out this press.
      if ((e.shiftKey || e.metaKey || e.ctrlKey) && viewRef.controls) {
        viewRef.controls.enabled = false;
        held.current = true;
      }
      if (!e.shiftKey || useStore.getState().measuring) return;
      start.current = { x: e.clientX, y: e.clientY, active: false };
    };
    const onMove = (e: PointerEvent) => {
      const s = start.current;
      if (!s) return;
      if (!s.active && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
      if (!s.active) {
        s.active = true;
        if (viewRef.controls) viewRef.controls.enabled = false;
      }
      e.stopPropagation();
      setRect({ x0: s.x, y0: s.y, x1: e.clientX, y1: e.clientY });
    };
    const onUp = (e: PointerEvent) => {
      const s = start.current;
      start.current = null;
      if (viewRef.controls && (held.current || s)) viewRef.controls.enabled = true;
      held.current = false;
      if (!s?.active) return;
      e.stopPropagation();
      setRect(null);
      const crossing = e.clientX < s.x;
      const [xa, xb] = [Math.min(s.x, e.clientX), Math.max(s.x, e.clientX)];
      const [ya, yb] = [Math.min(s.y, e.clientY), Math.max(s.y, e.clientY)];
      const st = useStore.getState();
      const ids: string[] = [];
      for (const p of st.project.parts) {
        if (p.hidden || (st.isolated && !st.isolated.includes(p.id))) continue;
        const pts = partCorners(p).map(projectToScreen).filter(Boolean) as { x: number; y: number }[];
        if (pts.length < 8) continue;
        const inside = (q: { x: number; y: number }) => q.x >= xa && q.x <= xb && q.y >= ya && q.y <= yb;
        if (crossing) {
          const bx0 = Math.min(...pts.map((q) => q.x)), bx1 = Math.max(...pts.map((q) => q.x));
          const by0 = Math.min(...pts.map((q) => q.y)), by1 = Math.max(...pts.map((q) => q.y));
          if (bx0 <= xb && bx1 >= xa && by0 <= yb && by1 >= ya) ids.push(p.id);
        } else if (pts.every(inside)) ids.push(p.id);
      }
      st.selectMany(ids, true);
      // Swallow the click that follows so it doesn't clear the selection.
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        window.removeEventListener("click", swallow, true);
      };
      window.addEventListener("click", swallow, true);
      setTimeout(() => window.removeEventListener("click", swallow, true), 50);
    };
    host.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      host.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, []);

  if (!rect) return null;
  const crossing = rect.x1 < rect.x0;
  return (
    <div
      className={`marquee${crossing ? " crossing" : ""}`}
      style={{
        left: Math.min(rect.x0, rect.x1),
        top: Math.min(rect.y0, rect.y1),
        width: Math.abs(rect.x1 - rect.x0),
        height: Math.abs(rect.y1 - rect.y0),
      }}
    />
  );
}
