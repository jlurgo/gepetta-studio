import { useRef } from "react";
import { type Panel, usePanels } from "../state/panels";

/**
 * The edge between two parts of the editor: dragged, it makes `panel` bigger
 * or smaller; its arrow folds the panel away or brings it back (`onFold`:
 * what the arrow does, for panels that have their own way to close).
 */
export function Splitter({ panel, side, folded = false, onFold, measure }: { panel: Panel; side: "left" | "right" | "top"; folded?: boolean; onFold(): void; measure(): number }) {
  const drag = useRef<{ at: number; size: number } | null>(null);
  const across = side === "top";
  // Which way the panel grows: one at the right or at the foot grows as the edge goes left or up.
  const sign = side === "left" ? 1 : -1;
  const arrow = across ? (folded ? "▴" : "▾") : (side === "right") !== folded ? "▸" : "◂";
  return (
    <div
      className={`splitter ${across ? "across" : "along"}${folded ? " folded" : ""}`}
      title="Arrastrá para agrandar o achicar"
      onPointerDown={(e) => {
        if (folded || (e.target as HTMLElement).closest("button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { at: across ? e.clientY : e.clientX, size: measure() };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        usePanels.getState().resize(panel, drag.current.size + sign * ((across ? e.clientY : e.clientX) - drag.current.at));
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <button className="splitter-fold" onClick={onFold} title={folded ? "Mostrar" : "Plegar"} aria-label={folded ? "Mostrar" : "Plegar"}>
        {arrow}
      </button>
    </div>
  );
}
