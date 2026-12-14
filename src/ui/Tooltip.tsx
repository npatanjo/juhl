import { useEffect, useRef, useState } from "react";

/**
 * One tooltip for the whole app. Any element with a `title` gets a quick,
 * styled label on hover instead of the browser's slow one (which the desktop
 * app's web view doesn't show at all). A trailing "(X)" in the title becomes a
 * key badge.
 */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; key?: string; x: number; y: number; place: "above" | "below" | "left" } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastHide = useRef(0);
  const current = useRef<Element | null>(null);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current);
      if (current.current) lastHide.current = performance.now();
      current.current = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = (e.target as Element | null)?.closest?.("[title], [data-tip]");
      if (!el || el === current.current) return;
      // Take over the native tooltip.
      const t = el.getAttribute("title");
      if (t) {
        el.setAttribute("data-tip", t);
        el.removeAttribute("title");
      }
      const text = el.getAttribute("data-tip");
      if (!text) return;
      window.clearTimeout(timer.current);
      current.current = el;
      setTip(null);
      // Quick when moving along a toolbar from one tip to the next.
      const delay = performance.now() - lastHide.current < 400 ? 40 : 420;
      timer.current = window.setTimeout(() => {
        if (current.current !== el || !el.isConnected) return;
        const r = el.getBoundingClientRect();
        const m = text.match(/^(.*?)\s*\(([^()]{1,14})\)$/);
        const label = { text: m ? m[1] : text, key: m ? m[2] : undefined };
        // A vertical toolbar on the right edge shows its tips to the left.
        if (el.closest("[data-tip-side='left']")) {
          setTip({ ...label, x: r.left - 10, y: r.top + r.height / 2, place: "left" });
          return;
        }
        const above = r.top > window.innerHeight * 0.6;
        setTip({
          ...label,
          x: Math.min(window.innerWidth - 12, Math.max(12, r.left + r.width / 2)),
          y: above ? r.top - 8 : r.bottom + 8,
          place: above ? "above" : "below",
        });
      }, delay);
    };
    const out = (e: PointerEvent) => {
      if (!current.current) return;
      const to = e.relatedTarget as Node | null;
      if (to && current.current.contains(to)) return;
      hide();
    };
    window.addEventListener("pointerover", over, true);
    window.addEventListener("pointerout", out, true);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerover", over, true);
      window.removeEventListener("pointerout", out, true);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, []);

  if (!tip) return null;
  return (
    <div className={`tooltip-anchor ${tip.place}`} style={{ left: Math.round(tip.x), top: Math.round(tip.y) }}>
      <div className="tooltip" role="tooltip">
        {tip.text}
        {tip.key && <kbd>{tip.key}</kbd>}
      </div>
    </div>
  );
}
