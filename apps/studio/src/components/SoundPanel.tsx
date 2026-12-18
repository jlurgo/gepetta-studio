import { SequenceCuts } from "./SequenceCuts";
import { sequenceName } from "./SequencePanel";
import { moveClips } from "../state/actions";
import { CurveBar, useCurveOf } from "./CurvePicker";
import { CELL_VALUES, CURVE_RANGE, type CellValues, type Op, applyOp, type Clip, clipAt, clipEnd, curvePoints, setPointOps, shiftCurveOps, soundRate, stretchOps, stretchRoom, trackVolume } from "@gepetta/core";
import { CURVE_LABELS } from "../state/curve";
import { CurveButton } from "./ShotEditor";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { makeBus } from "../media/mixer";
import { audio, playRun, soundBuffer } from "../media/sound";
import { sampleSpectrum, spectrumImage, spectrumNow, useSpectra } from "../media/spectrum";
import { useEditor } from "../state/editor";
import { OpacitySlider } from "./TrackPanel";

/** What changes a sound besides its volume: a level each for the whole sound, and a curve to shape it along. */
const EFFECTS: { v: CellValues; label?: string; step: number; show(value: number): string; hint: string }[] = [
  { v: "gains", step: 0.05, show: (x) => `${Math.round(x * 100)} %`, hint: "Más fuerte o más bajo (100 %: como es)" },
  { v: "pans", label: "Parlante", step: 0.05, show: (x) => (x ? `${x < 0 ? "izquierda" : "derecha"} ${Math.round(Math.abs(x) * 100)} %` : "al medio"), hint: "De qué parlante sale: izquierda, al medio o derecha" },
  { v: "pitches", label: "Tono", step: 0.5, show: (x) => (x ? `${x > 0 ? "+" : ""}${x} semitonos` : "como es"), hint: "Más agudo o más grave, durando lo mismo (12 semitonos: una octava)" },
  { v: "lows", step: 1, show: (x) => (x ? `${x > 0 ? "+" : ""}${x} dB` : "como son"), hint: "Más o menos graves (el cuerpo del sonido)" },
  { v: "mids", step: 1, show: (x) => (x ? `${x > 0 ? "+" : ""}${x} dB` : "como son"), hint: "Más o menos medios (donde están las voces)" },
  { v: "highs", step: 1, show: (x) => (x ? `${x > 0 ? "+" : ""}${x} dB` : "como son"), hint: "Más o menos agudos (el brillo del sonido)" },
  { v: "echoes", step: 0.05, show: (x) => (x ? `${Math.round(x * 100)} %` : "sin eco"), hint: "El sonido se repite, cada vez más bajito" },
  { v: "rooms", step: 0.05, show: (x) => (x ? `${Math.round(x * 100)} %` : "sin sala"), hint: "Como en un salón grande: el sonido queda sonando" },
];

function EffectLevel({ clip, effect }: { clip: Clip; effect: (typeof EFFECTS)[number] }) {
  const film = useEditor((s) => s.film)!;
  const curve = useCurveOf(clip)(effect.v);
  // A volume the whole sound had of its own (older films) counts in, and goes into its cells at the first change.
  const whole = effect.v === "gains" ? clip.opacity : 1;
  const range = CURVE_RANGE[effect.v]!;
  const first = Math.min(range.max, (curvePoints(film, clip, effect.v)[0]?.value ?? CELL_VALUES[effect.v]) * whole);
  const [value, setValue] = useState(first);
  useEffect(() => setValue(first), [first]);
  const label = effect.label ?? CURVE_LABELS[effect.v];
  const keep = (next: number) => {
    if (next === first) return;
    const fold: Op[] =
      whole === 1
        ? []
        : [{ type: "clip.update", id: clip.id, patch: { opacity: 1, sound: { ...clip.sound!, gains: Array.from({ length: clip.length }, (_, i) => Math.min(range.max, (clip.sound!.gains?.[i] ?? 1) * whole)) } } }];
    const folded = fold.reduce(applyOp, film);
    useEditor.getState().commit([...fold, ...shiftCurveOps(folded, folded.clips[clip.id]!, effect.v, next - first)], `${label} de «${clip.name}»`, { plain: true });
  };
  return (
    <label className="tool-size with-curve" title={`${effect.hint}. Mueve toda la curva, con la forma que tenga; doble clic lo deja como es.`}>
      <span>{label}</span>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={effect.step}
        value={value}
        onChange={(e) => setValue(Number(e.target.value))}
        onPointerUp={() => keep(value)}
        onKeyUp={() => keep(value)}
        onBlur={() => keep(value)}
        onDoubleClick={() => keep(CELL_VALUES[effect.v])}
      />
      <span>{effect.show(Math.round(value * 100) / 100)}</span>
      <CurveButton label={label} {...curve} />
    </label>
  );
}

/** How fast the sound plays: faster it is shorter and higher, slower longer and lower (as a record). */
function SoundSpeed({ clip }: { clip: Clip }) {
  const film = useEditor((s) => s.film)!;
  const rate = soundRate(clip);
  const [value, setValue] = useState(rate);
  useEffect(() => setValue(rate), [rate]);
  const keep = (next: number) => {
    if (Math.abs(next - rate) < 0.005) return;
    const room = stretchRoom(film, clip, "end");
    const by = Math.max(room.min, Math.min(room.max, Math.round((clip.length * rate) / next) - clip.length));
    if (!by) return setValue(rate);
    useEditor.getState().commit(stretchOps(film, clip, "end", by), `Velocidad de «${clip.name}»`);
  };
  return (
    <label className="tool-size" title="Más rápido dura menos y suena más agudo; más lento dura más y suena más grave (como un disco). Lo mismo que estirar el sonido desde su esquina de arriba. Doble clic: como es.">
      <span>Velocidad</span>
      <input type="range" min={0.5} max={2} step={0.05} value={Math.max(0.5, Math.min(2, value))} onChange={(e) => setValue(Number(e.target.value))} onPointerUp={() => keep(value)} onKeyUp={() => keep(value)} onBlur={() => keep(value)} onDoubleClick={() => keep(1)} />
      <span>×{Math.round(value * 100) / 100}</span>
    </label>
  );
}

/** The sound coming up from nothing at its start, or going down to nothing at its end: control points on its volume's curve. */
function SoundFades({ clip }: { clip: Clip }) {
  const film = useEditor((s) => s.film)!;
  const fade = (out: boolean) => {
    const points = curvePoints(film, clip, "gains");
    if (points.length < 2) return;
    // Over a second of it, or half of it when it is shorter.
    const n = Math.max(1, Math.min(Math.floor(points.length / 2), Math.round(film.settings.fps)));
    const [edge, inner] = out ? [points.at(-1)!, points.at(-1 - n)!] : [points[0]!, points[n]!];
    const ops: Op[] = [];
    let f = film;
    for (const [at, value] of [[inner, inner.value || 1], [edge, 0]] as const) {
      const step = setPointOps(f, f.clips[clip.id]!, "gains", at, value);
      f = step.reduce(applyOp, f);
      ops.push(...step);
    }
    if (ops.length) useEditor.getState().commit(ops, out ? "Fundido de salida" : "Fundido de entrada", { plain: true });
  };
  return (
    <div className="action-row" title="Ponen dos puntos en la curva de volumen, que después se pueden mover en la línea de tiempo">
      <button className="btn small" onClick={() => fade(false)}>
        Fundido de entrada
      </button>
      <button className="btn small" onClick={() => fade(true)}>
        Fundido de salida
      </button>
    </div>
  );
}

function SoundEffects({ clip }: { clip: Clip }) {
  return (
    <div className="sound-effects">
      {EFFECTS.slice(0, 2).map((e) => (
        <EffectLevel key={e.v} clip={clip} effect={e} />
      ))}
      <SoundFades clip={clip} />
      <SoundSpeed clip={clip} />
      {EFFECTS.slice(2).map((e) => (
        <EffectLevel key={e.v} clip={clip} effect={e} />
      ))}
    </div>
  );
}

const seconds = (s: number) => `${s.toLocaleString("es-AR", { maximumFractionDigits: 1 })} s`;

/** Plays a sound clip whole, from its first cell. */
async function listen(clip: Clip) {
  const { filmId, film } = useEditor.getState();
  if (!filmId || !film || !clip.sound) return;
  const ctx = audio();
  const buffer = await soundBuffer(filmId, clip.sound.ref);
  const track = film.tracks.find((t) => t.id === clip.track);
  // As it sounds in the film: through its track's volume and place.
  const bus = track ? makeBus(ctx, track, trackVolume(film, track), ctx.destination) : null;
  playRun(ctx, bus?.input ?? ctx.destination, buffer, { track: clip.track, clip, at: 0, cell: clip.start, count: clip.length }, film.settings.fps, ctx.currentTime, clip.opacity);
  // Let go of it once it (and an echo's tail) is over.
  if (bus) setTimeout(() => bus.dispose(), (clip.length / film.settings.fps + 4) * 1000);
}

const SPECTRUM_W = 252;
const SPECTRUM_H = 96;

/** The clip's spectrum, cell by cell: low sounds at the bottom, high ones at the top. */
function ClipSpectrum({ filmId, clip, fps }: { filmId: string; clip: Clip; fps: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const version = useSpectra((s) => s.version);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || !clip.sound) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(SPECTRUM_W * dpr);
    canvas.height = Math.round(SPECTRUM_H * dpr);
    const ctx = canvas.getContext("2d")!;
    const spectrum = spectrumNow(filmId, clip.sound.ref);
    if (!spectrum) return;
    const levels = new Uint8Array(canvas.width * canvas.height);
    const t0 = clip.sound.from;
    sampleSpectrum(levels, canvas.width, 0, canvas.width, spectrum, t0, t0 + (clip.length * soundRate(clip)) / fps);
    ctx.putImageData(spectrumImage(levels, canvas.width), 0, 0);
    // Where each cell starts, when they are not too close together.
    const cw = canvas.width / clip.length;
    if (cw >= 4 * dpr) {
      ctx.fillStyle = "rgb(0 0 0 / 0.45)";
      for (let i = 1; i < clip.length; i++) ctx.fillRect(Math.round(i * cw), 0, 1, canvas.height);
    }
  }, [filmId, clip, fps, version]);
  return (
    <div className="sound-spectrum" title="Espectro: abajo los sonidos graves, arriba los agudos; más claro, más fuerte">
      <canvas ref={ref} style={{ width: SPECTRUM_W, height: SPECTRUM_H }} />
      <span className="top">agudos</span>
      <span className="bottom">graves</span>
    </div>
  );
}

/** Putting a sound's start where a sequence of pictures starts (the sound and the picture of one video, say). */
function AlignSound({ clip }: { clip: Clip }) {
  const film = useEditor((s) => s.film)!;
  const starts = new Map<string, Clip[]>();
  for (const c of Object.values(film.clips)) if (c.seq && !c.sound) starts.set(c.seq, [...(starts.get(c.seq) ?? []), c]);
  const seqs = [...starts.entries()].map(([seq, clips]) => ({ seq, clips: clips.sort((a, b) => a.start - b.start) })).sort((a, b) => a.clips[0]!.start - b.clips[0]!.start);
  if (!seqs.length) return null;
  return (
    <label className="control">
      <span>Alinear el comienzo con una secuencia</span>
      <select
        value=""
        onChange={(e) => {
          const to = seqs.find((s) => s.seq === e.target.value)?.clips[0]?.start;
          if (to !== undefined && to !== clip.start) moveClips([{ id: clip.id, track: clip.track, start: to }]);
        }}
      >
        <option value="">Elegí la secuencia…</option>
        {seqs.map((s) => (
          <option key={s.seq} value={s.seq}>
            {sequenceName(s.clips)} (desde la celda {s.clips[0]!.start + 1})
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A sound clip's settings (the one picked, or the one at the cursor in a
 * sound track): its name, its own volume, how long it is and where in its
 * sound it starts; listening to it; making it last to the sound's end.
 */
export function SoundDetails({ clip: picked }: { clip: Clip | null }) {
  const film = useEditor((s) => s.film)!;
  const filmId = useEditor((s) => s.filmId)!;
  const cursor = useEditor((s) => s.cursor);
  const clip = picked ?? clipAt(film, cursor.track, cursor.cell) ?? null;
  const [name, setName] = useState(clip?.name ?? "");
  useEffect(() => setName(clip?.name ?? ""), [clip?.name]);
  if (!clip?.sound) {
    return (
      <p className="hint">
        Celda vacía de un track de sonido. Desde la «Biblioteca» arrastrás acá música o efectos; con un micrófono (en la barra, al lado de las cámaras) grabás mientras se reproduce la película.
      </p>
    );
  }
  const fps = film.settings.fps;
  const { ref, from } = clip.sound;
  const commit = useEditor.getState().commit;
  const rest = Math.max(1, Math.ceil(((ref.duration - from) * fps) / soundRate(clip) - 1e-6));
  return (
    <div className="layer-details">
      <label className="control">
        <span>Nombre</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== clip.name && commit([{ type: "clip.update", id: clip.id, patch: { name: name.trim() } }])}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </label>
      <ClipSpectrum filmId={filmId} clip={clip} fps={fps} />
      <SoundEffects key={`fx-${clip.id}`} clip={clip} />
      <CurveBar clip={clip} vars={[]} />
      <p className="hint">El volumen y el parlante de cada celda también se pintan en la pantalla grande con las herramientas «Volumen» y «Parlante» de la barra.</p>
      <p className="hint">
        Celdas {clip.start + 1}–{clipEnd(clip)} ({clip.length} {clip.length === 1 ? "celda" : "celdas"}, {seconds(clip.length / fps)}) · desde el segundo {seconds(from)} de un sonido de {seconds(ref.duration)}.
      </p>
      <div className="action-row">
        <button className="btn small" onClick={() => void listen(clip)}>
          ▶ Escuchar
        </button>
        <button
          className="btn small"
          disabled={clip.length === rest}
          onClick={() => commit([{ type: "clip.update", id: clip.id, patch: { length: rest } }], "Sonido hasta el final")}
          title="Que dure hasta que se termina el sonido (tapa lo que haya después en el track)"
        >
          Hasta el final
        </button>
      </div>
      <SequenceCuts clip={clip} />
      <AlignSound clip={clip} />
      <p className="hint">
        Cada celda es un pedacito del sonido: ⌫ saca el de la celda, la barra mete silencio, Ctrl + X / C / V lo cortan, copian y pegan, y arrastrando el borde se alarga o se
        acorta.
      </p>
    </div>
  );
}
