import { useEffect, useState } from "react";
import { TEXT_FONTS } from "../render/strokes";

/** What a text says and how it looks, as its controls show it. */
export interface TextValue {
  text: string;
  font: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  outline: boolean;
  outlineColor: string;
}

/**
 * The controls of a text: what it says, its typeface, bold, italic, how its
 * lines are aligned and its outline. `live`: every key typed is a change
 * (the text tool's next text); otherwise what is typed is kept on leaving the
 * box (a text already in the picture: one history step).
 */
export function TextFields({ value, onChange, live = false }: { value: TextValue; onChange(patch: Partial<TextValue>): void; live?: boolean }) {
  const [text, setText] = useState(value.text);
  useEffect(() => setText(value.text), [value.text]);
  return (
    <div className="text-fields">
      <textarea
        rows={3}
        value={text}
        placeholder="Escribí el texto…"
        onChange={(e) => {
          setText(e.target.value);
          if (live) onChange({ text: e.target.value });
        }}
        onBlur={() => !live && text !== value.text && onChange({ text })}
        // The timeline's and the tools' keys are not for here.
        onKeyDown={(e) => e.stopPropagation()}
      />
      <label className="control">
        <span>Letra</span>
        <select value={value.font} onChange={(e) => onChange({ font: e.target.value })}>
          {Object.entries(TEXT_FONTS).map(([id, f]) => (
            <option key={id} value={id} style={{ fontFamily: f.css }}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <div className="segmented tool-choice">
        <button className={value.bold ? "active" : ""} onClick={() => onChange({ bold: !value.bold })} title="Negrita">
          <strong>N</strong>
        </button>
        <button className={value.italic ? "active" : ""} onClick={() => onChange({ italic: !value.italic })} title="Cursiva">
          <em>K</em>
        </button>
        <button className={value.align === "left" ? "active" : ""} onClick={() => onChange({ align: "left" })} title="Alineado a la izquierda">
          ⇤
        </button>
        <button className={value.align === "center" ? "active" : ""} onClick={() => onChange({ align: "center" })} title="Centrado">
          ↔
        </button>
        <button className={value.align === "right" ? "active" : ""} onClick={() => onChange({ align: "right" })} title="Alineado a la derecha">
          ⇥
        </button>
      </div>
      <label className="control toggle">
        <input type="checkbox" checked={value.outline} onChange={(e) => onChange({ outline: e.target.checked })} />
        <span>Borde</span>
        {value.outline && <input type="color" value={value.outlineColor} onChange={(e) => onChange({ outlineColor: e.target.value })} title="Color del borde" />}
      </label>
    </div>
  );
}
