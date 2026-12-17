import { type Clip, type CurveVar, type FilmState, curveCommit, curveFits, sequenceKey } from "@gepetta/core";
import { create } from "zustand";
import { setCommitFilter, useEditor } from "./editor";

/** The curve being worked on: of which sequence (see sequenceKey) and of what. It is drawn over the sequence in the timeline. */
export const useCurve = create<{ shown: { key: string; v: CurveVar } | null }>(() => ({ shown: null }));

export const CURVE_LABELS: Record<CurveVar, string> = {
  opacity: "Opacidad",
  brightness: "Brillo",
  contrast: "Contraste",
  saturation: "Saturación",
  blacks: "Negros",
  gamma: "Medios tonos",
  whites: "Blancos",
  x: "Posición horizontal",
  y: "Posición vertical",
  scale: "Tamaño",
  rotation: "Giro",
  gains: "Volumen",
  pans: "Parlante (izquierda–derecha)",
};

/** A clip of the sequence whose curve is shown (its first), if it is still there. */
export function curveClip(film: FilmState | null, shown: { key: string; v: CurveVar } | null): Clip | null {
  if (!film || !shown) return null;
  const own = film.clips[shown.key];
  const clip = own && sequenceKey(own) === shown.key ? own : Object.values(film.clips).filter((c) => c.seq === shown.key).sort((a, b) => a.start - b.start)[0];
  return clip && curveFits(clip, shown.v) ? clip : null;
}

// While a curve is shown, what is changed at some places of it makes control points there (see curveCommit).
setCommitFilter((film, ops) => {
  const { shown } = useCurve.getState();
  const clip = curveClip(film, shown);
  return clip && shown ? curveCommit(film, ops, clip.id, shown.v) : ops;
});

// Another film: no curve of the one before.
useEditor.subscribe((s, before) => {
  if (s.filmId !== before.filmId) useCurve.setState({ shown: null });
});

// App state lives here: a hot update would start an empty copy beside the old one.
import.meta.hot?.accept(() => location.reload());
