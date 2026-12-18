import { CURVE_RANGE, type Clip, type CurveVar, clearPointsOps, curvePoints, sequenceKey, shiftCurveOps } from "@gepetta/core";
import { useEffect, useState } from "react";
import { CURVE_LABELS, toggleCurve, useCurve } from "../state/curve";
import { useEditor } from "../state/editor";
import { CurveButton } from "./ShotEditor";

/** What a control's curve button needs, for the clip's sequence (see Slider's `curve`). */
export function useCurveOf(clip: Clip): (v: CurveVar) => { on: boolean; points: number; toggle(): void } {
  const film = useEditor((s) => s.film)!;
  const shown = useCurve((s) => s.shown);
  const key = sequenceKey(clip);
  return (v) => ({ on: shown?.key === key && shown.v === v, points: curvePoints(film, clip, v).filter((p) => p.key).length, toggle: () => toggleCurve(clip, v) });
}

/**
 * The curves of a sequence that have no control of their own in its details
 * (`vars`: where its pictures are, how big, how turned; a sound's volume and
 * speaker): a button each, and for the one shown its level, which moves all
 * of it. And, for whichever curve is shown, what to do with it.
 */
export function CurveBar({ clip, vars }: { clip: Clip; vars: readonly CurveVar[] }) {
  const film = useEditor((s) => s.film)!;
  const shown = useCurve((s) => s.shown);
  const curveOf = useCurveOf(clip);
  const v = shown?.key === sequenceKey(clip) ? shown.v : null;
  const points = v ? curvePoints(film, clip, v) : [];
  const first = points[0]?.value ?? 0;
  const [value, setValue] = useState(first);
  useEffect(() => setValue(first), [first, v]);
  const keys = points.filter((p) => p.key).length;
  const leveled = v && vars.includes(v) && !clip.sound ? v : null;
  const range = leveled ? CURVE_RANGE[leveled] : undefined;
  const keep = (next: number) => {
    if (!leveled || next === first) return;
    useEditor.getState().commit(shiftCurveOps(film, clip, leveled, next - first), `Nivel de ${CURVE_LABELS[leveled].toLowerCase()} de toda la secuencia`, { plain: true });
  };
  return (
    <div className="curve-bar">
      {vars.length > 0 && (
        <div className="curve-vars">
          <span>Curvas</span>
          {vars.map((x) => (
            <span key={x} className={`curve-var${curveOf(x).on ? " active" : ""}`}>
              {CURVE_LABELS[x]} <CurveButton label={CURVE_LABELS[x]} {...curveOf(x)} />
            </span>
          ))}
        </div>
      )}
      {leveled && (
        <label className="tool-size" title="Sube o baja toda la curva, con la forma que tiene">
          <span>{CURVE_LABELS[leveled]}</span>
          {range ? (
            <input type="range" min={range.min} max={range.max} step={0.01} value={value} onChange={(e) => setValue(Number(e.target.value))} onPointerUp={() => keep(value)} onKeyUp={() => keep(value)} onBlur={() => keep(value)} />
          ) : (
            <input type="number" value={Math.round(value * 100) / 100} step={leveled === "scale" ? 0.05 : 1} onChange={(e) => setValue(Number(e.target.value))} onBlur={() => keep(value)} onKeyDown={(e) => e.key === "Enter" && keep(value)} />
          )}
          <span>{Math.round(value * 100) / 100}</span>
        </label>
      )}
      {v && (
        <div className="curve-now">
          <p className="hint">
            <strong>Curva de {CURVE_LABELS[v].toLowerCase()}</strong> en la línea de tiempo: arrastrá la línea para poner un punto; <strong>doble clic</strong> (o clic derecho) en un punto lo saca.
            {keys ? ` Tiene ${keys} ${keys === 1 ? "punto" : "puntos"}.` : ""}
          </p>
          <div className="action-row">
            <button className="btn small" disabled={!keys} onClick={() => useEditor.getState().commit(clearPointsOps(film, clip, v), `Sacar los puntos de ${CURVE_LABELS[v].toLowerCase()}`, { plain: true })}>
              Sacar todos los puntos
            </button>
            <button className="btn small ghost" onClick={() => useCurve.setState({ shown: null })}>
              Ocultar la curva
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
