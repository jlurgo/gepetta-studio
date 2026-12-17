import { CURVE_RANGE, type Clip, type CurveVar, curvePoints, sequenceKey, shiftCurveOps } from "@gepetta/core";
import { useEffect, useState } from "react";
import { CURVE_LABELS, useCurve } from "../state/curve";
import { useEditor } from "../state/editor";

/**
 * Choosing what of a sequence to work on as a curve: it is drawn over the
 * sequence in the timeline, where control points are put and moved; here its
 * level moves all of it at once.
 */
export function CurvePicker({ clip, vars, level = true }: { clip: Clip; vars: readonly CurveVar[]; level?: boolean }) {
  const film = useEditor((s) => s.film)!;
  const shown = useCurve((s) => s.shown);
  const key = sequenceKey(clip);
  const v = shown?.key === key && vars.includes(shown.v) ? shown.v : null;
  const points = v ? curvePoints(film, clip, v) : [];
  const first = points[0]?.value ?? 0;
  const [value, setValue] = useState(first);
  useEffect(() => setValue(first), [first, v]);
  const range = v ? CURVE_RANGE[v] : undefined;
  const keys = points.filter((p) => p.key).length;
  const keep = (next: number) => {
    if (!v || next === first) return;
    useEditor.getState().commit(shiftCurveOps(film, clip, v, next - first), `Nivel de ${CURVE_LABELS[v].toLowerCase()} de toda la secuencia`, { plain: true });
  };
  return (
    <div className="curve-picker">
      <label className="control">
        <span>Curva sobre la secuencia</span>
        <select value={v ?? ""} onChange={(e) => useCurve.setState({ shown: e.target.value ? { key, v: e.target.value as CurveVar } : null })}>
          <option value="">Ninguna</option>
          {vars.map((x) => (
            <option key={x} value={x}>
              {CURVE_LABELS[x]}
            </option>
          ))}
        </select>
      </label>
      {v && level && (
        <label className="tool-size" title="Sube o baja toda la curva, con la forma que tiene">
          <span>Nivel</span>
          {range ? (
            <input type="range" min={range.min} max={range.max} step={0.01} value={value} onChange={(e) => setValue(Number(e.target.value))} onPointerUp={() => keep(value)} onKeyUp={() => keep(value)} onBlur={() => keep(value)} />
          ) : (
            <input type="number" value={Math.round(value * 100) / 100} step={v === "scale" ? 0.05 : 1} onChange={(e) => setValue(Number(e.target.value))} onBlur={() => keep(value)} onKeyDown={(e) => e.key === "Enter" && keep(value)} />
          )}
          <span>{Math.round(value * 100) / 100}</span>
        </label>
      )}
      {v && (
        <p className="hint">
          {keys ? `${keys} ${keys === 1 ? "punto" : "puntos"} de control. ` : ""}
          En la línea de tiempo, arrastrá la línea hacia arriba o abajo para poner un punto; entre dos puntos el valor va de uno al otro. Doble clic en un punto lo saca. Cambiar este valor en una sola imagen también pone un punto.
        </p>
      )}
    </div>
  );
}
