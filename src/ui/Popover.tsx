import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** A button that opens a small menu; closes on outside click, Escape, or after picking. */
export function MenuButton(props: {
  button: (open: boolean) => ReactNode;
  className?: string;
  title?: string;
  align?: "left" | "right";
  /**
   * Open upward, drawn over everything. For buttons inside a bar that clips
   * its contents (the smart bar scrolls sideways when it's narrow).
   */
  above?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties | null>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className={`${props.className ?? ""}${open ? " active" : ""}`}
        title={props.title}
        onClick={(e) => {
          if (props.above) {
            const r = e.currentTarget.getBoundingClientRect();
            setAt({ position: "fixed", left: r.left, bottom: window.innerHeight - r.top + 8, top: "auto" });
          }
          setOpen((o) => !o);
        }}
        aria-expanded={open}
      >
        {props.button(open)}
      </button>
      {open &&
        (props.above && at
          ? createPortal(
              <div ref={menuRef} className="menu menu-above" style={at} role="menu">
                {props.children(() => setOpen(false))}
              </div>,
              document.body,
            )
          : (
            <div ref={menuRef} className={`menu${props.align === "right" ? " right" : ""}`} role="menu">
              {props.children(() => setOpen(false))}
            </div>
          ))}
    </div>
  );
}
