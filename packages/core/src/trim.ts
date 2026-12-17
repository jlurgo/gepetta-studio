import { type Clip, type FilmState, clipEnd, clipFrom, trackClips } from "./model";
import type { Op } from "./ops";

/** An end of a sequence: where it starts or where it ends. */
export type Edge = "start" | "end";

/**
 * What a trimmed sequence of pictures keeps out of sight: the pictures before
 * its start (`head`) and after its end (`tail`), in time order, each with the
 * cells it had. A piece with the id of the picture at that edge is the rest
 * of that picture (it was cut part way).
 */
export interface Stash {
  head: Clip[];
  tail: Clip[];
}

/** What names a clip's sequence: its sequence, or itself (a sound, a picture on its own). */
export function sequenceKey(clip: Clip): string {
  return clip.seq ?? clip.id;
}

/** The clips that make a sequence with this one in its track: of its sequence, one right after another. */
export function sequenceRun(film: FilmState, clip: Clip): Clip[] {
  if (!clip.seq) return [clip];
  const row = trackClips(film, clip.track);
  const i = row.findIndex((c) => c.id === clip.id);
  let a = i;
  let b = i;
  while (a > 0 && row[a - 1]!.seq === clip.seq && clipEnd(row[a - 1]!) === row[a]!.start) a--;
  while (b < row.length - 1 && row[b + 1]!.seq === clip.seq && row[b + 1]!.start === clipEnd(row[b]!)) b++;
  return row.slice(a, b + 1);
}

const cellsOf = (clips: Clip[]) => clips.reduce((n, c) => n + c.length, 0);

/**
 * How far an edge of the clip's sequence can be moved, in cells (negative:
 * to the left): no shorter than one cell, no further than what it keeps out
 * of sight (a sound: than the sound itself), nor over its neighbors.
 */
export function trimRoom(film: FilmState, clip: Clip, edge: Edge): { min: number; max: number } {
  const run = sequenceRun(film, clip);
  const start = run[0]!.start;
  const end = clipEnd(run.at(-1)!);
  const row = trackClips(film, clip.track);
  const { fps } = film.settings;
  const stash = film.stash?.[sequenceKey(clip)];
  if (edge === "end") {
    const next = row.find((c) => c.start >= end);
    const free = next ? next.start - end : Infinity;
    const more = clip.sound ? Math.max(0, Math.ceil((clip.sound.ref.duration - clip.sound.from) * fps - 1e-6) - clip.length) : cellsOf(stash?.tail ?? []);
    return { min: -(end - start - 1), max: Math.min(free, more) };
  }
  const before = row.filter((c) => clipEnd(c) <= start).at(-1);
  const free = start - (before ? clipEnd(before) : 0);
  const more = clip.sound ? Math.floor(clip.sound.from * fps + 1e-6) : cellsOf(stash?.head ?? []);
  return { min: -Math.min(free, more), max: end - start - 1 };
}

/**
 * Moves an edge of the clip's sequence `by` cells (as far as trimRoom lets),
 * trimming it: what goes past the edge is kept out of sight, and comes back
 * when the edge is moved out again. The rest of the sequence stays where it is.
 */
export function trimOps(film: FilmState, clip: Clip, edge: Edge, by: number): Op[] {
  const room = trimRoom(film, clip, edge);
  by = Math.max(room.min, Math.min(room.max, Math.round(by)));
  if (!by) return [];
  if (clip.sound) {
    if (edge === "end") return [{ type: "clip.update", id: clip.id, patch: { length: clip.length + by } }];
    const sliced = clipFrom(clip, by, film.settings.fps).sound!;
    const update: Op = { type: "clip.update", id: clip.id, patch: { sound: { ...sliced, from: Math.max(0, sliced.from) }, length: clip.length - by } };
    const move: Op = { type: "clip.move", moves: [{ id: clip.id, track: clip.track, start: clip.start + by }] };
    // Shorter first when it shrinks, so it never lands on itself.
    return by > 0 ? [update, move] : [move, update];
  }
  const key = sequenceKey(clip);
  const run = sequenceRun(film, clip).map((c) => ({ ...c }));
  const head = (film.stash?.[key]?.head ?? []).map((c) => ({ ...c }));
  const tail = (film.stash?.[key]?.tail ?? []).map((c) => ({ ...c }));
  if (edge === "end") {
    for (let n = -by; n > 0; ) {
      // Shrinking: pictures go from the end into the tail (the last one, part way).
      const last = run.at(-1)!;
      const take = Math.min(n, last.length);
      if (tail[0]?.id === last.id) tail[0].length += take;
      else tail.unshift({ ...last, length: take });
      if (take === last.length) run.pop();
      else last.length -= take;
      n -= take;
    }
    for (let n = by; n > 0 && tail.length; ) {
      const piece = tail[0]!;
      const take = Math.min(n, piece.length);
      const last = run.at(-1)!;
      if (last.id === piece.id) last.length += take;
      else run.push({ ...piece, track: clip.track, start: clipEnd(last), length: take });
      if (take === piece.length) tail.shift();
      else piece.length -= take;
      n -= take;
    }
  } else {
    for (let n = by; n > 0; ) {
      const first = run[0]!;
      const take = Math.min(n, first.length);
      if (head.at(-1)?.id === first.id) head.at(-1)!.length += take;
      else head.push({ ...first, length: take });
      if (take === first.length) run.shift();
      else {
        first.start += take;
        first.length -= take;
      }
      n -= take;
    }
    for (let n = -by; n > 0 && head.length; ) {
      const piece = head.at(-1)!;
      const take = Math.min(n, piece.length);
      const first = run[0]!;
      if (first.id === piece.id) {
        first.start -= take;
        first.length += take;
      } else run.unshift({ ...piece, track: clip.track, start: first.start - take, length: take });
      if (take === piece.length) head.pop();
      else piece.length -= take;
      n -= take;
    }
  }
  return [
    { type: "clip.remove", ids: sequenceRun(film, clip).map((c) => c.id) },
    { type: "clip.place", clips: run, label: "Recortar secuencia" },
    { type: "seq.stash", seq: key, stash: head.length || tail.length ? { head, tail } : null },
  ];
}

/** Pieces one after another; two of the same picture next to each other are one. */
function joined(pieces: Clip[]): Clip[] {
  const out: Clip[] = [];
  for (const p of pieces) {
    const last = out.at(-1);
    if (last?.id === p.id) last.length += p.length;
    else out.push({ ...p });
  }
  return out;
}

/** `count` cells of the pieces from the `from`-th on (a piece across an end: the part inside). */
function cut(pieces: Clip[], from: number, count: number): Clip[] {
  const out: Clip[] = [];
  let at = 0;
  for (const p of pieces) {
    const a = Math.max(from, at);
    const b = Math.min(from + count, at + p.length);
    if (b > a) out.push({ ...p, length: b - a });
    at += p.length;
  }
  return out;
}

/**
 * How far what a trimmed sequence shows can be slid under its edges, in cells
 * (positive: to the right, what was hidden before its start comes in).
 */
export function slipRoom(film: FilmState, clip: Clip): { min: number; max: number } {
  if (clip.sound) {
    const { fps } = film.settings;
    const after = Math.max(0, Math.ceil((clip.sound.ref.duration - clip.sound.from) * fps - 1e-6) - clip.length);
    return { min: -after, max: Math.floor(clip.sound.from * fps + 1e-6) };
  }
  const stash = film.stash?.[sequenceKey(clip)];
  return { min: -cellsOf(stash?.tail ?? []), max: cellsOf(stash?.head ?? []) };
}

/**
 * Slides what the clip's sequence shows `by` cells under its edges, which
 * stay where they are: what goes out on one side is kept out of sight, what
 * was hidden on the other comes in.
 */
export function slipOps(film: FilmState, clip: Clip, by: number): Op[] {
  const room = slipRoom(film, clip);
  by = Math.max(room.min, Math.min(room.max, Math.round(by)));
  if (!by) return [];
  if (clip.sound) {
    const from = Math.max(0, clip.sound.from - by / film.settings.fps);
    return [{ type: "clip.update", id: clip.id, patch: { sound: { ...clip.sound, from } } }];
  }
  const key = sequenceKey(clip);
  const before = sequenceRun(film, clip);
  const stash = film.stash?.[key] ?? { head: [], tail: [] };
  const all = joined([...stash.head, ...before, ...stash.tail]);
  const shown = cellsOf(before);
  const from = cellsOf(stash.head) - by;
  const head = cut(all, 0, from);
  const tail = cut(all, from + shown, Infinity);
  let at = before[0]!.start;
  const run = cut(all, from, shown).map((c) => {
    const placed = { ...c, track: clip.track, start: at };
    at += c.length;
    return placed;
  });
  return [
    { type: "clip.remove", ids: before.map((c) => c.id) },
    { type: "clip.place", clips: run, label: "Mover dentro del recorte" },
    { type: "seq.stash", seq: key, stash: head.length || tail.length ? { head, tail } : null },
  ];
}
