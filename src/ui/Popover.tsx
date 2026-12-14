import { useEffect, useRef, useState, type ReactNode } from "react";

/** A button that opens a small menu; closes on outside click, Escape, or after picking. */
export function MenuButton(props: {
  button: (open: boolean) => ReactNode;
  className?: string;
  title?: string;
  align?: "left" | "right";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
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
      <button className={`${props.className ?? ""}${open ? " active" : ""}`} title={props.title} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {props.button(open)}
      </button>
      {open && (
        <div className={`menu${props.align === "right" ? " right" : ""}`} role="menu">
          {props.children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
