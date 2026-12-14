import { useEffect, useRef, useState } from "react";
import { evaluateTicks } from "../core/params";
import { formatLength, parseLength, type Ticks } from "../core/units";
import { useStore } from "../store";

/**
 * A text field for lengths. Type 23-5/8, 23 5/8, 2' 3", or 23.625; it shows
 * the value back as a fraction. Arithmetic works too (24 - 3/4, 2*18), and so
 * do parameter names when the field can follow a formula (Height - 2*t).
 * Enter or leaving the field applies it; Escape puts it back.
 */
export function LengthInput(props: {
  value: Ticks;
  onChange: (t: Ticks) => void;
  min?: Ticks;
  max?: Ticks;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
  /** The formula this field follows, if any. */
  expr?: string;
  /** Set or clear a formula. Returns an error message, or null when it worked. Without it, names aren't allowed. */
  onExpr?: (expr: string | null) => string | null;
  autoFocus?: boolean;
  className?: string;
}) {
  const { value, onChange, min, max, disabled, expr, onExpr } = props;
  const [focused, setFocused] = useState(false);
  const shown = () => (focused && expr ? `= ${expr}` : formatLength(value));
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText(shown());
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, expr]);

  const range = (t: Ticks) =>
    (min !== undefined && t < min) || (max !== undefined && t > max)
      ? `Enter a length${min !== undefined ? ` from ${formatLength(min)}` : ""}${max !== undefined ? ` up to ${formatLength(max)}` : ""}`
      : null;

  /** Apply the text. Returns false when it couldn't be used (the field stays red). */
  const apply = (): boolean => {
    const raw = text.trim();
    if (raw === shown().trim()) return true;
    const fail = (msg: string) => {
      setError(msg);
      return false;
    };
    const src = raw.replace(/^=\s*/, "");
    const plain = !raw.startsWith("=") ? parseLength(raw) : null;
    if (plain !== null) {
      const r = range(plain);
      if (r) return fail(r);
      setError(null);
      if (expr && onExpr) onExpr(null);
      if (plain !== value) onChange(plain);
      return true;
    }
    if (!src) {
      if (expr && onExpr) onExpr(null);
      return true;
    }
    // A formula, or plain arithmetic.
    let t: Ticks;
    try {
      t = evaluateTicks(src, useStore.getState().project.params);
    } catch (e) {
      return fail((e as Error).message);
    }
    const r = range(t);
    if (r) return fail(r);
    if (onExpr) {
      const err = onExpr(src);
      if (err) return fail(err);
      setError(null);
      return true;
    }
    setError(null);
    if (t !== value) onChange(t);
    return true;
  };
  const done = (ok: boolean) => {
    setFocused(false);
    if (ok) setText(formatLength(useLatest.current));
  };
  const useLatest = useRef(value);
  useLatest.current = value;

  return (
    <input
      ref={ref}
      className={`length-input${error ? " bad" : ""}${expr ? " has-expr" : ""}${props.className ? ` ${props.className}` : ""}`}
      value={text}
      disabled={disabled}
      autoFocus={props.autoFocus}
      spellCheck={false}
      title={error ?? (expr ? `Follows = ${expr}. Type a number to stop following it.` : props.title)}
      aria-label={props["aria-label"]}
      aria-invalid={!!error}
      onFocus={(e) => {
        setFocused(true);
        if (!error) setText(expr ? `= ${expr}` : formatLength(value));
        const el = e.target;
        requestAnimationFrame(() => el.select());
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => done(apply())}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setError(null);
          setText(formatLength(value));
          (e.target as HTMLInputElement).blur();
        }
        e.stopPropagation();
      }}
    />
  );
}
