import type { GridCursor } from "./editor";

/**
 * Where each input's live cell was in each film (a camera's, a microphone's),
 * to put it back there when the film opens again with that input. Kept in
 * this computer only: a convenience.
 */
const KEY = "gepetta.liveCells";
/** Films remembered (the ones used last). */
const FILMS = 40;

type Saved = Record<string, Record<string, GridCursor>>;

function load(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved;
  } catch {
    return {};
  }
}

/** The cell an input (by a name that stays: see cameraKey, micKey) had in a film, if it had one. */
export function recallCell(filmId: string, input: string): GridCursor | null {
  const at = load()[filmId]?.[input];
  return at && typeof at.track === "string" && Number.isInteger(at.cell) ? at : null;
}

export function rememberCell(filmId: string, input: string, at: GridCursor) {
  try {
    const saved = load();
    const was = saved[filmId]?.[input];
    if (was?.track === at.track && was.cell === at.cell) return;
    // Put last: the films used last are the ones kept.
    const film = { ...saved[filmId], [input]: { track: at.track, cell: at.cell } };
    delete saved[filmId];
    saved[filmId] = film;
    const ids = Object.keys(saved);
    for (const id of ids.slice(0, Math.max(0, ids.length - FILMS))) delete saved[id];
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Only a convenience.
  }
}
