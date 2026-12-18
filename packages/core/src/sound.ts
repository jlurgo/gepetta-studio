import { groupChain } from "./groups";
import { cellIndex, clipIn } from "./layers";
import { clipAt } from "./model";
import type { Clip, FilmState, Track, TrackId } from "./model";

const contents = new WeakMap<FilmState, { sound: Set<TrackId>; pictures: Set<TrackId> }>();

/** Which tracks have sound in them and which have pictures (a track may have both, one after the other). */
export function trackContents(film: FilmState): { sound: Set<TrackId>; pictures: Set<TrackId> } {
  let got = contents.get(film);
  if (!got) {
    got = { sound: new Set(), pictures: new Set() };
    for (const id in film.clips) {
      const c = film.clips[id]!;
      (c.sound ? got.sound : got.pictures).add(c.track);
    }
    contents.set(film, got);
  }
  return got;
}

/** Whether a track holds sound: it has some, or, still empty, it was made for sound (Track.kind). */
export function holdsSound(film: FilmState, track: Track): boolean {
  const got = trackContents(film);
  return got.sound.has(track.id) || (track.kind === "sound" && !got.pictures.has(track.id));
}

/** Whether a track holds pictures: it has some, or, still empty, it was not made for sound. */
export function holdsPictures(film: FilmState, track: Track): boolean {
  const got = trackContents(film);
  return got.pictures.has(track.id) || (track.kind !== "sound" && !got.sound.has(track.id));
}

/** Whether a cell is one of sound: it has sound, or it is empty in a track that holds sound and no pictures. */
export function soundCell(film: FilmState, track: Track, cell: number): boolean {
  const clip = clipAt(film, track.id, cell);
  return clip ? !!clip.sound : holdsSound(film, track) && !holdsPictures(film, track);
}

/** A track's sound is heard: it is not silenced, nor is any group it is in. */
export function trackSounds(film: FilmState, track: Track): boolean {
  return track.visible && !groupChain(film, track.group).some((g) => g.muted);
}

/** A sound track's volume: its own, times that of every group it is in. */
export function trackVolume(film: FilmState, track: Track): number {
  return groupChain(film, track.group).reduce((v, g) => v * (g.volume ?? 1), track.opacity);
}

/** A stretch of sound to play: `clip`'s slices from `cell` on, `count` of them, from the `at`-th cell played. */
export interface SoundRun {
  track: TrackId;
  clip: Clip;
  at: number;
  cell: number;
  count: number;
}

/** How low a track that ducks goes while others sound. */
export const DUCKED = 0.3;

/**
 * Whether a track that ducks (see Track.duck) is down at a cell: some other
 * sound track that sounds, and does not duck itself, has sound there.
 */
export function duckedAt(film: FilmState, index: ReturnType<typeof cellIndex>, track: Track, cell: number, heard: (t: Track) => boolean = (t) => trackSounds(film, t)): boolean {
  if (!track.duck) return false;
  return film.tracks.some((t) => t.id !== track.id && !t.duck && heard(t) && !!clipIn(index.get(t.id) ?? [], cell)?.sound);
}

/**
 * What sounds while the given cells play one after another: for each sound
 * track (heard, and among `tracks` when given), runs of its slices. Cells
 * that follow each other in the same clip make one run, so it plays on
 * without a cut.
 */
export function soundRuns(film: FilmState, cells: readonly number[], tracks?: readonly TrackId[]): SoundRun[] {
  const index = cellIndex(film);
  const runs: SoundRun[] = [];
  for (const track of film.tracks) {
    if (!trackSounds(film, track) || (tracks && !tracks.includes(track.id))) continue;
    const list = index.get(track.id) ?? [];
    let run: SoundRun | null = null;
    cells.forEach((cell, at) => {
      const clip = clipIn(list, cell);
      if (run && clip?.id === run.clip.id && cell === run.cell + run.count) {
        run.count++;
        return;
      }
      run = clip?.sound ? { track: track.id, clip, at, cell, count: 1 } : null;
      if (run) runs.push(run);
    });
  }
  return runs;
}
