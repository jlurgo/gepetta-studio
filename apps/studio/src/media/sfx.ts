import type { GridCursor } from "../state/editor";
import { importSounds } from "../state/actions";
import { audio } from "./sound";

/**
 * The sound effects that come with the app (public/sfx, made by
 * scripts/sfx-library.mjs): categories of sounds, each in one or more takes.
 */
export interface SfxSound {
  name: string;
  /** Its takes, relative to sfx/. */
  files: string[];
}

export interface SfxCategory {
  id: string;
  name: string;
  sounds: SfxSound[];
}

/** What is dragged from the library to the timeline. */
export const SFX_DRAG = "application/x-gepetta-sfx";

const BASE = "sfx/";

let catalog: Promise<SfxCategory[]> | null = null;

/** A take of a collection kept in this computer (see the desktop part's sounds.ts), not of the ones the app ships. */
const isLocal = (file: string) => file.startsWith("local:");

/** A take's bytes: the app's own are fetched, this computer's are read by the desktop part. */
async function takeBytes(file: string): Promise<ArrayBuffer> {
  if (isLocal(file)) return window.gepetta!.sounds!.read(file);
  return (await fetch(BASE + file)).arrayBuffer();
}

/** The app's sounds, and after them the collections kept in this computer (when there are any). */
export function sfxCatalog(): Promise<SfxCategory[]> {
  catalog ??= Promise.all([
    fetch(`${BASE}catalogo.json`)
      .then((r) => r.json() as Promise<{ categories: SfxCategory[] }>)
      .then((c) => c.categories),
    window.gepetta?.sounds?.catalog().catch(() => []) ?? Promise.resolve([]),
  ]).then(([own, local]) => [...own, ...local]);
  catalog.catch(() => (catalog = null));
  return catalog;
}

const buffers = new Map<string, Promise<AudioBuffer>>();
let playing: AudioBufferSourceNode | null = null;

/** Plays a take to hear it (stopping the one before). */
export async function previewSfx(file: string) {
  let p = buffers.get(file);
  if (!p) {
    p = takeBytes(file).then((a) => audio().decodeAudioData(a));
    p.catch(() => buffers.delete(file));
    buffers.set(file, p);
  }
  const buffer = await p;
  playing?.stop();
  const ctx = audio();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.onended = () => playing === src && (playing = null);
  src.start();
  playing = src;
}

/** A take as a sound file named after its sound. */
export async function sfxFile(name: string, file: string): Promise<File> {
  const mp3 = /\.mp3$/i.test(file);
  const type = mp3 ? "audio/mpeg" : "audio/ogg";
  // No slashes nor colons in a file's name.
  return new File([await takeBytes(file)], `${name.replace(/[\\/:]/g, " ")}.${mp3 ? "mp3" : "ogg"}`, { type });
}

/** Puts a take in the film, from the cursor (or `at`), like an imported sound file. */
export async function insertSfx(name: string, file: string, at?: GridCursor) {
  await importSounds([await sfxFile(name, file)], at);
}
