import { type CellIndex, type Clip, type ClipId, type Edge, CURVE_RANGE, type CurvePoint, type CurveVar, curvePoints, removePointOps, setPointOps, withPoint, clipAt, soundRate, soundTime, sequenceRun, slipOps, slipRoom, stretchOps, stretchRoom, trackClips, trimOps, trimRoom, type GroupId, type Op, PEAKS_PER_SECOND, type TimelineRow, type Track, type TrackId, cellGain, cellIndex, groupTracks, groupWithin, timelineRows, clipEnd, composeTransforms, columnsContain, fadeAt, extendColumns, playedCell, stackAt, toggleColumns, holdsSound, holdsPictures, runAt, sequenceTitle } from "@gepetta/core";
import { CURVE_LABELS, curveClip, useCurve } from "../state/curve";
import { cutAtCursor, joinWith } from "../state/sequences";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type CellItem, CellCanvas } from "./CellCanvas";
import { addTrack, extendFilm, resizeDrum, moveClips, moveColumns, setCellImage, spanCells } from "../state/actions";
import { ANIMATION_DRAG, ANIMATIONS } from "../media/animations";
import { LIBRARY_DRAG, addToLibrary, animationToLibrary, openVideo, placeFromLibrary } from "../state/library";
import { SFX_DRAG, insertSfx } from "../media/sfx";
import { peaksNow, useSoundPeaks } from "../media/sound";
import { sampleSpectrum, spectrumImage, spectrumNow, useSpectra } from "../media/spectrum";
import { useSound } from "../state/sound";
import { type Mic, cancelPickingMic, micColor, micLabel, pickMic, setMicTarget, useMics } from "../state/mics";
import { usePaint } from "../state/paint";
import { MicLive, MicRecording } from "./MicPanel";
import { renameGroup, setLinked, toggleGroup, useGroups } from "../state/groups";
import { playbackCell, useEditor } from "../state/editor";
import { updateTrack, useLayers } from "../state/layers";
import { type Rig, rigColor, shotOn, useCamera } from "../state/camera";
import { Icon } from "./Icon";
import { sequenceColor } from "./SequencePanel";
import { pickPlateAt } from "../state/lasso";
import { capturePointer } from "./pointer";
import { OpacitySlider } from "./TrackPanel";
import { MOD } from "./keys";

const RULER_H = 22;
/** Every row (results and tracks) has the same height: a uniform grid. */
const RESULT_H = 54;
const TRACK_H = RESULT_H;
const ROW_GAP = 4;
/** Room between the results row and the tracks, with a line across: the result is not a track. */
const RESULT_GAP = 18;
/** A group's title row: open (its tracks below it), or closed (one row for all of them, with marks where they have pictures). */
const GROUP_OPEN_H = 22;
const GROUP_SHUT_H = 30;
/** How far in a group's tracks and groups go, per group they are in. */
const INDENT = 12;
/** Marks of a closed group's tracks, one color each. */
const MARK_COLORS = ["#7aa2ff", "#5cc8b5", "#e7c35a", "#ffb067", "#c58cff", "#ff7a9a"];

const rowHeight = (row: TimelineRow) => (row.kind === "track" ? TRACK_H : row.collapsed ? GROUP_SHUT_H : GROUP_OPEN_H);
/** Cell width in pixels: the timeline's zoom. */
const MIN_CW = 4;
const MAX_CW = 240;
const ZOOM_KEY = "gepetta.timelineZoom";
/** Cells shown past the end: just the next one, where new pictures go (photos, a new drawing). */
const NEXT_CELLS = 1;

const mod = (v: number, n: number) => ((v % n) + n) % n;

/** A track's or group's head being dragged up or down to put it elsewhere. */
type HeadDrag = { kind: "track" | "group"; id: string; y0: number; dy: number; moved: boolean };

/** Pointer handlers of a head: a click picks (`pick`), a drag moves it (`drop`, where the pointer is let go). */
function useHeadPointer(kind: HeadDrag["kind"], id: string, setDrag: (d: HeadDrag | null) => void, pick: (e: React.PointerEvent) => void, drop: (d: HeadDrag, clientY: number) => void) {
  // This head's own press (state updates may come after the next event).
  const press = useRef<HeadDrag | null>(null);
  const follow = (d: HeadDrag | null) => {
    press.current = d;
    setDrag(d);
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest("button:not(.tl-name), input")) return;
      capturePointer(e);
      follow({ kind, id, y0: e.clientY, dy: 0, moved: false });
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = press.current;
      if (!d) return;
      const dy = e.clientY - d.y0;
      follow({ ...d, dy, moved: d.moved || Math.abs(dy) > 4 });
    },
    onPointerUp: (e: React.PointerEvent) => {
      const d = press.current;
      if (!d) return;
      follow(null);
      if (!d.moved) return pick(e);
      drop(d, e.clientY);
    },
    onPointerCancel: () => follow(null),
  };
}

interface HeadProps {
  depth: number;
  drag: HeadDrag | null;
  setDrag(d: HeadDrag | null): void;
  drop(d: HeadDrag, clientY: number): void;
}

/**
 * A track's head: a click anywhere on it (but its buttons) picks the track
 * (⇧ or ⌘/Ctrl: picks several, to group them with Ctrl + G); dragging it up
 * or down puts the track elsewhere (onto a group's title: into the group).
 */
function TrackHead({ track, current, picked, pickTo, depth, drag, setDrag, drop }: HeadProps & { track: Track; current: boolean; picked: boolean; pickTo(id: TrackId, range: boolean): void }) {
  const selected = useLayers((s) => s.trackId === track.id && s.detail === "track" && s.panel === "detail");
  const dragging = drag?.moved && drag.kind === "track" && drag.id === track.id;
  // One that only has sound is silenced; with pictures, it is hidden (and its sound with it).
  const soundOnly = useEditor((s) => !!s.film && holdsSound(s.film, track) && !holdsPictures(s.film, track));
  const pick = (e?: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    if (e && (e.shiftKey || e.metaKey || e.ctrlKey)) return pickTo(track.id, e.shiftKey);
    useGroups.getState().setPicked([]);
    useLayers.getState().select(track.id);
    const { cursor, moveTo } = useEditor.getState();
    moveTo(cursor.cell, track.id);
  };
  const handlers = useHeadPointer("track", track.id, setDrag, pick, drop);
  return (
    <div
      className={`tl-head track${selected ? " selected" : ""}${picked ? " picked" : ""}${current ? " current" : ""}${track.visible ? "" : " off"}${dragging ? " dragging" : ""}`}
      style={{ height: TRACK_H, paddingLeft: depth * INDENT, transform: dragging ? `translateY(${drag!.dy}px)` : undefined }}
      title={`${track.name}${track.exported ? "" : " (solo referencia: no se exporta)"} — tocá para ver sus ajustes (⇧ o ⌘/Ctrl: elegir varios para agruparlos con Ctrl + G); arrastralo para cambiarlo de lugar`}
      {...handlers}
    >
      {soundOnly ? (
        <button className="icon-btn small" onClick={() => updateTrack(track.id, { visible: !track.visible })} title={track.visible ? "Silenciar" : "Que suene"}>
          <Icon name={track.visible ? "sound" : "mute"} size={15} />
        </button>
      ) : (
        <button className="icon-btn small" onClick={() => updateTrack(track.id, { visible: !track.visible })} title={track.visible ? "Ocultar" : "Mostrar"}>
          <Icon name={track.visible ? "eye" : "eyeOff"} size={15} />
        </button>
      )}
      <button className="tl-name" tabIndex={0} title={track.name} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && pick()}>
        <span className="tl-label">{track.name}</span>
        {!track.exported && <span className="ref-dot" aria-hidden />}
      </button>
      <OpacitySlider label={false} value={track.opacity} onCommit={(opacity) => updateTrack(track.id, { opacity })} />
    </div>
  );
}

/**
 * A group's title: open or close it, link or unlink its tracks, rename it
 * (double click), undo it; dragging it moves all its tracks.
 */
function GroupHead({ row, current, height, pickTo, depth, drag, setDrag, drop }: HeadProps & { row: Extract<TimelineRow, { kind: "group" }>; current: boolean; height: number; pickTo(id: TrackId, range: boolean): void }) {
  const { group, collapsed } = row;
  const [editing, setEditing] = useState(false);
  const dragging = drag?.moved && drag.kind === "group" && drag.id === group.id;
  const pick = (e: React.PointerEvent) => {
    if (e.shiftKey || e.metaKey || e.ctrlKey) return pickTo(row.tracks.at(-1)!, e.shiftKey);
    useGroups.getState().setPicked([]);
    // A closed group is a row of its own: the cursor goes there (to its top track).
    if (collapsed) {
      const { cursor, moveTo } = useEditor.getState();
      moveTo(cursor.cell, row.tracks.at(-1)!);
    }
  };
  const handlers = useHeadPointer("group", group.id, setDrag, pick, drop);
  return (
    <div
      className={`tl-head group${collapsed ? " collapsed" : ""}${current ? " current" : ""}${dragging ? " dragging" : ""}`}
      style={{ height, paddingLeft: depth * INDENT, transform: dragging ? `translateY(${drag!.dy}px)` : undefined }}
      title={`Grupo «${group.name}» (${row.tracks.length} tracks) — arrastralo para moverlo entero; doble clic en el nombre para cambiarlo; Ctrl + ⇧ + G lo deshace`}
      {...handlers}
    >
      <button className="icon-btn small" onClick={() => toggleGroup(group.id)} title={collapsed ? "Abrir el grupo" : "Cerrar el grupo (queda una fila)"}>
        <Icon name={collapsed ? "right" : "more"} size={14} />
      </button>
      {editing ? (
        <input
          className="tl-rename"
          defaultValue={group.name}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            renameGroup(group.id, e.currentTarget.value);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <button className="tl-name group-name" onDoubleClick={() => setEditing(true)}>
          <span className="tl-label">{group.name}</span>
        </button>
      )}
      <button
        className={`icon-btn small${group.linked ? " on" : ""}`}
        onClick={() => setLinked(group.id, !group.linked)}
        title={group.linked ? "Vinculado: lo que metas, borres, cortes o pegues en un track pasa en todos (con Alt, solo en uno). Tocá para desvincular" : "Sin vincular: cada track se edita solo. Tocá para vincular"}
      >
        <Icon name={group.linked ? "link" : "unlink"} size={14} />
      </button>
      <button className="icon-btn small" onClick={() => useEditor.getState().commit([{ type: "group.remove", id: group.id }], `Desagrupar "${group.name}"`)} title="Desagrupar (los tracks quedan donde están)">
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/**
 * The volume of each cell, as a line (high is loud, the middle as it is),
 * when some cell has its own (painted on the stage with «Volumen»).
 */
function volumeLine(ctx: CanvasRenderingContext2D, clip: Clip, from: number, count: number, cw: number, h: number) {
  const gains = clip.sound?.gains;
  if (!gains?.some((g, i) => g !== 1 && i < clip.length)) return;
  const y = (g: number) => 3 + (1 - Math.min(2, g) / 2) * (h - 6);
  ctx.strokeStyle = "#ffd84a";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const g = cellGain(clip, from + i);
    ctx[i ? "lineTo" : "moveTo"](i * cw + 1, y(g));
    ctx.lineTo((i + 1) * cw - 1, y(g));
  }
  ctx.stroke();
}

/**
 * A sound clip's cells on screen: in each, its slice's loudness as a few
 * bars (more when the cells are wider), or its spectrum.
 */
function SoundStrip({ filmId, clip, from, count, cw, fps }: { filmId: string; clip: Clip; from: number; count: number; cw: number; fps: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const version = useSoundPeaks((s) => s.version);
  const spectra = useSpectra((s) => s.version);
  const view = useSound((s) => s.view);
  const h = TRACK_H - 10;
  useLayoutEffect(() => {
    const canvas = ref.current;
    const sound = clip.sound;
    if (!canvas || !sound) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(count * cw * dpr));
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d")!;
    if (view === "spectrum") {
      const spectrum = spectrumNow(filmId, sound.ref);
      if (!spectrum) return;
      const levels = new Uint8Array(canvas.width * canvas.height);
      for (let i = 0; i < count; i++) {
        const t0 = soundTime(clip, from + i, fps);
        const x = Math.round(i * cw * dpr) + 1;
        sampleSpectrum(levels, canvas.width, x, Math.max(1, Math.round((i + 1) * cw * dpr) - x - 1), spectrum, t0, t0 + soundRate(clip) / fps);
      }
      ctx.putImageData(spectrumImage(levels, canvas.width), 0, 0);
      ctx.scale(dpr, dpr);
      volumeLine(ctx, clip, from, count, cw, h);
      return;
    }
    ctx.scale(dpr, dpr);
    const peaks = peaksNow(filmId, sound.ref);
    ctx.fillStyle = getComputedStyle(canvas).color;
    const bars = Math.max(1, Math.min(8, Math.floor(cw / 5)));
    const bw = Math.max(1, (cw - 2) / bars - 1);
    for (let i = 0; i < count; i++) {
      const t0 = soundTime(clip, from + i, fps);
      const each = soundRate(clip) / (bars * fps);
      for (let b = 0; b < bars; b++) {
        const a = Math.floor((t0 + b * each) * PEAKS_PER_SECOND);
        const e = Math.max(a + 1, Math.floor((t0 + (b + 1) * each) * PEAKS_PER_SECOND));
        let m = 0;
        if (peaks) for (let k = a; k < e; k++) m = Math.max(m, peaks[k] ?? 0);
        const bh = Math.max(1, (m / 255) * (h - 2) * Math.min(1, cellGain(clip, from + i)));
        ctx.fillRect(i * cw + 1 + b * (bw + 1), (h - bh) / 2, bw, bh);
      }
    }
    volumeLine(ctx, clip, from, count, cw, h);
  }, [version, spectra, view, clip, from, count, cw, fps, filmId, h]);
  return <canvas ref={ref} className="tl-sound" style={{ left: (from - clip.start) * cw, width: count * cw, height: h }} />;
}

type Gesture =
  | { kind: "move"; x0: number; y0: number; id: ClipId; ids: ClipId[]; moved: boolean; dx: number; dy: number; whole?: boolean }
  | { kind: "resize"; x0: number; id: ClipId; length0: number; dx: number; edge: Edge }
  /** An edge of a sequence, taken from its bar: it is trimmed (what is past the edge is kept, out of sight). */
  | { kind: "trim"; x0: number; id: ClipId; edge: Edge; dx: number; stretch: boolean }
  /** A trimmed sequence, picked whole and taken by its pictures: what it shows slides under its edges. */
  | { kind: "slip"; x0: number; id: ClipId; dx: number }
  /** A place of the curve shown over a sequence, taken up or down: a control point with that value. */
  | { kind: "curve"; at: { clip: ClipId; cell: number }; value: number }
  | { kind: "band"; x0: number; y0: number; x1: number; y1: number; add: boolean; base: ClipId[] }
  | { kind: "columns"; x0: number; dx: number; moved: boolean }
  /** A loop film: turning the drum (dragging the ruler), or its length (dragging the mark where the drum ends). */
  | { kind: "turn"; cx0: number; rot0: number; moved: boolean }
  | { kind: "length"; x0: number; dx: number }
  /** Dragging a camera's live cell (where its photos go) to another cell. */
  | { kind: "live"; rig: string; mic?: boolean; x0: number; y0: number; moved: boolean; to: { track: TrackId; cell: number; v: number } | null };

function loadZoom(): number {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return z >= MIN_CW && z <= MAX_CW ? z : 32;
  } catch {
    return 32;
  }
}

function saveZoom(z: number) {
  try {
    localStorage.setItem(ZOOM_KEY, String(Math.round(z)));
  } catch {
    // Not remembered.
  }
}

/**
 * The track cell under the pointer, if it moved there after the cursor last
 * moved (null otherwise), for the 1–9 keys that send a camera there.
 */
let hovered: { track: TrackId; cell: number } | null = null;
// Moving the cursor (arrows, a click, the controller) makes it the place again, until the pointer moves.
useEditor.subscribe((s, prev) => {
  if (s.cursor !== prev.cursor) hovered = null;
});

export function hoveredCell(): { track: TrackId; cell: number } | null {
  return hovered;
}

export function Timeline() {
  const film = useEditor((s) => s.film);
  const filmId = useEditor((s) => s.filmId);
  const cursor = useEditor((s) => s.cursor);
  const selection = useEditor((s) => s.selection);
  const columns = useEditor((s) => s.columns);
  const rigs = useCamera((s) => s.rigs);
  const activeRig = useCamera((s) => s.activeRig);
  const picking = useCamera((s) => s.picking);
  const mics = useMics((s) => s.mics);
  const micPicking = useMics((s) => s.picking);
  const recordingMics = useMics((s) => !!s.recording);
  const span = useEditor((s) => s.span);
  const collapsed = useGroups((s) => s.collapsed);
  const picked = useGroups((s) => s.picked);
  const headsRef = useRef<HTMLDivElement>(null);
  const shownSeq = useLayers((s) => (s.detail === "sequence" ? s.seq : null));
  /** While picking a camera's cell: the cell under the pointer. */
  const [hover, setHover] = useState<{ track: string; cell: number; v: number } | null>(null);
  /** Where what is being dragged in (from the library, a collection or the computer) would go. */
  const [dropAt, setDropAt] = useState<{ cell: number; track: TrackId | null } | null>(null);
  const [cw, setCw] = useState(loadZoom);
  const scroller = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ left: 0, width: 1200 });
  const [gesture, setGestureState] = useState<Gesture | null>(null);
  const [headDrag, setHeadDrag] = useState<HeadDrag | null>(null);
  /** The picture ranges start from (the last one picked), and the last one pressed (for double/triple clicks). */
  const anchorRef = useRef<ClipId | null>(null);
  const lastDown = useRef<ClipId | null>(null);
  // Pointer events can arrive faster than React re-renders: handlers read the ref.
  const gestureRef = useRef<Gesture | null>(null);
  const setGesture = (g: Gesture | null) => {
    gestureRef.current = g;
    setGestureState(g);
  };
  const cellInput = useRef<HTMLInputElement>(null);
  const scrub = useSound((s) => s.scrub);
  const soundView = useSound((s) => s.view);
  const pickAt = useRef<{ track: string; cell: number } | null>(null);
  // The curve being worked on, over its sequence: its places, and the values its height stands for.
  const curveShown = useCurve((s) => s.shown);
  const curve = useMemo(() => {
    const clip = curveClip(film, curveShown, selection);
    if (!film || !clip || !curveShown) return null;
    const points = curvePoints(film, clip, curveShown.v);
    if (!points.length) return null;
    const values = points.map((p) => p.value);
    const pad = curveShown.v === "scale" ? 0.5 : curveShown.v === "rotation" ? 45 : 100;
    const span = CURVE_RANGE[curveShown.v] ?? { min: Math.min(...values) - pad, max: Math.max(...values) + pad };
    return { clip, v: curveShown.v, points, span };
  }, [film, curveShown, selection]);
  const index: CellIndex = useMemo(() => (film ? cellIndex(film) : new Map()), [film]);
  // Where each sequence starts and ends in its track (its pictures follow each other).
  const runEnds = useMemo(() => {
    const ends = new Map<ClipId, { first: boolean; last: boolean }>();
    for (const t of film?.tracks ?? []) {
      const row = trackClips(film!, t.id);
      row.forEach((c, i) => {
        if (!c.seq) return;
        const before = row[i - 1];
        const after = row[i + 1];
        ends.set(c.id, { first: !(before?.seq === c.seq && clipEnd(before) === c.start), last: !(after?.seq === c.seq && after.start === clipEnd(c)) });
      });
    }
    return ends;
  }, [film]);


  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setScroll({ left: el.scrollLeft, width: el.clientWidth });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Zoom with ⌘/Ctrl + wheel, or pinching on a trackpad (which arrives as a wheel with Ctrl),
  // keeping the cell under the pointer where it is.
  const zoomAnchor = useRef<{ cell: number; x: number } | null>(null);
  const cwRef = useRef(cw);
  cwRef.current = cw;

  /**
   * A loop film is a drum: one turn of it, the film once, turned so that cell
   * `rot` shows first. Turning it shows the cells after the last one, from the first.
   */
  const [rot, setRot] = useState(0);
  const rotRef = useRef(0);
  const turn = (to: number) => {
    const length = useEditor.getState().film?.length ?? 0;
    if (!length) return;
    const r = mod(Math.round(to), length);
    if (r === rotRef.current) return;
    rotRef.current = r;
    setRot(r);
  };

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let turning = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        // Sideways scrolling turns a loop film's drum.
        const f = useEditor.getState().film;
        const d = e.deltaX || (e.shiftKey ? e.deltaY : 0);
        if (!f?.settings.loop || !d) return;
        e.preventDefault();
        turning += d;
        const steps = Math.trunc(turning / cwRef.current);
        if (steps) {
          turning -= steps * cwRef.current;
          turn(rotRef.current + steps);
        }
        return;
      }
      e.preventDefault();
      const x = e.clientX - el.getBoundingClientRect().left;
      const current = cwRef.current;
      const next = Math.max(MIN_CW, Math.min(MAX_CW, current * Math.exp(-e.deltaY * 0.01)));
      if (next === current) return;
      zoomAnchor.current = { cell: (el.scrollLeft + x) / current, x };
      setCw(next);
      saveZoom(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    const a = zoomAnchor.current;
    if (!el || !a) return;
    zoomAnchor.current = null;
    el.scrollLeft = Math.max(0, a.cell * cw - a.x);
  }, [cw]);

  // Keep the cursor in view when it moves: centered when it moves on by itself
  // (photos, recording), the timeline running under it; just in view otherwise (keys, clicks).
  const cursorAlong = useEditor((s) => s.cursorAlong);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const f = useEditor.getState().film;
    if (f?.settings.loop && f.length) {
      // A drum turns instead (when it does not fit whole).
      const view = Math.floor(el.clientWidth / cw);
      if (f.length <= view) return;
      const shown = mod(cursor.cell - rotRef.current, f.length);
      if (cursorAlong || shown >= view - 1) turn(cursor.cell - Math.floor(view / 2));
      return;
    }
    const x = cursor.cell * cw;
    if (cursorAlong) el.scrollLeft = Math.max(0, x + cw / 2 - el.clientWidth / 2);
    else if (x < el.scrollLeft) el.scrollLeft = x - cw;
    else if (x + cw > el.scrollLeft + el.clientWidth) el.scrollLeft = x + 2 * cw - el.clientWidth;
  }, [cursor.cell, cw, cursorAlong]);

  // A drum does not scroll sideways (it turns): back to the start when the film becomes a loop.
  const isLoop = useEditor((s) => !!s.film?.settings.loop);
  useLayoutEffect(() => {
    if (isLoop && scroller.current) scroller.current.scrollLeft = 0;
  }, [isLoop]);

  // While playing, a line runs over the cells being shown (outside React: it moves every frame).
  const playing = useEditor((s) => s.playback !== null);
  const playRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const { playback, film: f } = useEditor.getState();
      const line = playRef.current;
      const el = scroller.current;
      if (!playback || !f || !line || !el) return;
      if (f.settings.loop && f.length) {
        // The drum turns under the line, which stays in the middle (a drum that fits whole stays still).
        const now = playedCell(f, playbackCell(playback, f.settings.fps));
        const view = Math.floor(el.clientWidth / cw);
        if (f.length > view) turn(now - Math.floor(view / 2));
        line.style.transform = `translateX(${(rotRef.current + mod(now - rotRef.current, f.length)) * cw}px)`;
        line.style.width = `${cw}px`;
        return;
      }
      const cell = Math.max(0, Math.min(f.length - 1, playbackCell(playback, f.settings.fps)));
      const x = cell * cw;
      line.style.transform = `translateX(${x}px)`;
      line.style.width = `${cw}px`;
      // The line stays in the middle and the timeline runs under it.
      el.scrollLeft = Math.max(0, x + cw / 2 - el.clientWidth / 2);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, cw]);

  if (!film || !filmId) return null;
  const fps = film.settings.fps;
  // Top first, like the picture: groups' titles above their tracks (hidden while closed).
  const rows = timelineRows(film, collapsed);
  const tracks = rows.flatMap((row) => (row.kind === "track" ? [row.track] : []));
  // A loop film is a drum (see `rot`): cells of the timeline from `r` on, `wrap` takes them to the film's.
  const loop = !!film.settings.loop && film.length > 0;
  const period = loop ? film.length : 0;
  const wrap = (v: number) => (loop ? mod(v, period) : v);
  const r = loop ? mod(rot, period) : 0;
  const viewCells = Math.max(1, Math.ceil(scroll.width / cw));
  /** The whole drum fits: it shows once, with room after it to make it longer. */
  const whole = loop && period < viewCells;
  const cells = loop ? period : film.length + NEXT_CELLS;
  /** Rows end where the film does (the next cell is drawn apart); a loop's drum fills the view. */
  const rowWidth = loop ? undefined : film.length * cw;
  const firstCell = loop ? r : Math.max(0, Math.floor(scroll.left / cw) - 1);
  /** Cells of the drum on screen: all of it, or as many whole ones as fit. Its end is a fixed mark after them. */
  const shown = loop ? (whole ? period : Math.max(1, Math.min(period, Math.floor(scroll.width / cw)))) : 0;
  const lastCell = loop ? r + shown : Math.min(cells, Math.ceil((scroll.left + scroll.width) / cw) + 1);
  /** How far the drum is turned, in pixels. */
  const shiftX = r * cw;
  /** The laps on screen (just one, the film, when it is not a loop), and where each starts. */
  const laps: number[] = [];
  if (loop) for (let l = Math.floor(firstCell / period); l <= Math.floor(Math.max(firstCell, lastCell - 1) / period); l++) laps.push(l);
  else laps.push(0);
  const lapX = (lap: number) => lap * period * cw;
  const rowsTop = RULER_H + ROW_GAP + RESULT_H + RESULT_GAP;
  const tops: number[] = [];
  let height = rowsTop;
  for (const row of rows) {
    tops.push(height);
    height += rowHeight(row) + ROW_GAP;
  }
  /** Each track's row: its own, or its closed group's. */
  const rowIndex = new Map<TrackId, number>();
  rows.forEach((row, i) => {
    if (row.kind === "track") rowIndex.set(row.track.id, i);
    else if (row.collapsed) for (const t of row.tracks) rowIndex.set(t, i);
  });
  const rowOf = (track: TrackId) => rowIndex.get(track) ?? -1;
  const topOf = (track: TrackId) => tops[rowOf(track)] ?? 0;
  const heightOf = (track: TrackId) => (rowOf(track) < 0 ? TRACK_H : rowHeight(rows[rowOf(track)]!));
  /** The row at a height in the timeline (from its top), -1 above the tracks. */
  const rowAtY = (y: number) => {
    if (y < rowsTop) return -1;
    const i = tops.findIndex((t, k) => y < t + rowHeight(rows[k]!) + ROW_GAP);
    return i < 0 ? rows.length - 1 : i;
  };
  const selected = new Set(selection);
  const aspect = film.settings.width / film.settings.height;

  const onScroll = (el: HTMLDivElement) => setScroll({ left: el.scrollLeft, width: el.clientWidth });

  /** Zoom buttons: around the cursor. */
  const zoomBy = (factor: number) => {
    const el = scroller.current;
    const next = Math.max(MIN_CW, Math.min(MAX_CW, cw * factor));
    if (el && !loop) zoomAnchor.current = { cell: cursor.cell + 0.5, x: (cursor.cell + 0.5) * cw - el.scrollLeft };
    setCw(next);
    saveZoom(next);
  };

  /** Cell and track row under a pointer event, in the canvas. */
  const at = (e: { clientX: number; clientY: number }) => {
    const box = scroller.current!.getBoundingClientRect();
    const x = e.clientX - box.left + scroller.current!.scrollLeft + shiftX;
    const y = e.clientY - box.top + scroller.current!.scrollTop;
    const v = Math.max(0, Math.floor(x / cw));
    const row = rowAtY(y);
    const shown = rows[row];
    // A closed group's row stands for its top track.
    const track = !shown || y >= height ? null : shown.kind === "track" ? shown.track : shown.collapsed ? film.tracks.find((t) => t.id === shown.tracks.at(-1)) ?? null : null;
    // Past the end only the next cell exists (where new pictures go).
    return { x, y, v, cell: loop ? wrap(v) : Math.min(v, film.length), row, track };
  };

  // Results row: one box per run of cells that look the same (empty cells get none).
  const runs: { start: number; end: number }[] = [];
  {
    let prev = "";
    for (let c = firstCell; c < (loop ? lastCell : Math.min(lastCell, film.length)); c++) {
      // A loop's runs end where it starts again.
      if (loop && wrap(c) === 0) prev = "";
      const key = stackAt(film, wrap(c), { index })
        .map((s) => s.clipId)
        .join("|");
      if (key && runs.length && key === prev && runs[runs.length - 1]!.end === c) runs[runs.length - 1]!.end = c + 1;
      else if (key) runs.push({ start: c, end: c + 1 });
      prev = key;
    }
  }

  /** Pictures in the block between two pictures: the rows from one to the other, and the cells they span. */
  const rangeBetween = (a: Clip, b: Clip): ClipId[] => {
    const ra = tracks.findIndex((t) => t.id === a.track);
    const rb = tracks.findIndex((t) => t.id === b.track);
    const rows = new Set(tracks.slice(Math.min(ra, rb), Math.max(ra, rb) + 1).map((t) => t.id));
    const from = Math.min(a.start, b.start);
    const to = Math.max(clipEnd(a), clipEnd(b));
    return Object.values(film.clips)
      .filter((c) => rows.has(c.track) && c.start < to && clipEnd(c) > from)
      .map((c) => c.id);
  };
  /** The picture and the ones right after it in its track, up to the first empty cell. */
  const runFrom = (c: Clip): ClipId[] => {
    const list = index.get(c.track) ?? [];
    const out: ClipId[] = [];
    let end = c.start;
    for (const x of list) {
      if (x.start < c.start) continue;
      if (x.start !== end) break;
      out.push(x.id);
      end = clipEnd(x);
    }
    return out;
  };
  /** The picture and every one after it in its track. */
  const forwardFrom = (c: Clip): ClipId[] => (index.get(c.track) ?? []).filter((x) => x.start >= c.start).map((x) => x.id);

  /** A camera's live picture as a cell item, drawn as its track draws pictures. */
  const liveItem = (rigId: string, track: Track): CellItem => ({
    kind: "live",
    frame: () => {
      const camera = useCamera.getState();
      const rig = camera.rigs.find((r) => r.id === rigId);
      return rig ? camera.liveOf(rig) : null;
    },
    ...shotOn(rigs.find((r) => r.id === rigId), track),
  });
  const clipItem = (track: Track, c: Clip, cell: number): CellItem => ({
    kind: "picture",
    media: c.media,
    opacity: c.opacity * fadeAt(c, cell),
    transform: composeTransforms(track.transform, c.transform),
    look: c.look,
    strokes: c.strokes,
  });
  /** Cells of a clip that are on screen. */
  const cellsOf = (c: Clip, length: number, lap: number): number[] => {
    const out: number[] = [];
    const from = firstCell - lap * period;
    const to = lastCell - lap * period;
    for (let cell = Math.max(c.start, from); cell < Math.min(c.start + length, to); cell++) out.push(cell);
    return out;
  };
  // Results row: the film at each cell on screen, with every camera live where it aims.
  // A loop film: a camera aims inside the drum.
  const liveTargets = rigs.filter((r) => r.source && r.live).map((r) => ({ id: r.id, target: { ...r.target, cell: wrap(r.target.cell) } }));
  const resultCells: { cell: number; items: CellItem[] }[] = [];
  for (let c = firstCell; c < lastCell; c++) {
    const stack = wrap(c) < film.length ? stackAt(film, wrap(c), { index }) : [];
    const lives = liveTargets.filter((l) => l.target.cell === wrap(c));
    if (!stack.length && !lives.length) continue;
    const items: CellItem[] = [];
    for (const t of film.tracks) {
      if (!t.visible) continue;
      const live = lives.find((l) => l.target.track === t.id);
      if (live) items.push(liveItem(live.id, t));
      else {
        const it = stack.find((i) => i.trackId === t.id);
        if (it) items.push({ kind: "picture", media: it.media, opacity: it.opacity, transform: it.transform, look: it.look, strokes: it.strokes });
      }
    }
    resultCells.push({ cell: c, items });
  }

  const visibleClips = (track: Track, lap: number): Clip[] =>
    (index.get(track.id) ?? []).filter((c) => clipEnd(c) > firstCell - lap * period && c.start < lastCell - lap * period);

  /**
   * Adds (or takes out) cells where the drum ends on screen, keeping the drum
   * turned so that it still starts with the same cell.
   */
  const resizeAtEnd = (delta: number) => {
    const at = wrap(r + shown);
    const end = at === 0 ? period : at;
    let next = r;
    if (delta > 0) next = end <= r ? r + delta : r;
    else {
      const k = Math.min(period - 1, -delta);
      // Cells taken out before the first one shown move it back.
      for (let i = 1; i <= k; i++) if (mod(end - i, period) < r) next--;
    }
    resizeDrum(at, delta);
    rotRef.current = -1;
    turn(next);
  };

  // -- pointer gestures ------------------------------------------------------

  // The curve's drawing: inside its track's row, over the sequence's bar.
  const CURVE_TOP = 5;
  const CURVE_H = TRACK_H - 20;
  const curveWidth = (pt: CurvePoint) => (curve?.clip.sound ? 1 : (film!.clips[pt.clip]?.length ?? 1));
  const curveY = (value: number) => (curve ? CURVE_TOP + (1 - (value - curve.span.min) / (curve.span.max - curve.span.min || 1)) * CURVE_H : 0);
  /** The place of the curve under the pointer, when it is on the line there (or on its control point). */
  const curveHit = (p: ReturnType<typeof at>): CurvePoint | null => {
    if (!curve || p.track?.id !== curve.clip.track) return null;
    const pt = curve.points.find((q) => p.cell >= q.cell && p.cell < q.cell + curveWidth(q));
    if (!pt) return null;
    return Math.abs(p.y - topOf(curve.clip.track) - curveY(pt.value)) <= 8 ? pt : null;
  };

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    // A click lets picked cells go, as in a text.
    useEditor.getState().setSpan(null);
    const p = at(e);
    if (picking) {
      // Picking where a camera's photos go: this click only does that.
      if (p.track) useCamera.getState().pick({ track: p.track.id, cell: p.cell });
      setHover(null);
      return;
    }
    if (micPicking) {
      // The same for a microphone.
      if (p.track) pickMic({ track: p.track.id, cell: p.cell });
      setHover(null);
      return;
    }
    // Picking the lasso's background plate: this click only does that.
    if (p.track && pickPlateAt(p.track.id, p.cell)) return;
    if (p.y < RULER_H) {
      if (loop) {
        // A loop: drag where it starts again to make it longer or shorter; drag the ruler to turn the drum.
        capturePointer(e);
        if ((e.target as HTMLElement).closest("[data-drum-end]")) setGesture({ kind: "length", x0: p.x, dx: 0 });
        else setGesture({ kind: "turn", cx0: e.clientX, rot0: r, moved: false });
        return;
      }
      // Ruler: pick the moment and show the film there.
      useEditor.getState().moveTo(p.cell, undefined);
      return;
    }
    // Past where a drum ends there are no cells.
    if (loop && p.v >= r + shown) return;
    if (p.y < rowsTop) {
      // Results: pick the column (the film as it comes out there); ⇧ extends, ⌘/Ctrl adds or takes out; drag one stretch to move it.
      const { setColumns, moveTo } = useEditor.getState();
      const shownRun = runs.find((r) => p.v >= r.start && p.v < r.end);
      // An empty cell (or a camera's live one) is a column of its own.
      const live = rigs.some((r) => r.source && r.live && wrap(r.target.cell) === p.cell);
      const run = shownRun
        ? { start: wrap(shownRun.start), end: wrap(shownRun.start) + shownRun.end - shownRun.start }
        : p.cell < film!.length || live
          ? { start: p.cell, end: p.cell + 1 }
          : null;
      moveTo(p.cell, undefined);
      if (!run) return setColumns(null);
      const picked = columns ?? [];
      if (e.shiftKey) return setColumns(extendColumns(picked, run));
      if (e.metaKey || e.ctrlKey) return setColumns(toggleColumns(picked, run));
      if (!columnsContain(picked, p.cell)) setColumns([run]);
      capturePointer(e);
      setGesture({ kind: "columns", x0: p.x, dx: 0, moved: false });
      return;
    }
    if (!p.track) return;
    // A microphone's live cell: dragging it records elsewhere.
    const liveMic = mics.find((m) => m.target.track === p.track!.id && wrap(m.target.cell) === p.cell);
    if (liveMic) {
      capturePointer(e);
      setGesture({ kind: "live", rig: liveMic.id, mic: true, x0: p.x, y0: p.y, moved: false, to: null });
      return;
    }
    // A camera's live cell: dragging it takes its photos elsewhere.
    const liveRig = rigs.find((r) => r.source && r.live && r.target.track === p.track!.id && wrap(r.target.cell) === p.cell);
    if (liveRig) {
      capturePointer(e);
      setGesture({ kind: "live", rig: liveRig.id, x0: p.x, y0: p.y, moved: false, to: null });
      return;
    }
    const onCurve = curveHit(p);
    if (onCurve) {
      capturePointer(e);
      setGesture({ kind: "curve", at: { clip: onCurve.clip, cell: onCurve.cell }, value: onCurve.value });
      return;
    }
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-clip]");
    const id = target?.dataset.clip;
    const { setSelection } = useEditor.getState();
    capturePointer(e);
    if (id) {
      const clip = film!.clips[id]!;
      const part = (e.target as HTMLElement).dataset;
      if (part.trim || part.stretch) {
        // Its own handle, or Alt on the trimming one: all of it squeezed or stretched into what is left.
        pickSequence(clip);
        setGesture({ kind: "trim", x0: p.x, id, edge: (part.trim ?? part.stretch) as Edge, dx: 0, stretch: !!part.stretch || e.altKey });
        return;
      }
      if (part.edge) {
        setGesture({ kind: "resize", x0: p.x, id, length0: clip.length, dx: 0, edge: part.edge as Edge });
        return;
      }
      if (part.seq) {
        // The sequence's bar: the whole sequence, to see it in the details and to drag it.
        const ids = pickSequence(clip);
        setGesture({ kind: "move", x0: p.x, y0: p.y, id, ids, moved: false, dx: 0, dy: 0, whole: true });
        return;
      }
      // A sequence picked whole and trimmed: dragging its pictures slides what it shows under its edges.
      const whole = selected.has(id) && (clip.seq ? shownSeq === clip.seq : !!clip.sound);
      if (whole && !(e.shiftKey || e.metaKey || e.ctrlKey)) {
        const room = slipRoom(film!, clip);
        if (room.min || room.max) {
          setGesture({ kind: "slip", x0: p.x, id, dx: 0 });
          return;
        }
      }
      // A sound is a run of cells: a click picks the cell, ⇧ the cells up to it; a double click (or ⌘/Ctrl) the whole sound.
      if (clip.sound && !(e.metaKey || e.ctrlKey) && !selected.has(id)) {
        const { cursor: at, moveTo } = useEditor.getState();
        setSelection([]);
        moveTo(p.cell, clip.track);
        if (e.shiftKey) useEditor.getState().setSpan({ track: clip.track, anchor: at.track === clip.track ? at.cell : p.cell });
        useLayers.getState().showCell(clip.track);
        return;
      }
      const add = e.metaKey || e.ctrlKey;
      const anchor = anchorRef.current ? film!.clips[anchorRef.current] : undefined;
      let ids = selection;
      if (e.shiftKey && anchor) {
        // ⇧: everything between the last picked picture and this one (⌘/Ctrl too: added).
        const range = rangeBetween(anchor, clip);
        ids = add ? [...new Set([...selection, ...range])] : range;
      } else if (add) {
        ids = selected.has(id) ? selection.filter((s) => s !== id) : [...selection, id];
        anchorRef.current = id;
      } else {
        if (!selected.has(id)) ids = [id];
        anchorRef.current = id;
      }
      lastDown.current = id;
      setSelection(ids);
      useEditor.getState().moveTo(Math.max(clip.start, Math.min(p.cell, clipEnd(clip) - 1)), clip.track);
      if (ids.length === 1) useLayers.getState().showCell(clip.track);
      if (ids.includes(id)) setGesture({ kind: "move", x0: p.x, y0: p.y, id, ids, moved: false, dx: 0, dy: 0 });
      return;
    }
    lastDown.current = null;
    setGesture({ kind: "band", x0: p.x, y0: p.y, x1: p.x, y1: p.y, add: e.shiftKey || e.metaKey || e.ctrlKey, base: selection });
  }

  /** Picks the whole sequence a clip is part of (a sound is one by itself) and shows its details. */
  function pickSequence(clip: Clip): ClipId[] {
    const ids = sequenceRun(film!, clip).map((c) => c.id);
    useEditor.getState().setSpan(null);
    useEditor.getState().setSelection(ids);
    if (clip.seq) useLayers.getState().showSequence(clip.seq);
    else useLayers.getState().showClip(clip.track);
    return ids;
  }

  function onPointerMove(e: React.PointerEvent) {
    {
      const p = at(e);
      hovered = p.track && !(loop && p.v >= r + shown) ? { track: p.track.id, cell: p.cell } : null;
    }
    if (picking || micPicking) {
      const p = at(e);
      const next = p.track ? { track: p.track.id, cell: p.cell, v: p.v } : null;
      if (next?.track !== hover?.track || next?.v !== hover?.v) setHover(next);
      return;
    }
    const gesture = gestureRef.current;
    if (!gesture) return;
    const p = at(e);
    if (gesture.kind === "turn") {
      const dx = e.clientX - gesture.cx0;
      if (gesture.moved || Math.abs(dx) > 4) {
        if (!gesture.moved) setGesture({ ...gesture, moved: true });
        turn(gesture.rot0 - Math.round(dx / cw));
      }
      return;
    }
    if (gesture.kind === "live") {
      const moved = gesture.moved || Math.abs(p.x - gesture.x0) + Math.abs(p.y - gesture.y0) > 4;
      const to = p.track && moved ? { track: p.track.id, cell: p.cell, v: p.v } : gesture.to;
      if (moved !== gesture.moved || to?.track !== gesture.to?.track || to?.v !== gesture.to?.v) setGesture({ ...gesture, moved, to });
      return;
    }
    if (gesture.kind === "curve") {
      if (!curve) return;
      const { min, max } = curve.span;
      const raw = max - ((p.y - topOf(curve.clip.track) - CURVE_TOP) / CURVE_H) * (max - min);
      const value = Math.max(min, Math.min(max, Math.round(raw * 100) / 100));
      if (value !== gesture.value) setGesture({ ...gesture, value });
      return;
    }
    if (gesture.kind === "length") {
      const dx = Math.max(1 - shown, Math.round((p.x - gesture.x0) / cw));
      if (dx !== gesture.dx) setGesture({ ...gesture, dx });
      return;
    }
    if (gesture.kind === "move") {
      // No further back than the first cell: past it, it stays there (in a loop it goes round instead).
      const first = loop ? -Infinity : Math.min(...gesture.ids.map((id) => film!.clips[id]?.start ?? 0));
      const dx = Math.max(-first, Math.round((p.x - gesture.x0) / cw));
      // Rows of tracks between where it was taken and the track under the pointer.
      const from = tracks.findIndex((t) => t.id === film!.clips[gesture.id]?.track);
      const over = p.track ? tracks.findIndex((t) => t.id === p.track!.id) : -1;
      const dy = from >= 0 && over >= 0 && rows[p.row]?.kind === "track" ? over - from : gesture.dy;
      const moved = gesture.moved || Math.abs(p.x - gesture.x0) + Math.abs(p.y - gesture.y0) > 4;
      if (dx !== gesture.dx || dy !== gesture.dy || moved !== gesture.moved) setGesture({ ...gesture, dx, dy, moved });
    } else if (gesture.kind === "resize") {
      const clip = film!.clips[gesture.id];
      let dx = Math.round((p.x - gesture.x0) / cw);
      // From the start: no further back than the first cell, and a cell of it stays.
      if (gesture.edge === "start" && clip) dx = Math.max(-clip.start, Math.min(gesture.length0 - 1, dx));
      if (dx !== gesture.dx) setGesture({ ...gesture, dx });
    } else if (gesture.kind === "slip") {
      const clip = film!.clips[gesture.id];
      if (!clip) return;
      const room = slipRoom(film!, clip);
      const dx = Math.max(room.min, Math.min(room.max, Math.round((p.x - gesture.x0) / cw)));
      if (dx !== gesture.dx) setGesture({ ...gesture, dx });
    } else if (gesture.kind === "trim") {
      const clip = film!.clips[gesture.id];
      if (!clip) return;
      const room = (gesture.stretch ? stretchRoom : trimRoom)(film!, clip, gesture.edge);
      const dx = Math.max(room.min, Math.min(room.max, Math.round((p.x - gesture.x0) / cw)));
      if (dx !== gesture.dx) setGesture({ ...gesture, dx });
    } else if (gesture.kind === "columns") {
      const dx = Math.round((p.x - gesture.x0) / cw);
      const moved = gesture.moved || Math.abs(p.x - gesture.x0) > 4;
      if (dx !== gesture.dx || moved !== gesture.moved) setGesture({ ...gesture, dx, moved });
    } else {
      setGesture({ ...gesture, x1: p.x, y1: p.y });
      const [x0, x1] = [Math.min(gesture.x0, p.x), Math.max(gesture.x0, p.x)];
      const [y0, y1] = [Math.min(gesture.y0, p.y), Math.max(gesture.y0, p.y)];
      if (x1 - x0 + (y1 - y0) <= 4) return;
      const inside = Object.values(film!.clips)
        .filter((c) => {
          if (rows[rowOf(c.track)]?.kind !== "track") return false;
          const top = topOf(c.track);
          return laps.some((l) => c.start * cw + lapX(l) < x1 && clipEnd(c) * cw + lapX(l) > x0) && top < y1 && top + TRACK_H > y0;
        })
        .map((c) => c.id);
      useEditor.getState().setSelection(gesture.add ? [...new Set([...gesture.base, ...inside])] : inside);
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const g = gestureRef.current;
    setGesture(null);
    if (!g) return;
    const p = at(e);
    if (g.kind === "turn") {
      if (!g.moved && p.v < r + shown) useEditor.getState().moveTo(p.cell, undefined);
      return;
    }
    if (g.kind === "curve") {
      // A click on the line puts the point at the value it has; dragged, at the one it was taken to.
      if (curve) useEditor.getState().commit(setPointOps(film!, curve.clip, curve.v, g.at, g.value), `Punto de ${CURVE_LABELS[curve.v].toLowerCase()}`, { plain: true });
      return;
    }
    if (g.kind === "length") {
      if (g.dx) resizeAtEnd(g.dx);
      return;
    }
    if (g.kind === "live" && g.mic) {
      const mic = mics.find((m) => m.id === g.rig);
      if (g.moved && g.to && mic) setMicTarget(mic.id, { track: g.to.track, cell: g.to.cell });
      else if (!g.moved && p.track && mic) {
        // A click shows the microphone's panel.
        useEditor.getState().moveTo(p.cell, p.track.id);
        useMics.setState({ activeMic: mic.id });
        usePaint.getState().setTool("mic");
        useLayers.setState({ panel: "tool" });
      }
      return;
    }
    if (g.kind === "live") {
      const rig = rigs.find((r) => r.id === g.rig);
      if (g.moved && g.to && rig && (g.to.track !== rig.target.track || g.to.cell !== wrap(rig.target.cell))) {
        // As picking its cell again: it becomes the camera in use, and starts a new sequence there.
        const camera = useCamera.getState();
        camera.startPicking(rig.id);
        camera.pick({ track: g.to.track, cell: g.to.cell });
      } else if (!g.moved && p.track) {
        useEditor.getState().setSelection([]);
        useEditor.getState().setColumns(null);
        useEditor.getState().moveTo(p.cell, p.track.id);
        // A click shows the camera's panel.
        if (rig) {
          const camera = useCamera.getState();
          camera.cancelPicking();
          camera.activate(rig.id);
          usePaint.getState().setTool("camera");
          useLayers.setState({ panel: "tool" });
        } else useLayers.getState().showCell(p.track.id);
      }
      return;
    }
    if (g.kind === "move" && g.moved && (g.dx || g.dy)) {
      const moves = g.ids.map((id) => {
        const c = film!.clips[id]!;
        const row = tracks.findIndex((t) => t.id === c.track);
        const to = row < 0 ? c.track : tracks[Math.max(0, Math.min(tracks.length - 1, row + g.dy))]!.id;
        return { id, track: to, start: wrap(c.start + g.dx) };
      });
      if (moves.every((m) => m.start >= 0)) moveClips(moves);
    } else if (g.kind === "move" && g.whole) {
      // A click on a sequence's bar: the sequence stays picked.
    } else if (g.kind === "slip") {
      const clip = film!.clips[g.id];
      const ops = clip && g.dx ? slipOps(film!, clip, g.dx) : [];
      if (ops.length) {
        const placed = ops.flatMap((op) => (op.type === "clip.place" ? op.clips.map((c) => c.id) : []));
        useEditor.getState().commit(ops, "Mover dentro del recorte", { selection: placed.length ? placed : [clip!.id] });
        if (clip!.seq) useLayers.getState().showSequence(clip!.seq);
      } else if (clip && Math.abs(p.x - g.x0) <= 4) {
        // A click: that picture alone (a sound: that cell of it), as on a sequence not picked.
        useEditor.getState().setSelection(clip.sound ? [] : [g.id]);
        useEditor.getState().moveTo(Math.max(clip.start, Math.min(p.cell, clipEnd(clip) - 1)), clip.track);
        useLayers.getState().showCell(clip.track);
      }
    } else if (g.kind === "trim") {
      const clip = film!.clips[g.id];
      const ops = clip && g.dx ? (g.stretch ? stretchOps : trimOps)(film!, clip, g.edge, g.dx) : [];
      if (ops.length) {
        // The sequence stays picked (its pictures are put again: some come back, some go).
        const placed = ops.flatMap((op) => (op.type === "clip.place" ? op.clips.map((c) => c.id) : []));
        useEditor.getState().commit(ops, g.stretch ? (clip!.sound ? "Comprimir o expandir sonido" : "Comprimir o expandir secuencia") : clip!.sound ? "Recortar sonido" : "Recortar secuencia", { selection: placed.length ? placed : [clip!.id] });
        if (clip!.seq) useLayers.getState().showSequence(clip!.seq);
      }
    } else if (g.kind === "resize" && g.edge === "start") {
      const clip = film!.clips[g.id];
      if (clip && g.dx) {
        // The picture stays as long as it is shown from the other side: it starts earlier or later.
        const update: Op = { type: "clip.update", id: g.id, patch: { length: g.length0 - g.dx } };
        const move: Op = { type: "clip.move", moves: [{ id: g.id, track: clip.track, start: clip.start + g.dx }] };
        useEditor.getState().commit(g.dx > 0 ? [update, move] : [move, update], "Cambiar el comienzo de la imagen");
      }
    } else if (g.kind === "move" && !g.moved && !(e.shiftKey || e.metaKey || e.ctrlKey) && e.detail < 2) {
      // A plain click on a picture of a group picks just that one.
      useEditor.getState().setSelection([g.id]);
      useLayers.getState().showCell(film!.clips[g.id]!.track);
    } else if (g.kind === "columns") {
      if (g.moved && g.dx) moveColumns(g.dx);
    } else if (g.kind === "resize" && g.dx) {
      const length = Math.max(1, g.length0 + g.dx);
      useEditor.getState().commit([{ type: "clip.update", id: g.id, patch: { length } }]);
    } else if (g.kind === "band" && Math.abs(p.x - g.x0) + Math.abs(p.y - g.y0) <= 4 && p.track) {
      // A click on an empty cell: that is where the next picture goes.
      if (!g.add) useEditor.getState().setSelection([]);
      useEditor.getState().setColumns(null);
      useEditor.getState().moveTo(p.cell, p.track.id);
      if (!g.add) useLayers.getState().showCell(p.track.id);
    }
  }

  /**
   * Double click: the whole sequence the cell is in, pictures or sound alike (a picture on its own:
   * the connected row from it on); triple: the whole track from it on.
   */
  function onClick(e: React.MouseEvent) {
    if (e.detail < 2 || !lastDown.current) return;
    const clip = film!.clips[lastDown.current];
    if (!clip) return;
    anchorRef.current = clip.id;
    if (e.detail === 2 && clip.seq && !clip.sound) return void pickSequence(clip);
    if (e.detail === 2 && clip.sound) return;
    useEditor.getState().setSelection(e.detail === 2 ? runFrom(clip) : forwardFrom(clip));
  }

  function onDoubleClick(e: React.MouseEvent) {
    const p = at(e);
    const point = curveHit(p);
    if (point && curve) {
      // On a control point of the curve: out it goes (its place follows the points around it again).
      if (point.key) useEditor.getState().commit(removePointOps(film!, curve.clip, curve.v, point), `Sacar un punto de ${CURVE_LABELS[curve.v].toLowerCase()}`, { plain: true });
      return;
    }
    // By the cell, not by what is under the pointer: the timeline holds the pointer since it went down.
    const hit = p.track ? clipAt(film!, p.track.id, p.cell)?.id : undefined;
    if (hit && film!.clips[hit]?.sound) {
      // The whole sound, every part of it (to move it, or to see and change all of it).
      useEditor.getState().setSpan(null);
      useEditor.getState().setSelection(sequenceRun(film!, film!.clips[hit]!).map((c) => c.id));
      useLayers.getState().showClip(film!.clips[hit]!.track);
      return;
    }
    if (!p.track || hit) return;
    // An empty cell of the film: the whole empty stretch it is in, picked (to take it out, mostly).
    const run = p.cell < film!.length ? runAt(film!, p.track.id, p.cell) : null;
    if (run && !run.filled) {
      const editor = useEditor.getState();
      editor.setSelection([]);
      editor.setColumns(null);
      editor.moveTo(run.end - 1, p.track.id);
      editor.setSpan({ track: p.track.id, anchor: run.start });
      return;
    }
    // Past the end: a picture from a file goes there.
    pickAt.current = { track: p.track.id, cell: p.cell };
    cellInput.current?.click();
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDropAt(null);
    const p = at(e);
    const to = { track: p.track?.id ?? cursor.track, cell: p.cell };
    const sfx = e.dataTransfer.getData(SFX_DRAG);
    if (sfx) {
      const { name, file } = JSON.parse(sfx) as { name: string; file: string };
      void insertSfx(name, file, to).catch((err) => console.error("[gepetta] sound effect", err));
      return;
    }
    const anim = ANIMATIONS.find((a) => a.id === e.dataTransfer.getData(ANIMATION_DRAG));
    if (anim) {
      // Over the track it is dropped on (on top of all, below the tracks).
      void animationToLibrary(anim).then((item) => item && placeFromLibrary([item], { track: p.track?.id ?? "", cell: p.cell }));
      return;
    }
    const ids = e.dataTransfer.getData(LIBRARY_DRAG);
    if (ids) {
      const library = useEditor.getState().library;
      const items = (JSON.parse(ids) as string[]).map((id) => library.find((i) => i.id === id)).filter((i) => !!i);
      const video = placeFromLibrary(items, to);
      if (video) void openVideo(video, "frames", to);
      return;
    }
    // Files from the computer go to the library too, to be put again later.
    const files = [...e.dataTransfer.files];
    if (files.length)
      void addToLibrary(files).then((items) => {
        const video = placeFromLibrary(items, to);
        if (video) void openVideo(video, "frames", to);
      });
  }

  /** Where something dragged from outside would go (the cell under the pointer). */
  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    const p = at(e);
    const track = p.track?.id ?? null;
    setDropAt((now) => (now?.cell === p.cell && now.track === track ? now : { cell: p.cell, track }));
  }

  // Where moved clips are drawn while dragging.
  const shift = (c: Clip, lap: number): { left: number; top: number } | null => {
    if (!gesture || gesture.kind !== "move" || !gesture.moved || !selected.has(c.id)) return null;
    const row = tracks.findIndex((t) => t.id === c.track);
    const to = Math.max(0, Math.min(tracks.length - 1, row + gesture.dy));
    return { left: Math.max(0, c.start + gesture.dx) * cw + lapX(lap), top: topOf(tracks[to]!.id) };
  };

  const ticks: number[] = [];
  // Labels at least ~28 px apart: every cell, or every 2, 3, 6 or 12…
  const every = [1, 2, 3, 6, 12, 24, 48, 96].find((n) => n * cw >= 28) ?? 96;
  for (let c = firstCell - (firstCell % every); c < lastCell; c += every) ticks.push(c);
  /** The picked cells' rows (a linked group's are picked whole). */
  const spanned = span ? spanCells() : null;

  /** ⇧ or ⌘/Ctrl on a head: picks several tracks (⇧: every one from the last picked; ⌘/Ctrl: one more, or one less). */
  const pickHeads = (id: TrackId, range: boolean) => {
    const { picked: now, setPicked } = useGroups.getState();
    if (range) {
      const from = tracks.findIndex((t) => t.id === (now.at(-1) ?? cursor.track));
      const to = tracks.findIndex((t) => t.id === id);
      const between = from < 0 || to < 0 ? [id] : tracks.slice(Math.min(from, to), Math.max(from, to) + 1).map((t) => t.id);
      // A closed group's row brings its tracks.
      const rowOfId = rows[rowOf(id)];
      const extra = rowOfId?.kind === "group" ? rowOfId.tracks : [];
      setPicked([...new Set([...now, ...between, ...extra])]);
    } else {
      const row = rows[rowOf(id)];
      const ids = row?.kind === "group" ? row.tracks : [id];
      setPicked(ids.every((x) => now.includes(x)) ? now.filter((x) => !ids.includes(x)) : [...new Set([...now, ...ids])]);
    }
  };

  /**
   * Where a dragged head goes, from the row it is let go on: above that row
   * (going up) or below it (going down); onto a group's open title, into the
   * group (a track) or above it (a group).
   */
  const headPlace = (d: HeadDrag, clientY: number): { to: number; join?: GroupId; row: number } | null => {
    const box = headsRef.current?.getBoundingClientRect();
    if (!box) return null;
    const i = rowAtY(clientY - box.top);
    const target = rows[i];
    if (!target) return null;
    const moving = new Set(d.kind === "track" ? [d.id] : groupTracks(film, d.id).map((t) => t.id));
    if (target.kind === "track" && moving.has(target.track.id)) return null;
    if (target.kind === "group" && d.kind === "group" && groupWithin(film, target.group.id, d.id)) return null;
    const rest = film.tracks.filter((t) => !moving.has(t.id));
    const at = (id: TrackId) => rest.findIndex((t) => t.id === id);
    const up = d.dy < 0;
    if (target.kind === "track") return { to: up ? at(target.track.id) + 1 : at(target.track.id), row: i };
    const members = target.tracks.filter((t) => !moving.has(t));
    if (!members.length) return null;
    if (target.collapsed) return { to: up ? at(members.at(-1)!) + 1 : at(members[0]!), row: i };
    return { to: at(members.at(-1)!) + 1, row: i, ...(d.kind === "track" ? { join: target.group.id } : {}) };
  };
  const dropHead = (d: HeadDrag, clientY: number) => {
    const place = headPlace(d, clientY);
    if (!place) return;
    const { commit } = useEditor.getState();
    if (d.kind === "group") return commit([{ type: "group.move", id: d.id, index: place.to }]);
    const ops: Op[] = [{ type: "track.move", trackId: d.id, index: place.to }];
    if (place.join) ops.push({ type: "track.update", trackId: d.id, patch: { group: place.join } });
    commit(ops, place.join ? `Meter "${film.tracks.find((t) => t.id === d.id)?.name}" en "${film.groups?.[place.join]?.name}"` : "Ordenar tracks");
  };
  // While dragging a head: a line where it would go (or a box around the group it would go into).
  let headMark: React.CSSProperties | null = null;
  if (headDrag?.moved) {
    const place = headPlace(headDrag, headDrag.y0 + headDrag.dy);
    if (place) {
      const top = tops[place.row]!;
      const h = rowHeight(rows[place.row]!);
      headMark = place.join ? { top, height: h } : { top: headDrag.dy < 0 ? top - ROW_GAP / 2 - 1 : top + h + ROW_GAP / 2 - 1, height: 2 };
    }
  }

  const pickIndex = rigs.findIndex((r) => r.id === picking);
  const micPickIndex = mics.findIndex((m) => m.id === micPicking);
  const pickColor = micPickIndex >= 0 ? micColor(micPickIndex) : rigColor(pickIndex);
  const anyPicking = !!picking || micPickIndex >= 0;

  return (
    <div className="timeline-wrap">
      {picking && pickIndex >= 0 && <PickingBar index={pickIndex} rig={rigs[pickIndex]!} color={pickColor} />}
      {micPickIndex >= 0 && <MicPickingBar index={micPickIndex} mic={mics[micPickIndex]!} color={pickColor} />}
      <div className={`timeline${anyPicking ? " picking" : ""}${loop ? " drum" : ""}`} style={{ ["--thumb-aspect" as string]: aspect, ...(anyPicking && { ["--rig" as string]: pickColor }) }}>
        <div className="tl-heads" ref={headsRef} style={{ minHeight: height + 40 }}>
          <div className="tl-head ruler" style={{ height: RULER_H }}>
            <button className="icon-btn small" onClick={() => zoomBy(1 / 1.5)} title={`Alejar (${MOD} + rueda, o pellizcar en el pad)`}>
              <Icon name="minus" size={14} />
            </button>
            <button className="icon-btn small" onClick={() => zoomBy(1.5)} title={`Acercar (${MOD} + rueda, o pellizcar en el pad)`}>
              <Icon name="plus" size={14} />
            </button>
            {film.tracks.some((t) => holdsSound(film, t)) && (
              <button
                className={`icon-btn small${scrub ? " on" : ""}`}
                onClick={() => useSound.getState().setScrub(!scrub)}
                title={scrub ? "Al moverte de celda suena su pedacito de sonido (tocá para que no suene)" : "Al moverte de celda no suena nada (tocá para escuchar el pedacito de cada celda)"}
              >
                <Icon name={scrub ? "sound" : "mute"} size={14} />
              </button>
            )}
            {film.tracks.some((t) => holdsSound(film, t)) && (
              <button
                className={`icon-btn small${soundView === "spectrum" ? " on" : ""}`}
                onClick={() => useSound.getState().setView(soundView === "spectrum" ? "wave" : "spectrum")}
                title={soundView === "spectrum" ? "El sonido se ve como espectro: abajo los graves, arriba los agudos (tocá para ver la onda)" : "El sonido se ve como onda (tocá para ver su espectro: graves y agudos)"}
              >
                <Icon name="spectrum" size={14} />
              </button>
            )}
          </div>
          <div className="tl-head main" style={{ height: RESULT_H, marginBottom: RESULT_GAP - ROW_GAP }}>
            Resultado
          </div>
          {rows.map((row) =>
            row.kind === "track" ? (
              <TrackHead
                key={row.track.id}
                track={row.track}
                current={row.track.id === cursor.track}
                picked={picked.includes(row.track.id)}
                pickTo={pickHeads}
                depth={row.depth}
                drag={headDrag}
                setDrag={setHeadDrag}
                drop={dropHead}
              />
            ) : (
              <GroupHead
                key={`g:${row.group.id}`}
                row={row}
                current={row.collapsed && row.tracks.includes(cursor.track)}
                height={rowHeight(row)}
                pickTo={pickHeads}
                depth={row.depth}
                drag={headDrag}
                setDrag={setHeadDrag}
                drop={dropHead}
              />
            ),
          )}
          {headMark && <div className="tl-drop" style={headMark} />}
          <div className="tl-adds">
            <button className="btn small ghost tl-add" onClick={() => addTrack()} title="Agregar un track vacío arriba (videos, imágenes y sonidos: desde la «Biblioteca»)">
              <Icon name="plus" size={14} /> Track
            </button>
          </div>
        </div>

        <div className="tl-body" ref={scroller} style={{ minHeight: height + 40 }} onScroll={(e) => onScroll(e.currentTarget)}>
          <div
            className="tl-canvas"
            style={{ width: loop ? scroll.width : cells * cw + 120, height: height + 40 }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerLeave={() => (hovered = null)}
            onPointerUp={onPointerUp}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            onContextMenu={(e) => {
              // The right button on a control point of the curve shown takes it out.
              const point = curveHit(at(e));
              if (!point || !curve) return;
              e.preventDefault();
              if (point.key) useEditor.getState().commit(removePointOps(film, curve.clip, curve.v, point), `Sacar un punto de ${CURVE_LABELS[curve.v].toLowerCase()}`, { plain: true });
            }}
            onDragOver={onDragOver}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(null)}
            onDrop={onDrop}
          >
            <div
              className="tl-drum"
              style={
                loop
                  ? {
                      transform: `translateX(${-shiftX}px)`,
                      // Only the drum's cells show: nothing past its end.
                      clipPath: `polygon(${shiftX}px 0, ${shiftX + shown * cw}px 0, ${shiftX + shown * cw}px 100%, ${shiftX}px 100%)`,
                    }
                  : undefined
              }
            >
            <div className="tl-ruler" style={{ height: RULER_H }}>
              {ticks.map((v) => {
                const c = wrap(v);
                return (
                  <span key={v} className={c % fps === 0 ? "sec" : ""} style={{ left: v * cw }}>
                    {c % fps === 0 ? `${c / fps}s` : c + 1}
                  </span>
                );
              })}
            </div>

            {resultCells.map(({ cell, items }) => (
              <div key={cell} className="tl-result" style={{ left: cell * cw + 1, width: cw - 2, top: RULER_H + ROW_GAP, height: RESULT_H }}>
                <CellCanvas filmId={filmId} film={film.settings} items={items} />
              </div>
            ))}

            {rows.map((row, i) =>
              row.kind === "track" ? (
                <div
                  key={row.track.id}
                  className={`tl-row${row.track.id === cursor.track ? " current" : ""}${row.track.visible ? "" : " off"}`}
                  style={{ top: tops[i], height: TRACK_H, backgroundSize: `${cw}px 100%`, ...(rowWidth !== undefined && { right: "auto", width: rowWidth }) }}
                />
              ) : (
                <div key={`g:${row.group.id}`} className={`tl-row group${row.collapsed ? " collapsed" : ""}`} style={{ top: tops[i], height: rowHeight(row), backgroundSize: `${cw}px 100%`, ...(rowWidth !== undefined && { right: "auto", width: rowWidth }) }} />
              ),
            )}
            <div className="tl-result-sep" style={{ top: RULER_H + ROW_GAP + RESULT_H + RESULT_GAP / 2 }} />
            {!loop && (
              <div
                className="tl-next"
                style={{ left: film.length * cw, width: cw, top: rowsTop, height: height - rowsTop }}
                title="La celda siguiente: lo nuevo va acá (la próxima foto, un dibujo nuevo). La película termina antes; con → agregás celdas."
              />
            )}

            {/* A closed group: a mark in each cell for each of its tracks with a picture there. */}
            {laps.map((l) =>
              rows.map((row, i) => {
                if (row.kind !== "group" || !row.collapsed) return null;
                const out = [];
                for (let v = Math.max(firstCell, l * period); v < (loop ? Math.min(lastCell, (l + 1) * period) : lastCell); v++) {
                  const c = wrap(v);
                  const marks = row.tracks.flatMap((t, k) => ((index.get(t) ?? []).some((x) => x.start <= c && clipEnd(x) > c) ? [k] : []));
                  if (!marks.length) continue;
                  out.push(
                    <div key={`m:${l}:${row.group.id}:${v}`} className="tl-marks" style={{ left: v * cw + lapX(0) + 1, width: cw - 2, top: tops[i]! + 4, height: GROUP_SHUT_H - 8 }}>
                      {marks.map((k) => (
                        <span key={k} style={{ background: MARK_COLORS[k % MARK_COLORS.length] }} />
                      ))}
                    </div>,
                  );
                }
                return out;
              }),
            )}

            {/* Cells picked with ⇧ + arrows, as picked text. */}
            {spanned &&
              laps.map((l) => {
                const shownRows = spanned.tracks.map(rowOf).filter((i) => i >= 0);
                if (!shownRows.length) return null;
                const r0 = Math.min(...shownRows);
                const r1 = Math.max(...shownRows);
                return (
                  <div
                    key={`span-${l}`}
                    className="tl-span"
                    style={{ left: spanned.start * cw + lapX(l), width: (spanned.end - spanned.start) * cw, top: tops[r0], height: tops[r1]! + rowHeight(rows[r1]!) - tops[r0]! }}
                  />
                );
              })}

            {/* The cell looked at (where an import goes). */}
            {laps.map((l) => (
              <div key={l} className="tl-cursor-cell" style={{ left: wrap(cursor.cell) * cw + lapX(l), width: cw, top: topOf(cursor.track), height: heightOf(cursor.track) }} />
            ))}
            {dropAt &&
              laps.map((l) => (
                <div
                  key={`drop${l}`}
                  className={`tl-drop${dropAt.track ? "" : " new"}`}
                  style={{ left: wrap(dropAt.cell) * cw + lapX(l), width: cw, top: dropAt.track ? topOf(dropAt.track) : height, height: dropAt.track ? heightOf(dropAt.track) : TRACK_H }}
                />
              ))}

            {laps.map((lap) =>
              tracks.map((t) =>
              visibleClips(t, lap).map((c) => {
                const moving = shift(c, lap);
                const resizing = gesture?.kind === "resize" && gesture.id === c.id ? gesture : null;
                const fromStart = resizing?.edge === "start" ? resizing.dx : 0;
                // The parts of one sound (a cell was taken from its middle) show as one, with a mark where a bit is missing.
                const ends = c.sound && c.seq && !moving ? runEnds.get(c.id) : undefined;
                const joinedBefore = !!ends && !ends.first;
                const joinedAfter = !!ends && !ends.last;
                const length = resizing ? Math.max(1, resizing.length0 + (fromStart ? -fromStart : resizing.dx)) : c.length;
                return (
                  <div
                    key={`${lap}:${c.id}`}
                    data-clip={c.id}
                    className={`tl-clip${selected.has(c.id) ? " selected" : ""}${moving ? " moving" : ""}${c.visible ? "" : " off"}${joinedBefore ? " joined-before" : ""}${joinedAfter ? " joined-after" : ""}`}
                    style={{ left: (moving?.left ?? (c.start + fromStart) * cw + lapX(lap)) + (joinedBefore ? 0 : 1), top: moving?.top ?? topOf(t.id), width: length * cw - (joinedBefore ? 0 : 1) - (joinedAfter ? 0 : 1), height: TRACK_H }}
                    title={`${c.name} · celdas ${c.start + 1}–${c.start + c.length}`}
                  >
                    {c.sound
                      ? (() => {
                          const shownCells = cellsOf(c, length, lap);
                          return shownCells.length ? <SoundStrip filmId={filmId} clip={c} from={shownCells[0]!} count={shownCells.length} cw={cw} fps={fps} /> : null;
                        })()
                      : cellsOf(c, length, lap).map((cell) => (
                          <div key={cell} className="tl-clip-cell" style={{ left: (cell - c.start) * cw, width: cw - (cell === c.start + length - 1 ? 2 : 0) }}>
                            <CellCanvas filmId={filmId} film={film.settings} items={[clipItem(t, c, cell)]} />
                          </div>
                        ))}
                    {!c.sound && length > 1 && cw * length >= 40 && <span className="tl-len">×{length}</span>}
                    {/* Pictures of one sequence: a bar of its color under them, joined from one to the next. */}
                    {/* A sound's edges trim it; a picture's make it last more or less. */}
                    {c.sound ? (
                      <>
                        {!joinedBefore && <span className="tl-edge start" data-trim="start" title="Recortar el comienzo" />}
                        {!joinedAfter && <span className="tl-edge" data-trim="end" title="Recortar el final" />}
                      </>
                    ) : (
                      <>
                        <span className="tl-edge start" data-edge="start" />
                        <span className="tl-edge" data-edge="end" />
                      </>
                    )}
                  </div>
                );
              }),
              ),
            )}

            {/* A sequence (pictures made together, or a sound): one bar of its color under all of it, to take it whole; its ends trim it. */}
            {laps.map((lap) =>
              tracks.map((t) => {
                const bars: { key: string; first: Clip; name: string; start: number; end: number; whole: [boolean, boolean] }[] = [];
                for (const c of visibleClips(t, lap)) {
                  if (!c.seq && !c.sound) continue;
                  const ends = c.seq ? runEnds.get(c.id) : { first: true, last: true };
                  const last = bars.at(-1);
                  if (last && c.seq && last.first.seq === c.seq && last.end === c.start && !ends?.first) {
                    last.end = clipEnd(c);
                    last.whole[1] = !!ends?.last;
                    last.name ||= sequenceTitle([c]);
                  } else bars.push({ key: c.id, first: c, name: sequenceTitle([c]), start: c.start, end: clipEnd(c), whole: [!!ends?.first, !!ends?.last] });
                }
                const stop = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onPointerUp: (e: React.PointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };
                const marks: React.ReactNode[] = [];
                bars.forEach((b, i) => {
                  // Where two sequences touch: a button on the joint makes them one.
                  const next = bars[i + 1];
                  if (next && next.start === b.end && b.whole[1] && next.whole[0] && !!next.first.sound === !!b.first.sound && !gesture) {
                    marks.push(
                      <button
                        key={`join:${lap}:${b.key}`}
                        className="tl-seq-btn join"
                        style={{ left: b.end * cw + lapX(lap), top: topOf(t.id) + TRACK_H - 4 }}
                        title="Unir estas dos secuencias en una"
                        {...stop}
                        onClick={(e) => {
                          e.stopPropagation();
                          joinWith(b.first, "end");
                        }}
                      >
                        ⛓
                      </button>,
                    );
                  }
                  // The cursor inside a sequence: scissors there cut it in two.
                  const at = wrap(cursor.cell);
                  if (cursor.track === t.id && at > b.start && at < b.end && !gesture) {
                    marks.push(
                      <button
                        key={`cut:${lap}:${b.key}`}
                        className="tl-seq-btn cut"
                        style={{ left: at * cw + lapX(lap), top: topOf(t.id) + TRACK_H - 4 }}
                        title={`Cortar la secuencia acá, antes de la celda ${at + 1}`}
                        {...stop}
                        onClick={(e) => {
                          e.stopPropagation();
                          cutAtCursor(b.first);
                        }}
                      >
                        ✂
                      </button>,
                    );
                  }
                });
                return [...marks, ...bars.map((b) => {
                  const c = b.first;
                  const moving = shift(c, lap);
                  const shown = c.seq ? shownSeq === c.seq : selected.has(c.id);
                  const roomy = (b.end - b.start) * cw >= 22;
                  return (
                    <div
                      key={`bar:${lap}:${b.key}`}
                      className={`tl-seq${shown ? " shown" : ""}${moving ? " moving" : ""}`}
                      data-clip={c.id}
                      data-seq="1"
                      style={{ left: (moving?.left ?? b.start * cw + lapX(lap)) + 1, width: (b.end - b.start) * cw - 2, top: (moving?.top ?? topOf(t.id)) + TRACK_H, background: sequenceColor(c.seq ?? c.id) }}
                      title="Secuencia: un clic la elige entera, arrastrando se mueve"
                    >
                      {b.name && (b.end - b.start) * cw >= 40 && <span className="tl-seq-name">{b.name}</span>}
                      {roomy && b.whole[0] && <span className="tl-trim start" data-trim="start" title="Recortar el comienzo (con Alt: comprimir o expandir)" />}
                      {roomy && b.whole[1] && <span className="tl-trim end" data-trim="end" title="Recortar el final (con Alt: comprimir o expandir)" />}
                      {roomy && b.whole[0] && <span className="tl-stretch start" data-stretch="start" style={{ bottom: TRACK_H - 16 }} title="Comprimir o expandir desde el comienzo" />}
                      {roomy && b.whole[1] && <span className="tl-stretch end" data-stretch="end" style={{ bottom: TRACK_H - 16 }} title="Comprimir o expandir desde el final" />}
                    </div>
                  );
                })];
              }),
            )}

            {/* The curve being worked on, over its sequence: a line through its places, a dot on each control point. */}
            {curve &&
              laps.map((l) => {
                const pts = gesture?.kind === "curve" ? withPoint(curve.points, curve.v, gesture.at, gesture.value) : curve.points;
                const x0 = pts[0]!.cell;
                const last = pts.at(-1)!;
                const w = (last.cell + curveWidth(last) - x0) * cw;
                const px = (pt: CurvePoint) => (pt.cell - x0 + curveWidth(pt) / 2) * cw;
                const line = [`0,${curveY(pts[0]!.value)}`, ...pts.map((pt) => `${px(pt)},${curveY(pt.value)}`), `${w},${curveY(last.value)}`].join(" ");
                const held = gesture?.kind === "curve" ? pts.find((pt) => pt.clip === gesture.at.clip && pt.cell === gesture.at.cell) : null;
                return (
                  <svg key={`curve${l}`} className="tl-curve" style={{ left: x0 * cw + lapX(l), top: topOf(curve.clip.track), width: w, height: TRACK_H }}>
                    <polyline points={line} />
                    {pts.filter((pt) => pt.key).map((pt) => (
                      <circle key={`${pt.clip}:${pt.cell}`} cx={px(pt)} cy={curveY(pt.value)} r={4} />
                    ))}
                    {held && (
                      <text x={Math.min(w - 30, px(held) + 7)} y={Math.max(11, curveY(held.value) - 6)}>
                        {Math.round(held.value * 100) / 100}
                      </text>
                    )}
                  </svg>
                );
              })}

            {/* A sequence being trimmed: where it will start and end. */}
            {gesture?.kind === "trim" &&
              film.clips[gesture.id] &&
              laps.map((l) => {
                const run = sequenceRun(film, film.clips[gesture.id]!);
                const start = run[0]!.start + (gesture.edge === "start" ? gesture.dx : 0);
                const end = clipEnd(run.at(-1)!) + (gesture.edge === "end" ? gesture.dx : 0);
                return <div key={`trim${l}`} className={`tl-trim-ghost${gesture.stretch ? " stretch" : ""}`} style={{ left: start * cw + lapX(l), width: (end - start) * cw, top: topOf(run[0]!.track), height: TRACK_H }} />;
              })}

            {/* What a trimmed sequence shows, being slid under its edges: by how many cells. */}
            {gesture?.kind === "slip" &&
              film.clips[gesture.id] &&
              laps.map((l) => {
                const run = sequenceRun(film, film.clips[gesture.id]!);
                const start = run[0]!.start;
                return (
                  <div key={`slip${l}`} className="tl-trim-ghost slip" style={{ left: start * cw + lapX(l), width: (clipEnd(run.at(-1)!) - start) * cw, top: topOf(run[0]!.track), height: TRACK_H }}>
                    <span>{gesture.dx > 0 ? `→ ${gesture.dx}` : gesture.dx < 0 ? `← ${-gesture.dx}` : "↔"}</span>
                  </div>
                );
              })}

            {columns &&
              laps.map((l) =>
                columns.map((c) => (
                  <Fragment key={`${l}:${c.start}`}>
                    <div
                      className={`tl-colsel${gesture?.kind === "columns" && gesture.moved ? " from" : ""}`}
                      style={{ left: c.start * cw + lapX(l), width: (c.end - c.start) * cw, top: RULER_H, height: height - RULER_H }}
                    />
                    {gesture?.kind === "columns" && gesture.moved && columns.length === 1 && (
                      <div
                        className="tl-colsel ghost"
                        style={{ left: Math.max(0, c.start + gesture.dx) * cw + lapX(l), width: (c.end - c.start) * cw, top: RULER_H, height: height - RULER_H }}
                      />
                    )}
                  </Fragment>
                )),
              )}

            {/* Each camera live in the cell it aims at. */}
            {laps.map((l) => rigs.map((r) => {
              if (!r.source || !r.live) return null;
              const target = r.target;
              const v = wrap(target.cell) + l * period;
              const track = film.tracks.find((t) => t.id === target.track);
              if (!track || rowOf(track.id) < 0 || v < firstCell || v > lastCell) return null;
              return (
                <div key={`live-${l}-${r.id}`} className="tl-livecell" style={{ left: v * cw + 1, width: cw - 2, top: topOf(track.id), height: heightOf(track.id) }}>
                  <CellCanvas filmId={filmId} film={film.settings} items={[liveItem(r.id, { ...track, opacity: 1 })]} />
                </div>
              );
            }))}

            {/* Where each camera puts its photos (not while its cell is being picked again). */}
            {laps.map((l) => rigs.map((r, i) => {
              if (!r.live || r.id === picking) return null;
              if (rowOf(r.target.track) < 0) return null;
              const color = rigColor(i);
              return (
                <div key={`${l}-${r.id}`} className={`tl-rig${r.id === activeRig ? " active" : ""}`} style={{ left: wrap(r.target.cell) * cw + lapX(l), width: cw, top: topOf(r.target.track), height: heightOf(r.target.track), borderColor: color }}>
                  <span style={{ background: color }}>{i + 1}</span>
                </div>
              );
            }))}

            {/* Each microphone in the cell it records from: what it hears now. */}
            {laps.map((l) =>
              mics.map((m, i) => {
                if (m.id === micPicking || rowOf(m.target.track) < 0) return null;
                const color = micColor(i);
                const h = heightOf(m.target.track);
                return (
                  <div
                    key={`mic-${l}-${m.id}`}
                    className={`tl-rig tl-mic${m.enabled ? "" : " off"}`}
                    style={{ left: wrap(m.target.cell) * cw + lapX(l), width: cw, top: topOf(m.target.track), height: h, borderColor: color }}
                    title={`${micLabel(m)}: lo que graba va desde acá (arrastralo para llevarlo a otra celda)`}
                  >
                    <MicLive id={m.id} color={color} width={Math.max(4, cw - 4)} height={Math.max(4, h - 4)} bars={Math.max(3, Math.min(12, Math.floor(cw / 4)))} />
                    <span style={{ background: color }}>{i + 1}</span>
                  </div>
                );
              }),
            )}

            {/* While they record: the cells each one fills, with its wave, as it goes. */}
            {recordingMics &&
              mics.map((m, i) =>
                rowOf(m.target.track) < 0 ? null : (
                  <MicRecording key={`rec-${m.id}`} id={m.id} color={micColor(i)} fps={film.settings.fps} cw={cw} left={m.target.cell * cw + lapX(laps[0] ?? 0)} top={topOf(m.target.track)} height={heightOf(m.target.track)} />
                ),
              )}

            {/* Dragging a camera's live cell: where it would go. */}
            {gesture?.kind === "live" && gesture.moved && gesture.to && (
              <div
                className="tl-pick"
                style={{
                  left: gesture.to.v * cw,
                  width: cw,
                  top: topOf(gesture.to.track),
                  height: heightOf(gesture.to.track),
                  ["--rig" as string]: gesture.mic ? micColor(mics.findIndex((m) => m.id === gesture.rig)) : rigColor(rigs.findIndex((r) => r.id === gesture.rig)),
                }}
              >
                <Icon name={gesture.mic ? "mic" : "camera"} size={Math.min(18, cw - 6)} />
              </div>
            )}

            {/* While picking a camera's cell: where it would go. */}
            {anyPicking && hover && (
              <div className="tl-pick" style={{ left: hover.v * cw, width: cw, top: topOf(hover.track), height: heightOf(hover.track) }}>
                <Icon name={picking ? "camera" : "mic"} size={Math.min(18, cw - 6)} />
              </div>
            )}

            {/* The selected cell, across every row; it stays marked while playing. */}
            {laps.map((l) => (
              <div key={l} className={`tl-selected${playing ? " playing" : ""}`} style={{ left: wrap(cursor.cell) * cw + lapX(l), width: cw, height }} />
            ))}
            {playing && <div className="tl-play" ref={playRef} style={{ height }} />}

            {gesture?.kind === "band" && (
              <div
                className="tl-band"
                style={{
                  left: Math.min(gesture.x0, gesture.x1),
                  top: Math.min(gesture.y0, gesture.y1),
                  width: Math.abs(gesture.x1 - gesture.x0),
                  height: Math.abs(gesture.y1 - gesture.y0),
                }}
              />
            )}

            {!loop && <button
              className="btn small ghost tl-extend"
              style={{ left: cells * cw + 8, top: rowsTop }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => extendFilm(film, 1)}
              title="Agregar un segundo de celdas vacías al final"
            >
              + 1 s
            </button>}
            </div>
            {/* Where the drum ends: a fixed mark (it does not turn with the drum); drag it to add or take out cells there. */}
            {loop && (
              <div className={`tl-drum-end${gesture?.kind === "length" ? " dragging" : ""}`} style={{ left: shown * cw, height }}>
                <span data-drum-end="1" title={`El loop tiene ${period} celdas: arrastrá para agregar celdas vacías acá o quitar las de antes`}>
                  ↻ {period}
                </span>
              </div>
            )}
            {gesture?.kind === "length" && (
              <div className="tl-seam ghost" style={{ left: Math.min(scroll.width - 2, (shown + gesture.dx) * cw), height }}>
                <span>
                  {period + gesture.dx} celdas ({gesture.dx > 0 ? `+${gesture.dx}` : gesture.dx})
                </span>
              </div>
            )}
          </div>
        </div>

        <input
          ref={cellInput}
          data-role="cell-image"
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && pickAt.current) void setCellImage(f, pickAt.current);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

/** Says which microphone's cell is being picked, until one is (or Esc). */
function MicPickingBar({ index, mic, color }: { index: number; mic: Mic; color: string }) {
  return (
    <div className="tl-picking-bar" style={{ ["--rig" as string]: color }}>
      <span className="rig-dot" style={{ background: color }}>
        {index + 1}
      </span>
      <span>
        Tocá la celda donde graba <strong>{micLabel(mic)}</strong> (cualquiera, en cualquier track: graba desde ahí, sobre lo que haya)
      </span>
      <button className="btn small" onClick={cancelPickingMic}>
        Cancelar (Esc)
      </button>
    </div>
  );
}

/** Says which camera's cell is being picked, until one is (or Esc). */
function PickingBar({ index, rig, color }: { index: number; rig: Rig; color: string }) {
  const label = useCamera((s) => s.labelOf(rig.source?.id ?? rig.deviceId)) ?? "la cámara";
  return (
    <div className="tl-picking-bar" style={{ ["--rig" as string]: color }}>
      <span className="rig-dot" style={{ background: color }}>
        {index + 1}
      </span>
      <span>
        Tocá la celda donde van las fotos de <strong>{label}</strong>
      </span>
      <button className="btn small" onClick={() => useCamera.getState().cancelPicking()}>
        Cancelar (Esc)
      </button>
    </div>
  );
}
