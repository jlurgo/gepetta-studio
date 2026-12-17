import { type Clip, type ClipId, type Edge, clipEnd, cutOps, joinOps, neighbor, newId, sequenceRun } from "@gepetta/core";
import { create } from "zustand";
import { useEditor } from "./editor";
import { useLayers } from "./layers";

/** Two sequences left touching by a move: whether to join them is asked in the timeline. */
export const useJoinAsk = create<{ ask: { clip: ClipId; side: Edge } | null }>(() => ({ ask: null }));

/** Whether the clip's sequence can be cut at a cell (inside it, not at an end). */
export function canCutAt(clip: Clip, track: string, cell: number): boolean {
  const film = useEditor.getState().film;
  if (!film || clip.track !== track) return false;
  const run = sequenceRun(film, clip);
  return cell > run[0]!.start && cell < clipEnd(run.at(-1)!);
}

/** Cuts the clip's sequence in two at the cursor; the first part stays picked. */
export function cutAtCursor(clip: Clip) {
  const { film, cursor, commit } = useEditor.getState();
  if (!film || !canCutAt(clip, cursor.track, cursor.cell)) return;
  const ops = cutOps(film, clip, cursor.cell, newId(), newId());
  if (!ops.length) return;
  commit(ops, clip.sound ? "Cortar el sonido en dos" : "Cortar la secuencia en dos");
  pick(sequenceRun(useEditor.getState().film!, useEditor.getState().film!.clips[sequenceRun(film, clip)[0]!.id]!));
}

/** Joins the clip's sequence with the one touching it at that side; the joined one stays picked. */
export function joinWith(clip: Clip, side: Edge) {
  const { film, commit } = useEditor.getState();
  const other = film && neighbor(film, clip, side);
  if (!film || !other) return;
  const first = side === "end" ? clip : other;
  const ops = joinOps(film, first, newId());
  if (!ops.length) return;
  commit(ops, clip.sound ? "Unir los sonidos" : "Unir las secuencias");
  const now = useEditor.getState().film!;
  const kept = now.clips[sequenceRun(film, first)[0]!.id];
  if (kept) pick(sequenceRun(now, kept));
}

function pick(run: Clip[]) {
  const first = run[0];
  if (!first) return;
  useEditor.getState().setSelection(run.map((c) => c.id));
  if (first.seq && !first.sound) useLayers.getState().showSequence(first.seq);
  else useLayers.getState().showClip(first.track);
}

/** After a sequence was moved: if it now touches another, asks whether to join them. */
export function askToJoin(id: ClipId) {
  const film = useEditor.getState().film;
  const clip = film?.clips[id];
  if (!film || !clip) return;
  const side = (["start", "end"] as const).find((s) => neighbor(film, clip, s));
  useJoinAsk.setState({ ask: side ? { clip: id, side } : null });
}

// App state lives here: a hot update would start an empty copy beside the old one.
import.meta.hot?.accept(() => location.reload());
