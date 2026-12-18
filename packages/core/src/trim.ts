import { CELL_VALUES, type CellValues, type Clip, type FilmState, clipEnd, clipFrom, soundRate, trackClips } from "./model";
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
  /**
   * Pictures left out because the sequence was squeezed into fewer cells than
   * it has pictures, each with the picture it goes after (null: before all).
   */
  skipped?: { after: string | null; clip: Clip }[];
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
  clip = edgePiece(film, clip, edge);
  const run = clip.sound ? [clip] : sequenceRun(film, clip);
  const start = run[0]!.start;
  const end = clipEnd(run.at(-1)!);
  const row = trackClips(film, clip.track);
  // A sound's cells per second of it (fewer when it plays faster).
  const fps = film.settings.fps / soundRate(clip);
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
  clip = edgePiece(film, clip, edge);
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
    stashOp(film, key, { head, tail }),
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
  // Sounds joined in a sequence are slid one by one (each picked on its own), not all at once.
  if (clip.sound && sequenceRun(film, clip).length > 1) return { min: 0, max: 0 };
  if (clip.sound) {
    const fps = film.settings.fps / soundRate(clip);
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
    const from = Math.max(0, clip.sound.from - (by * soundRate(clip)) / film.settings.fps);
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
    stashOp(film, key, { head, tail }),
  ];
}

/** The op that leaves a sequence's stash as given (what it does not say stays; nothing kept: no stash). */
function stashOp(film: FilmState, key: string, patch: Partial<Stash>): Op {
  const stash = { head: [], tail: [], ...film.stash?.[key], ...patch };
  if (!stash.skipped?.length) delete stash.skipped;
  return { type: "seq.stash", seq: key, stash: stash.head.length || stash.tail.length || stash.skipped ? stash : null };
}

/** The slowest and the fastest a sound can be made by stretching it. */
export const SOUND_RATES = { min: 0.25, max: 4 } as const;

/**
 * How far an edge of the clip's sequence can be moved to squeeze or stretch
 * it, in cells: a cell of it stays, it does not go over its neighbors, and a
 * sound gets no slower nor faster than SOUND_RATES.
 */
export function stretchRoom(film: FilmState, clip: Clip, edge: Edge): { min: number; max: number } {
  clip = edgePiece(film, clip, edge);
  const run = clip.sound ? [clip] : sequenceRun(film, clip);
  const start = run[0]!.start;
  const end = clipEnd(run.at(-1)!);
  const row = trackClips(film, clip.track);
  const next = row.find((c) => c.start >= end);
  const before = row.filter((c) => clipEnd(c) <= start).at(-1);
  const free = edge === "end" ? (next ? next.start - end : Infinity) : start - (before ? clipEnd(before) : 0);
  let shortest = 1;
  let longest = end - start + free;
  if (clip.sound) {
    const cells = clip.length * soundRate(clip);
    shortest = Math.max(1, Math.ceil(cells / SOUND_RATES.max - 1e-6));
    longest = Math.min(longest, Math.floor(cells / SOUND_RATES.min + 1e-6));
  }
  const length = end - start;
  // The start edge moves the other way: to the left makes it longer.
  return edge === "end" ? { min: Math.min(0, shortest - length), max: Math.max(0, longest - length) } : { min: Math.min(0, length - longest), max: Math.max(0, length - shortest) };
}

/**
 * Moves an edge of the clip's sequence `by` cells, squeezing or stretching
 * it: all of it goes in the cells it is left with. Pictures share them alike
 * (with fewer cells than pictures, some are left out, and come back when
 * there is room again); a sound plays faster or slower, and so higher or lower.
 */
export function stretchOps(film: FilmState, clip: Clip, edge: Edge, by: number): Op[] {
  clip = edgePiece(film, clip, edge);
  const room = stretchRoom(film, clip, edge);
  by = Math.max(room.min, Math.min(room.max, Math.round(by)));
  if (!by) return [];
  if (clip.sound) {
    const length = clip.length + (edge === "end" ? by : -by);
    const rate = (soundRate(clip) * clip.length) / length;
    const { rate: _, ...sound } = clip.sound;
    const update: Op = { type: "clip.update", id: clip.id, patch: { length, sound: Math.abs(rate - 1) < 1e-6 ? sound : { ...sound, rate } } };
    if (edge === "end") return [update];
    const move: Op = { type: "clip.move", moves: [{ id: clip.id, track: clip.track, start: clip.start + by }] };
    return by > 0 ? [update, move] : [move, update];
  }
  const key = sequenceKey(clip);
  const before = sequenceRun(film, clip);
  // Every picture of it in order: the ones shown, and among them the ones left out.
  const all: Clip[] = before.map((c) => ({ ...c }));
  const away: NonNullable<Stash["skipped"]> = [];
  for (const s of film.stash?.[key]?.skipped ?? []) {
    const i = s.after === null ? -1 : all.findIndex((c) => c.id === s.after);
    if (s.after !== null && i < 0) away.push(s);
    else all.splice(i + 1, 0, { ...s.clip });
  }
  const length = clipEnd(before.at(-1)!) - before[0]!.start + (edge === "end" ? by : -by);
  const start = edge === "end" ? before[0]!.start : before[0]!.start + by;
  const run: Clip[] = [];
  const skipped = away;
  all.forEach((c, i) => {
    const a = Math.floor((i * length) / all.length);
    const b = Math.floor(((i + 1) * length) / all.length);
    if (b > a) run.push({ ...c, track: clip.track, start: start + a, length: b - a });
    else skipped.push({ after: all[i - 1]?.id ?? null, clip: c });
  });
  return [{ type: "clip.remove", ids: before.map((c) => c.id) }, { type: "clip.place", clips: run, label: "Comprimir o expandir secuencia" }, stashOp(film, key, { skipped })];
}

/** Of sounds joined in a sequence, the one at an edge (trimming or stretching the sequence there is trimming or stretching it). */
function edgePiece(film: FilmState, clip: Clip, edge: Edge): Clip {
  if (!clip.sound || !clip.seq) return clip;
  const run = sequenceRun(film, clip);
  return edge === "end" ? run.at(-1)! : run[0]!;
}

/**
 * Cuts the clip's sequence in two at `cell` (inside it): what is from there
 * on becomes another sequence, `seq`. A picture or a sound across the cut is
 * split, its second part being `id`.
 */
export function cutOps(film: FilmState, clip: Clip, cell: number, seq: string, id: string): Op[] {
  const run = sequenceRun(film, clip);
  if (cell <= run[0]!.start || cell >= clipEnd(run.at(-1)!)) return [];
  const ops: Op[] = [];
  const after = run.filter((c) => c.start >= cell).map((c) => c.id);
  const across = run.find((c) => c.start < cell && clipEnd(c) > cell);
  // On its own from the cut on, a sound needs no sequence (it is one); pictures do.
  const loose = !!clip.sound && after.length + (across ? 1 : 0) === 1;
  if (across) {
    const by = cell - across.start;
    const { seq: _, ...rest } = clipFrom(across, by, film.settings.fps);
    ops.push({ type: "clip.update", id: across.id, patch: { length: by } });
    ops.push({ type: "clip.place", clips: [{ ...rest, ...(!loose && { seq }), id, start: cell, length: across.length - by }], label: "Cortar la secuencia" });
  }
  for (const other of after) ops.push({ type: "clip.update", id: other, patch: { seq: loose ? undefined : seq } });
  // What was hidden past the end goes with the second part.
  const key = sequenceKey(clip);
  const stash = film.stash?.[key];
  if (stash?.tail.length) {
    ops.push(stashOp(film, key, { tail: [] }));
    ops.push({ type: "seq.stash", seq: loose ? (across ? id : after[0]!) : seq, stash: { head: [], tail: stash.tail } });
  }
  return ops;
}

/**
 * The sequence right before or right after the clip's in its track, touching
 * it and of its kind (pictures with pictures, sound with sound): its clip at
 * that side, to join them. None: null.
 */
export function neighbor(film: FilmState, clip: Clip, side: Edge): Clip | null {
  const run = sequenceRun(film, clip);
  const row = trackClips(film, clip.track);
  const other = side === "end" ? row.find((c) => c.start === clipEnd(run.at(-1)!)) : row.find((c) => clipEnd(c) === run[0]!.start);
  return other && !!other.sound === !!clip.sound ? other : null;
}

/**
 * Joins the clip's sequence with the one right after it (see neighbor) in
 * one: the first one's, or `seq` when it had none. A sound cut in two that is
 * whole again becomes one sound. What each hid where they meet is let go.
 */
export function joinOps(film: FilmState, clip: Clip, seq: string): Op[] {
  const next = neighbor(film, clip, "end");
  if (!next) return [];
  const first = sequenceRun(film, clip);
  const second = sequenceRun(film, next);
  const a = first.at(-1)!;
  const b = second[0]!;
  const ops: Op[] = [];
  const { fps } = film.settings;
  const whole = a.sound && b.sound && a.sound.ref.original === b.sound.ref.original && soundRate(a) === soundRate(b) && Math.abs(a.sound.from + (a.length * soundRate(a)) / fps - b.sound.from) < 0.5 / fps;
  const to = clip.seq ?? (whole && first.length === 1 && second.length === 1 ? undefined : seq);
  if (whole) {
    // The two halves of one sound: one clip again, each cell with its volume and speaker.
    const sound = { ...a.sound! };
    for (const what of Object.keys(CELL_VALUES) as CellValues[]) {
      const fill = CELL_VALUES[what];
      if (a.sound![what] || b.sound![what]) sound[what] = [...Array.from({ length: a.length }, (_, i) => a.sound![what]?.[i] ?? fill), ...(b.sound![what] ?? [])];
    }
    ops.push({ type: "clip.remove", ids: [b.id] }, { type: "clip.update", id: a.id, patch: { length: a.length + b.length, sound } });
  }
  for (const c of [...first, ...second]) if (!(whole && c.id === b.id) && c.seq !== to) ops.push({ type: "clip.update", id: c.id, patch: { seq: to } });
  const keys = [sequenceKey(clip), sequenceKey(next)];
  const head = film.stash?.[keys[0]!]?.head ?? [];
  const tail = film.stash?.[keys[1]!]?.tail ?? [];
  for (const k of keys) if (film.stash?.[k] && k !== to) ops.push({ type: "seq.stash", seq: k, stash: null });
  if (to && (head.length || tail.length || film.stash?.[to])) ops.push({ type: "seq.stash", seq: to, stash: head.length || tail.length ? { head, tail } : null });
  return ops;
}
