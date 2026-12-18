import { CELL_VALUES, type CellValues, type Clip, type ClipId, type FilmState, IDENTITY_TRANSFORM } from "./model";
import { type Op, applyOp } from "./ops";
import { sequenceRun } from "./trim";

/**
 * What of a sequence can follow a curve along it. Pictures: how see-through,
 * the color adjustments, and where, how big and how turned each one is. A
 * sound: the volume and the speaker of each of its cells.
 */
export type CurveVar = "opacity" | "brightness" | "contrast" | "saturation" | "blacks" | "gamma" | "whites" | "x" | "y" | "scale" | "rotation" | CellValues;

export const PICTURE_CURVES = ["opacity", "brightness", "contrast", "saturation", "blacks", "gamma", "whites", "x", "y", "scale", "rotation"] as const satisfies readonly CurveVar[];
export const SOUND_CURVES = ["gains", "pans", "pitches", "lows", "mids", "highs", "echoes", "rooms"] as const satisfies readonly CurveVar[];

/** The values a curve can take (none: any). */
export const CURVE_RANGE: Partial<Record<CurveVar, { min: number; max: number }>> = {
  opacity: { min: 0, max: 1 },
  brightness: { min: -1, max: 1 },
  contrast: { min: -1, max: 1 },
  saturation: { min: -1, max: 1 },
  blacks: { min: 0, max: 0.9 },
  gamma: { min: -1, max: 1 },
  whites: { min: 0, max: 0.9 },
  gains: { min: 0, max: 2 },
  pans: { min: -1, max: 1 },
  pitches: { min: -12, max: 12 },
  lows: { min: -18, max: 18 },
  mids: { min: -18, max: 18 },
  highs: { min: -18, max: 18 },
  echoes: { min: 0, max: 1 },
  rooms: { min: 0, max: 1 },
};

const SOUND_DEFAULT = CELL_VALUES;
const isSound = (v: CurveVar): v is CellValues => v in CELL_VALUES;
const isEffect = (v: CurveVar): v is "brightness" | "contrast" | "saturation" | "blacks" | "gamma" | "whites" => ["brightness", "contrast", "saturation", "blacks", "gamma", "whites"].includes(v);

/**
 * A place of a sequence's curve: a picture (at its first cell) or a cell of a
 * sound. A control point (`key`) holds its value; the places between two
 * control points go from one's value to the other's.
 */
export interface CurvePoint {
  clip: ClipId;
  cell: number;
  value: number;
  key: boolean;
}

function clamp(v: CurveVar, value: number): number {
  const range = CURVE_RANGE[v];
  return range ? Math.max(range.min, Math.min(range.max, value)) : value;
}

function pictureValue(c: Clip, v: Exclude<CurveVar, CellValues>): number {
  if (v === "opacity") return c.opacity;
  if (isEffect(v)) return c.look?.effects?.find((e) => e.kind === v)?.amount ?? 0;
  return (c.transform ?? IDENTITY_TRANSFORM)[v];
}

/** Whether a sequence's curve of `v` makes sense for the clip (pictures and sounds have their own). */
export function curveFits(clip: Clip, v: CurveVar): boolean {
  return isSound(v) === !!clip.sound;
}

/** The sound clips a sound's curve goes along: itself, or every part of its sequence. */
function soundParts(film: FilmState, clip: Clip): Clip[] {
  return clip.seq ? sequenceRun(film, clip).filter((c) => c.sound) : [clip];
}

/** The curve of `v` along the clip's sequence, place by place (a sound: along that sound). */
export function curvePoints(film: FilmState, clip: Clip, v: CurveVar): CurvePoint[] {
  if (!curveFits(clip, v)) return [];
  if (isSound(v)) {
    // A sound in parts (a cell was taken from its middle, or sounds were joined): along all of them.
    return soundParts(film, clip).flatMap((c) => {
      const keys = new Set(c.sound!.keys?.[v] ?? []);
      return Array.from({ length: c.length }, (_, i) => ({ clip: c.id, cell: c.start + i, value: c.sound![v]?.[i] ?? SOUND_DEFAULT[v], key: keys.has(i) }));
    });
  }
  return sequenceRun(film, clip).map((c) => ({ clip: c.id, cell: c.start, value: pictureValue(c, v), key: !!c.keys?.includes(v) }));
}

/** The places between two control points, each part way from one's value to the other's (by its cell). */
export function relax(points: CurvePoint[]): CurvePoint[] {
  const out = points.map((p) => ({ ...p }));
  let last = -1;
  out.forEach((p, i) => {
    if (!p.key) return;
    if (last >= 0) {
      const a = out[last]!;
      for (let k = last + 1; k < i; k++) out[k]!.value = a.value + ((p.value - a.value) * (out[k]!.cell - a.cell)) / (p.cell - a.cell || 1);
    }
    last = i;
  });
  return out;
}

/** The ops that leave the curve as `next` (the same places as it has now). */
function writeOps(film: FilmState, clip: Clip, v: CurveVar, next: CurvePoint[]): Op[] {
  const now = curvePoints(film, clip, v);
  if (isSound(v)) {
    return soundParts(film, clip).flatMap((c): Op[] => {
      const mine = next.filter((p) => p.clip === c.id);
      const was = now.filter((p) => p.clip === c.id);
      if (mine.every((p, i) => p.value === was[i]!.value && p.key === was[i]!.key)) return [];
      const keys = { ...c.sound!.keys, [v]: mine.flatMap((p, i) => (p.key ? [i] : [])) };
      if (!keys[v]!.length) delete keys[v];
      const { keys: _, ...sound } = c.sound!;
      return [{ type: "clip.update", id: c.id, patch: { sound: { ...sound, [v]: mine.map((p) => p.value), ...(Object.keys(keys).length && { keys }) } } }];
    });
  }
  const ops: Op[] = [];
  next.forEach((p, i) => {
    const c = film.clips[p.clip]!;
    if (p.value !== now[i]!.value) {
      if (v === "opacity") ops.push({ type: "clip.update", id: c.id, patch: { opacity: p.value } });
      else if (isEffect(v)) {
        const effects = [...(c.look?.effects ?? []).filter((e) => e.kind !== v), ...(p.value ? [{ kind: v, amount: p.value }] : [])];
        ops.push({ type: "clip.update", id: c.id, patch: { look: { ...c.look, effects } } });
      } else ops.push({ type: "clip.update", id: c.id, patch: { transform: { ...c.transform, [v]: p.value } } });
    }
    if (p.key !== now[i]!.key) {
      const keys = p.key ? [...(c.keys ?? []), v] : (c.keys ?? []).filter((k) => k !== v);
      ops.push({ type: "clip.update", id: c.id, patch: { keys: keys.length ? keys : undefined } });
    }
  });
  return ops;
}

const same = (a: Pick<CurvePoint, "clip" | "cell">, b: Pick<CurvePoint, "clip" | "cell">) => a.clip === b.clip && a.cell === b.cell;

/** The curve with a control point of `value` at a place of it (the places up to the next control points follow). */
export function withPoint(points: CurvePoint[], v: CurveVar, at: Pick<CurvePoint, "clip" | "cell">, value: number): CurvePoint[] {
  return relax(points.map((p) => (same(p, at) ? { ...p, value: clamp(v, value), key: true } : p)));
}

/** Puts a control point on the curve of `v` of the clip's sequence, with a value. */
export function setPointOps(film: FilmState, clip: Clip, v: CurveVar, at: Pick<CurvePoint, "clip" | "cell">, value: number): Op[] {
  return writeOps(film, clip, v, withPoint(curvePoints(film, clip, v), v, at, value));
}

/** Takes a control point out: its place goes back to follow the ones around it. */
export function removePointOps(film: FilmState, clip: Clip, v: CurveVar, at: Pick<CurvePoint, "clip" | "cell">): Op[] {
  return writeOps(film, clip, v, relax(curvePoints(film, clip, v).map((p) => (same(p, at) ? { ...p, key: false } : p))));
}

/** Takes every control point out of the curve: each place keeps the value it has, on its own. */
export function clearPointsOps(film: FilmState, clip: Clip, v: CurveVar): Op[] {
  return writeOps(film, clip, v, curvePoints(film, clip, v).map((p) => ({ ...p, key: false })));
}

/** Moves the whole curve up or down by `delta`, its shape as it is (as far as the values go). */
export function shiftCurveOps(film: FilmState, clip: Clip, v: CurveVar, delta: number): Op[] {
  return writeOps(film, clip, v, curvePoints(film, clip, v).map((p) => ({ ...p, value: clamp(v, p.value + delta) })));
}

/**
 * A change about to be kept while the curve of `v` of a sequence is being
 * worked on: what it changes at some places of the curve makes control points
 * there (the places between control points follow); changing every place at
 * once moves the whole curve, by what its first place moves. Returns the ops
 * to keep instead. Without `points` only the last holds (a curve that is not
 * the one being worked on: its level still moves it whole).
 */
export function curveCommit(film: FilmState, ops: Op[], clipId: ClipId, v: CurveVar, points = true): Op[] {
  const clip = film.clips[clipId];
  if (!clip || !curveFits(clip, v)) return ops;
  let after: FilmState;
  try {
    after = ops.reduce(applyOp, film);
  } catch {
    return ops;
  }
  const then = after.clips[clipId];
  if (!then) return ops;
  const before = curvePoints(film, clip, v);
  const now = curvePoints(after, then, v);
  if (before.length !== now.length || before.some((p, i) => !same(p, now[i]!))) return ops;
  const changed = now.map((p, i) => p.value !== before[i]!.value);
  const count = changed.filter(Boolean).length;
  if (!count) return ops;
  let next: CurvePoint[];
  if (count === now.length && now.length > 1) {
    const delta = now[0]!.value - before[0]!.value;
    next = before.map((p) => ({ ...p, value: clamp(v, p.value + delta) }));
  } else if (!points) return ops;
  else next = relax(now.map((p, i) => (changed[i] ? { ...p, key: true } : p)));
  return [...ops, ...writeOps(after, then, v, next)];
}
