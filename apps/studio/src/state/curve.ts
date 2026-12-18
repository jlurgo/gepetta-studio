import { type Clip, type CurveVar, type FilmState, PICTURE_CURVES, curveCommit, curveFits, sequenceKey } from "@gepetta/core";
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
  pitches: "Tono (grave–agudo)",
  lows: "Graves",
  mids: "Medios",
  highs: "Agudos",
  echoes: "Eco",
  rooms: "Sala",
};

/**
 * A clip of the sequence whose curve is shown (its first), if it is still
 * there and the sequence is picked (all of it, or something of it): the curve
 * of a sequence not picked is neither seen nor worked on.
 */
export function curveClip(film: FilmState | null, shown: { key: string; v: CurveVar } | null, selection: readonly string[] = useEditor.getState().selection): Clip | null {
  if (!film || !shown) return null;
  if (!selection.some((id) => film.clips[id] && sequenceKey(film.clips[id]!) === shown.key)) return null;
  const own = film.clips[shown.key];
  const clip = own && sequenceKey(own) === shown.key ? own : Object.values(film.clips).filter((c) => c.seq === shown.key).sort((a, b) => a.start - b.start)[0];
  return clip && curveFits(clip, shown.v) ? clip : null;
}

// While a curve is shown, what is changed at some places of it makes control points there (see curveCommit).
setCommitFilter((film, ops) => {
  const { shown } = useCurve.getState();
  const clip = curveClip(film, shown);
  let out = clip && shown ? curveCommit(film, ops, clip.id, shown.v) : ops;
  // The other curves of the sequences touched: a value given to all their pictures at once is their level.
  const seen = new Set<string>();
  for (const op of ops) {
    const c = op.type === "clip.update" ? film.clips[op.id] : undefined;
    if (!c?.seq || c.sound || seen.has(c.seq)) continue;
    seen.add(c.seq);
    const keyed = new Set(Object.values(film.clips).flatMap((x) => (x.seq === c.seq ? (x.keys ?? []) : [])));
    for (const v of PICTURE_CURVES) if (keyed.has(v) && !(clip && shown?.v === v && sequenceKey(clip) === c.seq)) out = curveCommit(film, out, c.id, v, false);
  }
  return out;
});

/** Shows the curve of `v` of the clip's sequence, or hides it when it is the one shown. */
export function toggleCurve(clip: Clip, v: CurveVar) {
  const key = sequenceKey(clip);
  const { shown } = useCurve.getState();
  useCurve.setState({ shown: shown?.key === key && shown.v === v ? null : { key, v } });
}

// Another film: no curve of the one before.
useEditor.subscribe((s, before) => {
  if (s.filmId !== before.filmId) useCurve.setState({ shown: null });
});

// App state lives here: a hot update would start an empty copy beside the old one.
import.meta.hot?.accept(() => location.reload());
