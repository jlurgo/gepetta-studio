import { type FilmState, type TrackId, exportedCells } from "@gepetta/core";
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  QUALITY_VERY_HIGH,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from "mediabunny";
import { mixSound } from "./audio";
import { renderCells } from "./frames";

export type VideoFormat = "mp4" | "webm";
export type VideoQuality = "medium" | "high" | "max";

export interface VideoExportOptions {
  format: VideoFormat;
  width: number;
  height: number;
  quality: VideoQuality;
  /** Only these tracks (e.g. one track on its own); all exported tracks when missing. */
  tracks?: TrackId[];
  /** Only the film's cells from `from` to `to` (both in, counted from 0); all of it when missing. */
  range?: { from: number; to: number };
  /** The picture players and file browsers show for the file; none when missing. */
  cover?: Cover;
}

/** The cells that go out, in order: the film's (there and back, in a ping-pong), or only the ones in a range. */
export function rangeCells(film: FilmState, range?: { from: number; to: number }): number[] {
  const cells = exportedCells(film);
  return range ? cells.filter((c) => c >= range.from && c <= range.to) : cells;
}

/** A cell of the film as it is exported, or a picture from outside it. */
export type Cover = { kind: "frame"; cell: number } | { kind: "image"; image: Blob };

/**
 * The cover drawn at the given size: the film's cell, or the outside picture
 * whole (bars on the sides when its shape is another).
 */
export async function drawCover(
  filmId: string,
  film: FilmState,
  cover: Cover,
  size: { width: number; height: number; tracks?: TrackId[]; res?: "original" | "proxy" },
): Promise<HTMLCanvasElement> {
  const { width, height } = size;
  if (cover.kind === "frame") {
    const cell = Math.min(Math.max(0, cover.cell), Math.max(0, film.length - 1));
    for await (const { canvas } of renderCells(filmId, film, { width, height, cells: [cell], tracks: size.tracks, res: size.res })) return canvas;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  if (cover.kind === "image") {
    const bitmap = await createImageBitmap(cover.image);
    const fit = Math.min(width / bitmap.width, height / bitmap.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, (width - bitmap.width * fit) / 2, (height - bitmap.height * fit) / 2, bitmap.width * fit, bitmap.height * fit);
    bitmap.close();
  }
  return canvas;
}

const QUALITY = { medium: QUALITY_MEDIUM, high: QUALITY_HIGH, max: QUALITY_VERY_HIGH };
const CODEC = { mp4: "avc", webm: "vp9" } as const;

export async function canExport(opts: VideoExportOptions): Promise<boolean> {
  return canEncodeVideo(CODEC[opts.format], { width: opts.width, height: opts.height });
}

/**
 * Renders every frame from the full-resolution originals. Held frames are
 * repeated so the file has a constant frame rate, which every player handles.
 */
export async function exportVideo(
  filmId: string,
  film: FilmState,
  opts: VideoExportOptions,
  progress: (done: number) => void,
): Promise<Blob> {
  // H.264 needs even dimensions.
  const width = opts.width - (opts.width % 2);
  const height = opts.height - (opts.height % 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const output = new Output({
    format: opts.format === "mp4" ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const source = new CanvasSource(canvas, { codec: CODEC[opts.format], bitrate: QUALITY[opts.quality] });
  const { fps } = film.settings;
  output.addVideoTrack(source, { frameRate: fps });
  // The sound tracks, mixed (a track exported on its own goes without them, unless it is one).
  const cells = rangeCells(film, opts.range);
  const sound = await mixSound(filmId, film, cells, opts.tracks);
  let audio: AudioBufferSource | null = null;
  if (sound) {
    const options = opts.format === "mp4" ? (["aac", "opus"] as const) : (["opus"] as const);
    let codec: (typeof options)[number] | null = null;
    for (const c of options) if (!codec && (await canEncodeAudio(c, { numberOfChannels: 2, sampleRate: sound.sampleRate }))) codec = c;
    if (codec) {
      audio = new AudioBufferSource({ codec, bitrate: 192e3 });
      output.addAudioTrack(audio);
    } else console.warn("[gepetta] export: no audio encoder");
  }
  if (opts.cover) {
    const drawn = await drawCover(filmId, film, opts.cover, { width, height, tracks: opts.tracks });
    const jpeg = await new Promise<Blob | null>((done) => drawn.toBlob(done, "image/jpeg", 0.9));
    if (jpeg) output.setMetadataTags({ images: [{ data: new Uint8Array(await jpeg.arrayBuffer()), mimeType: "image/jpeg", kind: "coverFront", name: "cover.jpg" }] });
  }
  await output.start();

  try {
    // A ping-pong goes there and back once (a player repeating it keeps going).
    // The canvas only changes when the picture does; a held one is added again.
    for await (const { index } of renderCells(filmId, film, { width, height, cells, tracks: opts.tracks, canvas })) {
      await source.add(index / fps, 1 / fps);
      progress(index + 1);
    }
    if (audio && sound) await audio.add(sound);
    await output.finalize();
  } catch (e) {
    await output.cancel();
    throw e;
  }
  const mime = opts.format === "mp4" ? "video/mp4" : "video/webm";
  return new Blob([output.target.buffer!], { type: mime });
}
