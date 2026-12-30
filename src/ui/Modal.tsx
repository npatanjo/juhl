/** The frame every dialog over the design sits in: title, close button, click outside or Esc to close. */
import type { ReactNode } from "react";
import { useStore } from "../store";
import { Icon } from "./icons";

export const closeDialog = () => useStore.getState().setViewOption({ dialog: null });

export function Modal({
  title,
  sub,
  wide,
  children,
  onClose = closeDialog,
}: {
  title: string;
  sub?: ReactNode;
  wide?: boolean;
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div
      className="modal-back"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal${wide ? " wide" : ""}`}
        role="dialog"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {sub && <p className="muted small">{sub}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
