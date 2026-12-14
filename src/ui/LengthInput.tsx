import { useEffect, useState } from "react";
import { formatLength, parseLength, type Ticks } from "../core/units";

/**
 * A text field for lengths. Type 23-5/8, 23 5/8, 2' 3", or 23.625; it shows
 * the value back as a fraction. Enter or leaving the field applies it.
 */
export function LengthInput(props: {
  value: Ticks;
  onChange: (t: Ticks) => void;
  min?: Ticks;
  max?: Ticks;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
}) {
  const { value, onChange, min, max, disabled } = props;
  const [text, setText] = useState(formatLength(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(formatLength(value));
    setBad(false);
  }, [value]);
  const apply = () => {
    const t = parseLength(text);
    if (t === null || (min !== undefined && t < min) || (max !== undefined && t > max)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (t !== value) onChange(t);
    else setText(formatLength(value));
  };
  return (
    <input
      className={`length-input${bad ? " bad" : ""}`}
      value={text}
      disabled={disabled}
      title={
        bad
          ? `Enter a length${min !== undefined ? ` from ${formatLength(min)}` : ""}${max !== undefined ? ` up to ${formatLength(max)}` : ""}, like 23-5/8 or 2' 3"`
          : props.title
      }
      aria-label={props["aria-label"]}
      onChange={(e) => setText(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          apply();
          (e.target as HTMLInputElement).blur();
        }
        if (e.key === "Escape") {
          setText(formatLength(value));
          setBad(false);
          (e.target as HTMLInputElement).blur();
        }
        e.stopPropagation();
      }}
    />
  );
}
