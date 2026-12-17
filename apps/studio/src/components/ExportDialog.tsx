import { type FilmState, exportedCells, newId } from "@gepetta/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Cover, type VideoExportOptions, type VideoFormat, type VideoQuality, canExport, drawCover, exportVideo, rangeCells } from "../export/video";
import { saveBlob } from "../storage";
import { runTask, useBusy } from "../state/busy";
import { useEditor } from "../state/editor";
import { type Release, nextVersions, snapshotFilm } from "../state/releases";
import { Dialog } from "./Dialog";

const HEIGHTS = [
  { id: "film", label: "Original de la película" },
  { id: "2160", label: "4K (2160 p)" },
  { id: "1080", label: "Full HD (1080 p)" },
  { id: "720", label: "HD (720 p)" },
  { id: "480", label: "Liviano (480 p)" },
];

/** The cells picked in the timeline: its picked columns, pictures or cells, or else the cursor's. */
function pickedCells(): { from: number; to: number } {
  const { film, selection, columns, cursor } = useEditor.getState();
  const clips = selection.map((id) => film?.clips[id]).filter((c) => !!c);
  if (columns?.length) return { from: Math.min(...columns.map((c) => c.start)), to: Math.max(...columns.map((c) => c.end)) - 1 };
  if (clips.length) return { from: Math.min(...clips.map((c) => c.start)), to: Math.max(...clips.map((c) => c.start + c.length)) - 1 };
  return { from: cursor.cell, to: cursor.cell };
}

/** Name of a saved file from its path (desktop) or name (browser). */
function baseName(saved: string): string {
  return saved.split(/[\\/]/).pop() ?? saved;
}

/** The cover as it will look, small. */
function CoverPreview({ filmId, film, cover, tracks }: { filmId: string; film: FilmState; cover: Cover; tracks?: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const { width, height } = film.settings;
  const size = useMemo(() => ({ width: Math.round((width / height) * 180), height: 180 }), [width, height]);
  const only = tracks?.join(",");
  useEffect(() => {
    let stale = false;
    setFailed(false);
    drawCover(filmId, film, cover, { ...size, tracks: only ? only.split(",") : undefined, res: "proxy" }).then(
      (drawn) => !stale && ref.current?.getContext("2d")?.drawImage(drawn, 0, 0),
      () => !stale && setFailed(true),
    );
    return () => void (stale = true);
  }, [filmId, film, cover, size, only]);
  if (failed) return <p className="panel-error">No se pudo abrir esa imagen.</p>;
  return <canvas ref={ref} className="cover-preview" width={size.width} height={size.height} />;
}

/**
 * Exports the film (or, with `past`, a published version as it was). The
 * current film's export can be published as a new version.
 */
export function ExportDialog({ onClose, past }: { onClose(): void; past?: { film: FilmState; release: Release } }) {
  const current = useEditor((s) => s.film)!;
  const film = past?.film ?? current;
  const filmId = useEditor((s) => s.filmId)!;
  const releases = useEditor((s) => s.releases);
  const [format, setFormat] = useState<VideoFormat>(past?.release.export.format ?? "mp4");
  const [heightId, setHeightId] = useState(() => {
    const h = past?.release.export.height;
    return h === undefined || h === film.settings.height ? "film" : String(h);
  });
  const [quality, setQuality] = useState<VideoQuality>(past?.release.export.quality ?? "high");
  const [supported, setSupported] = useState<boolean | null>(null);
  /** "result": every visible exported track combined; "each": one file per track; else a track id. */
  const [what, setWhat] = useState<string>(past?.release.export.tracks?.[0] ?? "result");

  // The cover: none, a cell of the film (the one the cursor is on, to start), or a picture from outside.
  const [coverKind, setCoverKind] = useState<"none" | "frame" | "image">("none");
  const [coverCell, setCoverCell] = useState(() => Math.min(useEditor.getState().cursor.cell, Math.max(0, film.length - 1)));
  const [coverImage, setCoverImage] = useState<File | null>(null);
  const coverFile = useRef<HTMLInputElement>(null);
  const cover: Cover | undefined = useMemo(
    () => (coverKind === "frame" && film.length > 0 ? { kind: "frame", cell: coverCell } : coverKind === "image" && coverImage ? { kind: "image", image: coverImage } : undefined),
    [coverKind, coverCell, coverImage, film.length],
  );

  // Part of the film only: from one cell to another (shown from 1, as in the timeline).
  const [whole, setWhole] = useState(true);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(Math.max(1, film.length));
  const range = useMemo(() => {
    if (whole || film.length === 0) return undefined;
    const a = Math.max(1, Math.min(film.length, Math.round(from) || 1));
    const b = Math.max(a, Math.min(film.length, Math.round(to) || film.length));
    return { from: a - 1, to: b - 1 };
  }, [whole, from, to, film.length]);
  const count = rangeCells(film, range).length;

  // Publishing (current film only).
  const next = nextVersions(releases);
  const [publish, setPublish] = useState(false);
  const [bump, setBump] = useState<"major" | "minor" | "custom">(releases.length ? "minor" : "major");
  const [custom, setCustom] = useState(next.major);
  const [title, setTitle] = useState(film.settings.name);
  const [notes, setNotes] = useState("");
  const version = bump === "major" ? next.major : bump === "minor" ? next.minor : custom.trim();
  const canPublish = !past && what !== "each";

  const opts: VideoExportOptions = useMemo(() => {
    const { width, height } = film.settings;
    const h = heightId === "film" ? height : Number(heightId);
    return { format, quality, height: h, width: Math.round((width / height) * h) };
  }, [film.settings, heightId, format, quality]);

  useEffect(() => {
    setSupported(null);
    canExport(opts).then(setSupported, () => setSupported(false));
  }, [opts]);

  /** Exports and saves one file; returns what was saved, or null if cancelled. */
  async function exportOne(name: string, label: string, tracks?: string[]) {
    const blob = await runTask(label, count, (progress) => exportVideo(filmId, film, { ...opts, tracks, cover, range }, progress));
    if (!blob) return null;
    const saved = await saveBlob(blob, `${name}.${format}`);
    if (saved) useBusy.getState().notify(`Video guardado: ${saved}`);
    return saved ? { saved, size: blob.size } : null;
  }

  async function run() {
    onClose();
    const name = film.settings.name;
    if (what === "each") {
      // One file per track, top to bottom; stops if a save is cancelled.
      for (const t of [...film.tracks].reverse()) {
        if (!(await exportOne(`${name} - ${t.name}`, `Exportando "${t.name}"`, [t.id]))) break;
      }
      return;
    }
    const track = film.tracks.find((x) => x.id === what);
    const tracks = track ? [track.id] : undefined;
    const fileName = [name, track?.name, past ? `v${past.release.version}` : publish ? `v${version}` : null].filter(Boolean).join(" - ");

    if (!publish || !canPublish) {
      await exportOne(fileName, past ? `Exportando la versión ${past.release.version}` : "Exportando video", tracks);
      return;
    }
    // The film as it is when publishing, kept to export this version again later.
    const { history } = useEditor.getState();
    const snapshot = await snapshotFilm(filmId, film);
    const result = await exportOne(fileName, `Publicando la versión ${version}`, tracks);
    if (!result) return;
    useEditor.getState().addRelease({
      id: newId(),
      version,
      title: title.trim() || name,
      notes: notes.trim(),
      createdAt: Date.now(),
      entryId: history ? (history.entries[history.cursor - 1]?.id ?? null) : null,
      snapshot,
      export: { format, quality, width: opts.width, height: opts.height, ...(tracks && { tracks }) },
      file: { name: baseName(result.saved), path: window.gepetta ? result.saved : null, size: result.size },
    });
    useBusy.getState().notify(`Versión ${version} publicada`);
  }

  return (
    <Dialog title={past ? `Exportar la versión ${past.release.version}` : "Exportar video"} onClose={onClose}>
      {past && (
        <p className="hint">
          La película como estaba el {new Date(past.release.createdAt).toLocaleString("es-AR")}, aunque después haya cambiado.
        </p>
      )}
      <label className="control">
        <span>Qué exportar</span>
        <select value={what} onChange={(e) => setWhat(e.target.value)}>
          <option value="result">El resultado (todos los tracks que salen en la exportación)</option>
          <option value="each">Cada track por separado (un archivo por track)</option>
          {[...film.tracks].reverse().map((t) => (
            <option key={t.id} value={t.id}>
              Solo el track "{t.name}"
            </option>
          ))}
        </select>
      </label>
      <label className="control">
        <span>Qué parte</span>
        <select value={whole ? "all" : "range"} onChange={(e) => setWhole(e.target.value === "all")}>
          <option value="all">Toda la película</option>
          <option value="range">De un cuadro a otro</option>
        </select>
      </label>
      {!whole && (
        <div className="row export-range">
          <label>
            Desde el cuadro
            <input type="number" min={1} max={film.length} value={from} onChange={(e) => setFrom(Number(e.target.value))} />
          </label>
          <label>
            hasta el cuadro
            <input type="number" min={1} max={film.length} value={to} onChange={(e) => setTo(Number(e.target.value))} />
          </label>
          <button
            className="btn small"
            title="Los cuadros elegidos en la línea de tiempo (o el del cursor)"
            onClick={() => {
              const picked = pickedCells();
              setFrom(picked.from + 1);
              setTo(picked.to + 1);
            }}
          >
            Usar lo elegido
          </button>
        </div>
      )}
      <label className="control">
        <span>Formato</span>
        <select value={format} onChange={(e) => setFormat(e.target.value as VideoFormat)}>
          <option value="mp4">MP4 (H.264) — compatible con todo</option>
          <option value="webm">WebM (VP9) — para la web</option>
        </select>
      </label>
      <label className="control">
        <span>Tamaño</span>
        <select value={heightId} onChange={(e) => setHeightId(e.target.value)}>
          {HEIGHTS.map((h) => (
            <option key={h.id} value={h.id}>
              {h.label}
            </option>
          ))}
        </select>
      </label>
      <label className="control">
        <span>Calidad</span>
        <select value={quality} onChange={(e) => setQuality(e.target.value as VideoQuality)}>
          <option value="medium">Normal (archivo chico)</option>
          <option value="high">Alta</option>
          <option value="max">Máxima</option>
        </select>
      </label>
      <p className="hint">
        {opts.width}×{opts.height} · {film.settings.fps} cuadros/s · {(count / film.settings.fps).toFixed(1)} s · {count} cuadros{film.settings.pingpong ? " (ida y vuelta)" : ""}
      </p>

      <label className="control">
        <span>Portada (la imagen que muestra el archivo antes de reproducirlo)</span>
        <select value={coverKind} onChange={(e) => setCoverKind(e.target.value as typeof coverKind)}>
          <option value="none">Sin portada (la elige el reproductor)</option>
          <option value="frame">Un cuadro de la película</option>
          <option value="image">Una imagen de la compu</option>
        </select>
      </label>
      {coverKind === "frame" && film.length > 0 && (
        <label className="control">
          <span>
            Cuadro {coverCell + 1} de {film.length}
          </span>
          <input type="range" min={0} max={film.length - 1} step={1} value={coverCell} onChange={(e) => setCoverCell(Number(e.target.value))} />
        </label>
      )}
      {coverKind === "image" && (
        <div className="row">
          <button className="btn" onClick={() => coverFile.current?.click()}>
            {coverImage ? "Elegir otra imagen…" : "Elegir imagen…"}
          </button>
          {coverImage && <span className="hint">{coverImage.name}</span>}
          <input ref={coverFile} type="file" accept="image/*" hidden onChange={(e) => (setCoverImage(e.target.files?.[0] ?? null), (e.target.value = ""))} />
        </div>
      )}
      {cover && <CoverPreview filmId={filmId} film={film} cover={cover} tracks={film.tracks.some((t) => t.id === what) ? [what] : undefined} />}

      {canPublish && (
        <fieldset className="publish">
          <label className="control toggle">
            <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
            <span>
              <strong>Publicar como versión</strong> — queda en «Versiones» con la fecha, el archivo y la película como está ahora
            </span>
          </label>
          {publish && (
            <>
              <div className="control">
                <span>Número</span>
                <div className="segmented">
                  <button className={bump === "major" ? "active" : ""} onClick={() => setBump("major")} title="Una versión nueva">
                    Nueva {next.major}
                  </button>
                  {releases.length > 0 && (
                    <button className={bump === "minor" ? "active" : ""} onClick={() => setBump("minor")} title="Una revisión de la última">
                      Revisión {next.minor}
                    </button>
                  )}
                  <button className={bump === "custom" ? "active" : ""} onClick={() => setBump("custom")}>
                    Otro
                  </button>
                </div>
                {bump === "custom" && <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Ej.: 1.0-taller" />}
              </div>
              <label className="control">
                <span>Título</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="control">
                <span>Notas (qué cambió, para quién es…)</span>
                <textarea value={notes} rows={3} onChange={(e) => setNotes(e.target.value)} />
              </label>
              {releases.some((r) => r.version === version) && <p className="panel-error">Ya hay una versión {version}.</p>}
            </>
          )}
        </fieldset>
      )}

      {supported === false && <p className="panel-error">Este equipo no puede codificar ese formato a ese tamaño. Probá otro.</p>}
      <div className="row end">
        <button className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="btn primary"
          disabled={!supported || film.length === 0 || (coverKind === "image" && !coverImage) || (publish && canPublish && (!version || releases.some((r) => r.version === version)))}
          onClick={run}
        >
          {publish && canPublish ? `Exportar y publicar ${version}` : "Exportar"}
        </button>
      </div>
    </Dialog>
  );
}
