import { VersionButton } from "./About";
import { Splitter } from "./Splitter";
import { usePanels } from "../state/panels";
import { currentSettings, hasSettings, usePaint } from "../state/paint";
import { StageTools, TOOLS } from "./StageTools";
import { type FilmState, cellsInColumns, clipAt } from "@gepetta/core";
import { useEffect, useRef, useState } from "react";
import {
  shoot,
  changeHold,
  copyCells,
  cutCells,
  deleteBack,
  deleteRun,
  goToLive,
  spaceBar,
  moveCursor,
  moveToEdge,
  pasteCells,
  pickWholeTrack,
  moveRow,
  deleteSelected,
  duplicateSelected,
  nudgeSelected,
  readyRigs,
  spanCells,
  stopAllRecordings } from "../state/actions";
import { useLasso } from "../state/lasso";
import { useGamepad } from "../state/gamepad";
import { useCamera } from "../state/camera";
import { useEditor } from "../state/editor";
import { useGuides } from "../state/guides";
import { useLayers } from "../state/layers";
import { selectStrokes, useStrokes } from "../state/strokes";
import { LibraryColumn, useLibraryOpen } from "./LibraryPanel";
import { ToolPanel } from "./ToolPanel";
import { GuidesControl } from "./GuidesControl";
import { DetailPanel } from "./TrackPanel";
import { ErrorBoundary } from "./ErrorBoundary";
import { ExportDialog } from "./ExportDialog";
import { VersionsDialog } from "./VersionsDialog";
import type { Release } from "../state/releases";
import { HistoryPanel } from "./HistoryPanel";
import { fitStage, zoomBy } from "../state/stageView";
import { Icon } from "./Icon";
import { Stage } from "./Stage";
import { FORMATS, formatOf, ratioLabel } from "./formats";
import { Timeline, hoveredCell } from "./Timeline";
import { groupPicked, ungroup, useGroups } from "../state/groups";
import { cancelPickingMic, startMics, stopMics, stopRecording as stopMicRecording, useMics } from "../state/mics";
import { ToysDialog } from "./ToysDialog";
import { ALT } from "./keys";
import { LibraryVideoDialog } from "./VideoImportDialog";

const FPS_OPTIONS = [6, 8, 10, 12, 15, 24, 25, 30];

const NON_TEXT_INPUTS = ["range", "checkbox", "radio", "button", "color", "file"];

/** Text fields keep their keys; sliders and checkboxes do not block the shortcuts (Space still shoots). */
function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
  if (t.tagName !== "INPUT") return false;
  if (!NON_TEXT_INPUTS.includes((t as HTMLInputElement).type)) return true;
  // Arrow keys belong to the focused slider.
  return e.key.startsWith("Arrow") && (t as HTMLInputElement).type === "range";
}

/** What Ctrl + G groups: the picked track heads, else the tracks of the picked cells, else the cursor's track. */
function groupCandidates() {
  const picked = useGroups.getState().picked;
  if (picked.length) return picked;
  return spanCells()?.tracks ?? [useEditor.getState().cursor.track];
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || document.querySelector(".dialog-backdrop")) return;
      const s = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") s[e.shiftKey ? "redo" : "undo"]();
      else if (mod && key === "y") s.redo();
      else if (mod && key === "0") fitStage();
      else if (mod && (e.key === "+" || e.key === "=")) zoomBy(1.5);
      else if (mod && e.key === "-") zoomBy(1 / 1.5);
      else if (mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) moveCursor(e.key === "ArrowLeft" ? -1 : 1, { word: true, extend: e.shiftKey });
      else if (mod && (e.key === "Backspace" || e.key === "Delete")) deleteRun();
      else if (mod && key === "c") copyCells();
      else if (mod && key === "x") cutCells();
      else if (mod && key === "v") pasteCells();
      else if (mod && key === "a") pickWholeTrack();
      else if (mod && key === "g" && e.shiftKey) ungroup(s.cursor.track);
      else if (mod && key === "g") groupPicked(groupCandidates());
      else if (mod) return;
      else if ((e.key === " " || e.key === "Escape") && useMics.getState().recording) void stopMicRecording();
      else if (e.key === " ") spaceBar();
      else if (key === "i") goToLive();
      else if (e.key === "Enter" && e.shiftKey) s.play("start");
      else if (e.key === "Enter") (s.playback ? s.pause() : s.play());
      else if (key === "p") (s.playback ? s.stop() : s.play(true));
      else if (e.key === "Escape" && useCamera.getState().picking) useCamera.getState().cancelPicking();
      else if (e.key === "Escape" && useMics.getState().picking) cancelPickingMic();
      else if (e.key === "Escape" && useLasso.getState().pickingPlate) useLasso.setState({ pickingPlate: null });
      else if (e.key === "Escape" && s.playback) s.stop();
      else if (e.key === "ArrowLeft") (e.altKey ? nudgeSelected(-1) : moveCursor(-1, { extend: e.shiftKey }));
      else if (e.key === "ArrowRight") (e.altKey ? nudgeSelected(1) : moveCursor(1, { extend: e.shiftKey }));
      else if (e.key === "Home" || e.key === "End") moveToEdge(e.key === "Home" ? "start" : "end", e.shiftKey);
      else if (e.key === "ArrowUp") moveRow("up", e.shiftKey);
      else if (e.key === "ArrowDown") moveRow("down", e.shiftKey);
      else if (e.key === "Delete" || e.key === "Backspace") deleteBack(e.key === "Delete" || e.shiftKey); // ⇧ + ⌫: as Delete, for keyboards without one (a Mac's)
      else if (key === "d") duplicateSelected();
      else if (/^[1-9]$/.test(e.key) && useCamera.getState().rigs[Number(e.key) - 1]) {
        // Camera 1, 2…: its photos go to the cell under the pointer in the timeline (or the cursor's).
        const camera = useCamera.getState();
        const rig = camera.rigs[Number(e.key) - 1]!;
        camera.startPicking(rig.id);
        camera.pick(hoveredCell() ?? s.cursor);
      }
      else if (e.key === "+" || e.key === "=") changeHold(1);
      else if (e.key === "-") changeHold(-1);
      else if (key === "o") s.setOnion({ enabled: !s.onion.enabled });
      else if (key === "l") s.set({ loop: !s.loop });
      else if (key === "m") useLibraryOpen.getState().set(!useLibraryOpen.getState().open);
      else if (TOOLS.some((t) => t.key.toLowerCase() === key)) usePaint.getState().setTool(TOOLS.find((t) => t.key.toLowerCase() === key)!.id);
      else if (key === "c" && useCamera.getState().activeRig) usePaint.getState().setTool("camera");
      else if ((e.key === "[" || e.key === "]") && hasSettings(usePaint.getState().tool)) {
        const { size } = currentSettings();
        usePaint.getState().setCurrent({ size: Math.min(300, Math.max(1, e.key === "]" ? Math.ceil(size * 1.25) : Math.floor(size / 1.25))) });
      }
      else if (key === "g" && s.filmId) {
        const guides = useGuides.getState();
        guides.update(s.filmId, { visible: !guides.get(s.filmId).visible });
      }
      else if (e.key === "Escape" && s.span) {
        s.setSpan(null);
        s.setSelection([]);
      }
      else if (e.key === "Escape" && useStrokes.getState().ids.length) selectStrokes(null, []);
      else if (e.key === "Escape" && usePaint.getState().tool !== "move") usePaint.getState().setTool("move");
      else if (e.key === "Escape" && (s.selection.length || s.columns)) {
        s.setSelection([]);
        s.setColumns(null);
      }
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** The film's frame shape: the usual ones, or the camera's (so its photos fill the frame). */
function FormatControl() {
  const film = useEditor((s) => s.film)!;
  const commit = useEditor((s) => s.commit);
  const { width, height } = film.settings;
  // The camera in use, if its picture is there: its shape (as turned).
  const camera = useCamera((s) => {
    const rig = s.rigs.find((r) => r.id === s.activeRig);
    const live = rig && s.liveOf(rig);
    return live ? `${live.width}x${live.height}` : null;
  });
  const cam = camera ? formatOf(Number(camera.split("x")[0]), Number(camera.split("x")[1])) : null;
  const current = `${width}x${height}`;
  const set = (value: string) => {
    const [w, h] = value.split("x").map(Number) as [number, number];
    if (w && h && value !== current) commit([{ type: "film.setSize", width: w, height: h }], `Formato ${ratioLabel(w, h)}`);
  };
  return (
    <label className="inline-control" title="Forma del cuadro de la película (las imágenes se acomodan adentro)">
      <select value={current} onChange={(e) => set(e.target.value)}>
        {!FORMATS.some((f) => f.id === current) && <option value={current}>Cuadro {ratioLabel(width, height)}</option>}
        {FORMATS.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
        {cam && (
          <option value={`${cam.width}x${cam.height}`} disabled={`${cam.width}x${cam.height}` === current}>
            Igual a la cámara ({ratioLabel(cam.width, cam.height)})
          </option>
        )}
      </select>
    </label>
  );
}

function TopBar({
  onExport,
  onToys,
  onToggleHistory,
  onVersions,
  historyOpen,
}: {
  onExport(): void;
  onToys(): void;
  onToggleHistory(): void;
  onVersions(): void;
  historyOpen: boolean;
}) {
  const releaseCount = useEditor((s) => s.releases.length);
  const libraryOpen = useLibraryOpen((s) => s.open);
  const film = useEditor((s) => s.film)!;
  const saveStatus = useEditor((s) => s.saveStatus);
  const { close, commit } = useEditor.getState();
  const [name, setName] = useState(film.settings.name);
  useEffect(() => setName(film.settings.name), [film.settings.name]);

  const rename = () => {
    const n = name.trim();
    if (n && n !== film.settings.name) commit([{ type: "film.rename", name: n }]);
    else setName(film.settings.name);
  };

  return (
    <header className="topbar">
      <button className="icon-btn" onClick={() => void close()} title="Volver a mis películas">
        <Icon name="back" />
      </button>
      <img className="topbar-logo" src="./logo.png" alt="Gepetta Studio" />
      <VersionButton />
      <input
        className="film-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={rename}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        aria-label="Nombre de la película"
        title={name}
      />
      <span className={`save-status ${saveStatus}`} title={saveStatus === "saved" ? "Guardado: todo lo que hacés se guarda solo" : undefined}>
        {saveStatus === "saved" && <Icon name="check" size={14} />}
        <span className="save-text">{saveStatus === "saved" ? "Guardado" : saveStatus === "pending" ? "Guardando…" : "Error al guardar"}</span>
      </span>
      <div className="spacer" />
      <label className="inline-control" title="Cuadros por segundo de esta película">
        <select
          value={film.settings.fps}
          onChange={(e) => commit([{ type: "film.setFps", fps: Number(e.target.value) }])}
        >
          {[...new Set([...FPS_OPTIONS, film.settings.fps])].sort((a, b) => a - b).map((f) => (
            <option key={f} value={f}>
              {f} cuadros/s
            </option>
          ))}
        </select>
      </label>
      <FormatControl />
      <label className="inline-control" title="Loop: después del último cuadro viene el primero. Ping-pong: va hasta el final y vuelve.">
        <select
          value={!film.settings.loop ? "none" : film.settings.pingpong ? "pingpong" : "loop"}
          onChange={(e) => commit([{ type: "film.setLoop", loop: e.target.value !== "none", pingpong: e.target.value === "pingpong" }])}
        >
          <option value="none">Sin loop</option>
          <option value="loop">↻ Loop</option>
          <option value="pingpong">⇄ Ping-pong</option>
        </select>
      </label>
      <button
        className={`btn${libraryOpen ? " active" : ""}`}
        onClick={() => useLibraryOpen.getState().set(!libraryOpen)}
        title="Biblioteca (M): videos, fotos, dibujos, sonidos y animaciones de esta película, para arrastrar a la línea de tiempo"
      >
        <Icon name="library" /> <span className="btn-label">Biblioteca</span>
      </button>
      <button className={`btn${historyOpen ? " active" : ""}`} onClick={onToggleHistory} title="Historial de cambios">
        <Icon name="history" /> <span className="btn-label">Historial</span>
      </button>
      <button className="btn" onClick={onVersions} title="Versiones publicadas: fecha, archivo, exportar de nuevo">
        <Icon name="tag" /> <span className="btn-label">Versiones</span>
        {releaseCount ? <span className="btn-count">{releaseCount}</span> : null}
      </button>
      <button className="btn" onClick={onToys} disabled={film.length === 0} title="Juguetes ópticos para imprimir y armar: flipbook, zootropo, fenakitoscopio y mutoscopio">
        <Icon name="film" /> <span className="btn-label">Juguetes</span>
      </button>
      <button className="btn primary" onClick={onExport} disabled={film.length === 0} title="Exportar la película como video (MP4 o WebM)">
        <Icon name="export" /> <span className="btn-label">Exportar</span>
      </button>
    </header>
  );
}

/** "m:ss.cc"-ish position of a cell, for the transport bar. */
function cellTime(cell: number, fps: number): string {
  const seconds = cell / fps;
  const m = Math.floor(seconds / 60);
  const sec = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${m}:${sec}`;
}

function Transport() {
  const film = useEditor((s) => s.film)!;
  const cursor = useEditor((s) => s.cursor);
  const selection = useEditor((s) => s.selection);
  const columns = useEditor((s) => s.columns);
  const playing = useEditor((s) => s.playback !== null);
  const onion = useEditor((s) => s.onion);
  const loop = useEditor((s) => s.loop);
  const tailSeconds = useEditor((s) => s.tailSeconds);
  const captureStep = useEditor((s) => s.captureStep);
  const ready = useCamera((s) => readyRigs(s.rigs).length);
  const recording = useCamera((s) => s.rigs.some((r) => r.recording));
  const hasCamera = useCamera((s) => s.rigs.length > 0);
  // The cursor is on the cell the camera in use shoots to.
  const atLive = useCamera((s) => {
    const rig = s.rigs.find((r) => r.id === s.activeRig);
    const t = rig && s.targetOf(rig);
    return !!t && t.track === cursor.track && t.cell === cursor.cell;
  });
  const captureMode = useEditor((s) => s.captureMode);
  const { play, pause, stop, setOnion, set } = useEditor.getState();
  const atCursor = clipAt(film, cursor.track, cursor.cell);
  const target = selection.length ? film.clips[selection[0]!] : atCursor;
  const trackName = film.tracks.find((t) => t.id === cursor.track)?.name ?? "";

  return (
    <div className="transport">
      <div className="group">
        {recording ? (
          // While recording, the big button stops it (so does the space bar).
          <button className="capture-btn stop" onClick={shoot} title="Detener la grabación (barra espaciadora)">
            <Icon name="stop" size={28} />
          </button>
        ) : (
          <button
            className={`capture-btn${captureMode === "video" ? " video" : ""}`}
            onClick={shoot}
            disabled={ready === 0}
            title={`${
              captureMode === "video"
                ? `Grabar video${ready > 1 ? ` con las ${ready} cámaras habilitadas a la vez` : ""}, una imagen por celda`
                : ready > 1
                  ? `Sacar foto con las ${ready} cámaras habilitadas a la vez, cada una en su celda`
                  : "Sacar foto"
            } (barra espaciadora, estando en la celda del vivo)`}
          >
            <Icon name={captureMode === "video" ? "record" : "camera"} size={28} />
          </button>
        )}
        <button className="btn small" onClick={goToLive} disabled={!hasCamera || atLive} title="Ir a la celda del vivo de la cámara (I; en el control, apretar la palanca izquierda)">
          <span className="live-dot static" /> <span className="btn-label">Ir al vivo</span>
        </button>
        <div className="segmented capture-mode" role="radiogroup" aria-label="Foto o video">
          {(["photo", "video"] as const).map((m) => (
            <button key={m} role="radio" aria-checked={captureMode === m} className={captureMode === m ? "active" : ""} disabled={recording} onClick={() => set({ captureMode: m })}>
              {m === "photo" ? "Foto" : "Video"}
            </button>
          ))}
        </div>
        {captureMode === "photo" && <select value={captureStep} onChange={(e) => set({ captureStep: Number(e.target.value) })} title="Cuántas celdas dura cada foto nueva">
          <option value={1}>en unos</option>
          <option value={2}>en dos</option>
          <option value={3}>en tres</option>
          <option value={4}>en cuatro</option>
        </select>}
      </div>

      <div className="group status">
        {columns ? (
          <>
            <span className="hint">
              {columns.length > 1
                ? `${cellsInColumns(columns)} columnas en ${columns.length} partes`
                : columns[0]!.end - columns[0]!.start === 1
                  ? `Columna ${columns[0]!.start + 1}`
                  : `Columnas ${columns[0]!.start + 1}–${columns[0]!.end}`}
            </span>
            <button className="icon-btn" onClick={() => nudgeSelected(-1)} disabled={columns.length > 1} title={`Mover la columna una celda a la izquierda (${ALT} + ←)`}>
              <Icon name="left" />
            </button>
            <button className="icon-btn" onClick={() => nudgeSelected(1)} disabled={columns.length > 1} title={`Mover la columna una celda a la derecha (${ALT} + →)`}>
              <Icon name="right" />
            </button>
            <button className="icon-btn danger" onClick={deleteSelected} title="Eliminar estas columnas en todos los tracks: lo que sigue se corre (Supr)">
              <Icon name="trash" />
            </button>
          </>
        ) : target ? (
          <>
            <button className="icon-btn" onClick={() => nudgeSelected(-1)} title="Mover una celda a la izquierda (⌥←)">
              <Icon name="left" />
            </button>
            <button className="icon-btn" onClick={() => nudgeSelected(1)} title="Mover una celda a la derecha (⌥→)">
              <Icon name="right" />
            </button>
            <span className="hold-control" title="Cuántas celdas dura (+ / −)">
              <button className="icon-btn" onClick={() => changeHold(-1)} disabled={target.length <= 1}>
                <Icon name="minus" size={16} />
              </button>
              <span>×{target.length}</span>
              <button className="icon-btn" onClick={() => changeHold(1)}>
                <Icon name="plus" size={16} />
              </button>
            </span>
            <button className="icon-btn" onClick={duplicateSelected} title="Repetir a continuación (D)">
              <Icon name="copy" />
            </button>
            <button className="icon-btn danger" onClick={deleteSelected} title="Borrar la imagen y dejar la celda vacía (Supr o ⌫ la sacan y corren lo que sigue: ⌫ te deja en la de antes; Supr, o ⇧ + ⌫, en la que sigue)">
              <Icon name="trash" />
            </button>
            {selection.length > 1 && <span className="hint">{selection.length} imágenes</span>}
          </>
        ) : (
          <span className="hint cell-status" title={trackName}>
            Celda {cursor.cell + 1} · {cellTime(cursor.cell, film.settings.fps)} · {trackName}
          </span>
        )}
      </div>

      <div className="group">
        <button className="btn small go-edge" onClick={() => moveToEdge("start")} title="Ir a la primera celda (tecla Inicio; en Mac, fn + ←)">
          <Icon name="toStart" size={14} /> <span className="btn-label">Ir al principio</span>
        </button>
        <button className="btn small go-edge" onClick={() => moveToEdge("end")} title="Ir al final: la celda que sigue a la última imagen del track (tecla Fin; en Mac, fn + →)">
          <span className="btn-label">Ir al final</span> <Icon name="toEnd" size={14} />
        </button>
      </div>

      <div className="group">
        <button className="icon-btn" onClick={() => play("start")} title="Ver toda la película desde el principio (⇧ + Enter)" disabled={film.length === 0}>
          <Icon name="first" />
        </button>
        <button
          className={`icon-btn${playing ? " active" : ""}`}
          onClick={() => (playing ? pause() : play())}
          title={playing ? "Pausa: queda en la celda que se ve (Enter)" : "Reproducir desde la celda elegida (Enter)"}
          disabled={film.length === 0}
        >
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <button className="icon-btn" onClick={stop} disabled={!playing} title="Stop: vuelve a la celda elegida (Esc)">
          <Icon name="stop" />
        </button>
        <button className="icon-btn" onClick={() => play(true)} title="Reproducir los últimos segundos (P)" disabled={film.length === 0}>
          <Icon name="tail" />
        </button>
        <select value={tailSeconds} onChange={(e) => set({ tailSeconds: Number(e.target.value) })} title="Segundos a reproducir">
          {[1, 2, 3, 5, 10].map((s) => (
            <option key={s} value={s}>
              últimos {s} s
            </option>
          ))}
        </select>
        <button className={`icon-btn${loop ? " active" : ""}`} onClick={() => set({ loop: !loop })} title="Repetir en loop (L)">
          <Icon name="loop" />
        </button>
      </div>

      <div className="group onion">
        <button
          className={`icon-btn${onion.enabled ? " active" : ""}`}
          onClick={() => setOnion({ enabled: !onion.enabled })}
          title="Papel de cebolla (O)"
        >
          <Icon name="onion" />
        </button>
        <select value={onion.count} onChange={(e) => setOnion({ count: Number(e.target.value) })} title="Cuántos cuadros anteriores ver" disabled={!onion.enabled}>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n} {n === 1 ? "cuadro" : "cuadros"}
            </option>
          ))}
        </select>
        <input
          type="range"
          min={0.05}
          max={0.9}
          step={0.05}
          value={onion.opacity}
          disabled={!onion.enabled}
          onChange={(e) => setOnion({ opacity: Number(e.target.value) })}
          title="Transparencia"
        />
      </div>

      <GuidesControl />
    </div>
  );
}


/** Right column: camera settings or layers. Both stay mounted so switching keeps their state. */
/**
 * The detail panel: the properties of whatever was picked last — the tool in
 * use (a camera, a brush…), a track, a picture, several pictures, strokes.
 */
function SidePanel() {
  const panel = useLayers((s) => s.panel);
  // Choosing a tool shows it.
  const tool = usePaint((s) => s.tool);
  const activeRig = useCamera((s) => s.activeRig);
  useEffect(() => useLayers.setState({ panel: "tool" }), [tool, activeRig]);

  return (
    <aside className="side-panel">
      <div className="side-body">
        <ErrorBoundary label="el panel de detalle">{panel === "tool" ? <ToolPanel /> : <DetailPanel />}</ErrorBoundary>
      </div>
    </aside>
  );
}

export function Editor() {
  const playing = useEditor((s) => s.playback !== null);
  const [exporting, setExporting] = useState(false);
  const [toysOpen, setToysOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  /** A published version being exported again: the film as it was. */
  const [past, setPast] = useState<{ film: FilmState; release: Release } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const panels = usePanels();
  const libraryOpen = useLibraryOpen((s) => s.open);
  useShortcuts();
  useGamepad();

  useEffect(() => {
    void useCamera.getState().start();
    void startMics();
    return () => {
      stopAllRecordings();
      stopMics();
      useCamera.getState().stop();
    };
  }, []);

  const sizeOf = (selector: string, tall = false) => () => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box ? (tall ? box.height : box.width) : 0;
  };
  const vars: Record<string, string> = {};
  for (const p of ["side", "library", "history"] as const) if (panels.sizes[p]) vars[`--${p}-w`] = `${panels.sizes[p]}px`;
  if (panels.sizes.timeline) vars["--timeline-h"] = `${panels.sizes.timeline}px`;

  return (
    <div className={`editor${panels.folded.side ? " side-folded" : ""}${panels.folded.timeline ? " timeline-folded" : ""}${panels.sizes.timeline ? " timeline-sized" : ""}`} style={vars}>
      <TopBar
        onExport={() => setExporting(true)}
        onToys={() => setToysOpen(true)}
        onToggleHistory={() => setHistoryOpen(!historyOpen)}
        onVersions={() => setVersionsOpen(true)}
        historyOpen={historyOpen}
      />
      <div className="workspace">
        {historyOpen && (
          <ErrorBoundary label="el historial">
            <HistoryPanel />
          </ErrorBoundary>
        )}
        {historyOpen && <Splitter panel="history" side="left" onFold={() => setHistoryOpen(false)} measure={sizeOf(".side-panel.history")} />}
        <ErrorBoundary label="la biblioteca">
          <LibraryColumn />
        </ErrorBoundary>
        {libraryOpen && <Splitter panel="library" side="left" onFold={() => useLibraryOpen.getState().set(false)} measure={sizeOf(".side-panel.library-column")} />}
        <LibraryVideoDialog />
        <StageTools hidden={playing} />
        <Stage />
        <Splitter panel="side" side="right" folded={!!panels.folded.side} onFold={() => panels.fold("side", !panels.folded.side)} measure={sizeOf(".workspace > .side-panel:last-child")} />
        <SidePanel />
      </div>
      <Splitter panel="timeline" side="top" folded={!!panels.folded.timeline} onFold={() => panels.fold("timeline", !panels.folded.timeline)} measure={sizeOf(".timeline", true)} />
      <Transport />
      <Timeline />
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {toysOpen && <ToysDialog onClose={() => setToysOpen(false)} />}
      {versionsOpen && (
        <VersionsDialog
          onClose={() => setVersionsOpen(false)}
          onExport={(film, release) => {
            setVersionsOpen(false);
            setPast({ film, release });
          }}
        />
      )}
      {past && <ExportDialog past={past} onClose={() => setPast(null)} />}
    </div>
  );
}
