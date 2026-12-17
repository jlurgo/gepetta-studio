import { type BlendMode, type Effect, IDENTITY_TRANSFORM, type Look, isPlainLook } from "@gepetta/core";
import { useEffect, useRef, useState } from "react";
import { type ShotChange, type ShotValue, applyChange } from "../state/shot";

export const BLENDS: Record<BlendMode, string> = {
  normal: "Normal",
  multiply: "Multiplicar (oscurece)",
  screen: "Trama (aclara)",
  overlay: "Superponer",
  darken: "Oscurecer",
  lighten: "Aclarar",
  difference: "Diferencia",
};

export const EFFECTS: { kind: Effect["kind"]; label: string; min?: number; max?: number; title?: string }[] = [
  { kind: "brightness", label: "Brillo" },
  { kind: "contrast", label: "Contraste" },
  { kind: "saturation", label: "Saturación" },
  // The levels.
  { kind: "blacks", label: "Negros", min: 0, max: 90, title: "Niveles: cuánto de lo oscuro pasa a ser negro" },
  { kind: "gamma", label: "Medios tonos", title: "Niveles: aclara u oscurece los tonos medios, sin mover el negro ni el blanco" },
  { kind: "whites", label: "Blancos", min: 0, max: 90, title: "Niveles: cuánto de lo claro pasa a ser blanco" },
];



export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
  curve,
}: {
  /** The slider is the level of a curve along the sequence: a button beside it shows the curve, to shape it. */
  curve?: { on: boolean; points: number; toggle(): void };
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange(v: number): void;
}) {
  return (
    <label className={`tool-size${curve ? " with-curve" : ""}`}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span>
        {Math.round(value)}
        {unit}
      </span>
      {curve && <CurveButton label={label} {...curve} />}
    </label>
  );
}

/** Shows (or hides) a value's curve over the sequence in the timeline; lit while shown, marked when the curve has control points. */
export function CurveButton({ label, on, points, toggle }: { label: string; on: boolean; points: number; toggle(): void }) {
  return (
    <button
      type="button"
      className={`curve-btn${on ? " active" : ""}${points ? " keyed" : ""}`}
      title={on ? `Ocultar la curva de ${label.toLowerCase()}` : `Ver la curva de ${label.toLowerCase()} sobre la secuencia${points ? ` (${points} ${points === 1 ? "punto" : "puntos"})` : ""}: este control la sube o la baja entera`}
      onClick={(e) => {
        e.preventDefault();
        toggle();
      }}
    >
      <svg viewBox="0 0 16 12" width="16" height="12" aria-hidden>
        <path d="M1 10 L5 3 L10 8 L15 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/**
 * Size, crop, rotation, mirror, see-through, mixing and effects of a picture
 * (or of a camera's pictures). Changes show right away (`onPreview`) and are
 * kept when a control is let go (`onCommit`), so a slider drag is one step.
 */
export function ShotEditor({
  value,
  onPreview,
  onCommit,
  mixed = false,
  curveOf,
}: {
  /** A sequence's: what each control's curve button is (see Slider). */
  curveOf?(v: "opacity" | Effect["kind"]): { on: boolean; points: number; toggle(): void };
  value: ShotValue;
  onPreview(change: ShotChange): void;
  onCommit(change: ShotChange): void;
  /** Several pictures: the controls show the first one; a change goes to all of them. */
  mixed?: boolean;
}) {
  const [change, setChange] = useState<ShotChange>({});
  const pending = useRef<ShotChange | null>(null);
  // A new value from outside (undo, another picture, a camera changed live) starts over.
  const key = JSON.stringify(value);
  useEffect(() => {
    setChange({});
    pending.current = null;
  }, [key]);

  const shown = applyChange(value, change);
  const update = (next: ShotChange) => {
    const merged: ShotChange = {
      transform: { ...change.transform, ...next.transform },
      ...(next.opacity !== undefined ? { opacity: next.opacity } : change.opacity !== undefined && { opacity: change.opacity }),
      look: { ...change.look, ...next.look },
    };
    setChange(merged);
    pending.current = merged;
    onPreview(merged);
  };
  const finish = () => {
    if (!pending.current) return;
    onCommit(pending.current);
    pending.current = null;
  };
  /** Buttons and selects change and keep at once. */
  const now = (next: ShotChange) => {
    update(next);
    finish();
  };

  const t = shown.transform;
  const look = shown.look;
  const effect = (kind: Effect["kind"]) => look.effects?.find((e) => e.kind === kind)?.amount ?? 0;
  const setEffect = (kind: Effect["kind"], pct: number) => {
    const effects = (look.effects ?? []).filter((e) => e.kind !== kind);
    if (pct) effects.push({ kind, amount: pct / 100 });
    update({ look: { effects: effects.length ? effects : undefined } });
  };
  const changed =
    !isPlainLook(look) || t.x !== 0 || t.y !== 0 || t.rotation !== 0 || t.scale !== 1 || shown.opacity !== 1;

  return (
    <div className="shot-editor" onPointerUp={finish} onKeyUp={finish} onBlur={finish}>
      {mixed && <p className="hint">Los cambios van a todas las imágenes elegidas.</p>}

      <p className="hint">
        En la pantalla grande: arrastrala para moverla, las esquinas la agrandan, el círculo la gira (con ⇧, en pasos) y las barras de los costados la recortan.
      </p>
      <div className="segmented tool-choice">
        <button className={(look.fit ?? "contain") === "contain" ? "active" : ""} onClick={() => now({ look: { fit: undefined } })} title="Se ve entera, con bordes si no tiene la forma de la película">
          Entera
        </button>
        <button className={look.fit === "cover" ? "active" : ""} onClick={() => now({ look: { fit: "cover" } })} title="Llena la película, cortando lo que sobra">
          Llenar
        </button>
      </div>
      <div className="action-row">
        <button className="btn small" onClick={() => now({ transform: { rotation: t.rotation - Math.PI / 2 } })} title="Girar un cuarto a la izquierda">
          ⟲ 90°
        </button>
        <button className="btn small" onClick={() => now({ transform: { rotation: t.rotation + Math.PI / 2 } })} title="Girar un cuarto a la derecha">
          ⟳ 90°
        </button>
        <button className={`btn small${look.flipX ? " active" : ""}`} aria-pressed={!!look.flipX} onClick={() => now({ look: { flipX: !look.flipX || undefined } })}>
          ⇋ Espejo
        </button>
        <button className={`btn small${look.flipY ? " active" : ""}`} aria-pressed={!!look.flipY} onClick={() => now({ look: { flipY: !look.flipY || undefined } })}>
          ⇵ Dar vuelta
        </button>
        {look.crop && (
          <button className="btn small" onClick={() => now({ look: { crop: undefined } })}>
            Quitar recorte
          </button>
        )}
      </div>

      <h4>Transparencia y mezcla</h4>
      <Slider label="Opacidad" value={shown.opacity * 100} min={0} max={100} unit=" %" onChange={(v) => update({ opacity: v / 100 })} curve={curveOf?.("opacity")} />
      <label className="control">
        <span>Mezcla con lo de abajo</span>
        <select value={look.blend ?? "normal"} onChange={(e) => now({ look: { blend: e.target.value === "normal" ? undefined : (e.target.value as BlendMode) } })}>
          {Object.entries(BLENDS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <h4>Efectos</h4>
      {EFFECTS.map((e) => (
        <Slider key={e.kind} label={e.label} value={effect(e.kind) * 100} min={e.min ?? -100} max={e.max ?? 100} onChange={(v) => setEffect(e.kind, v)} curve={curveOf?.(e.kind)} />
      ))}

      <button
        className="btn small"
        disabled={!changed}
        onClick={() =>
          now({
            transform: IDENTITY_TRANSFORM,
            opacity: 1,
            look: { crop: undefined, fit: undefined, flipX: undefined, flipY: undefined, blend: undefined, effects: undefined },
          })
        }
      >
        Restablecer todo
      </button>
    </div>
  );
}
