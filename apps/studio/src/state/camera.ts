import { IDENTITY_TRANSFORM, type Look, type Track, type Transform2D, composeTransforms, newId, wrapCell } from "@gepetta/core";
import { type CameraControl, type ControlValue, type ControlValues, manualDefaults, setupOrder, setupStep, snapshotControls } from "@gepetta/protocol";
import { create } from "zustand";
import { dslrAvailable, listDslrs, openDslr } from "../capture/dslr";
import { openPhone } from "../capture/phone";
import { useRemote } from "../capture/remote";
import { type CameraSource, type LiveFrame, type SourceOption, quarterTurns, rotateFrame } from "../capture/types";
import { RESOLUTIONS, describeMediaError, listWebcams, openWebcam } from "../capture/webcam";
import type { DslrErrorCode } from "../native";
import type { CameraSetup } from "../storage";
import { useBusy } from "./busy";
import { type GridCursor, useEditor } from "./editor";
import { useFocusProbes } from "./focusProbes";
import { recallCell, rememberCell } from "./liveCells";

/**
 * Cameras in use. Each one is a tool with its own target (a track and a cell)
 * where its photos go; the target moves on after each photo. A camera shows
 * live on the grid (its cell and the stage) only once a cell is chosen for it
 * (`live`); until then, and after it is taken off (`setLive`), it shows
 * nothing. Several can be open at once. The grid cursor is only what is looked
 * at: a target is chosen on purpose, by picking a cell for a camera (`picking`).
 *
 * One is "active": the panels (settings, focus, magnifier) act on it. The
 * top-level fields (`source`, `controls`, …) mirror the active camera, so those
 * panels need not know about the others.
 */
export interface Rig {
  id: string;
  /** Which device, e.g. "webcam:abc", "dslr:usb:001,005", "phone:<session>"; null = default webcam. */
  deviceId: string | null;
  source: CameraSource | null;
  controls: CameraControl[];
  opening: boolean;
  error: { message: string; code?: DslrErrorCode } | null;
  /** A 1× snapshot of the live view, taken when the magnifier turns on, to steer it. */
  overview: string | null;
  /** What the device last said about its orientation (phones). */
  autoRotation: number | null;
  /** Where its photos go. */
  target: GridCursor;
  /** Its live view is placed on `target` (shown there and on the stage): on only once a cell is chosen, off until then and after it is taken off. */
  live: boolean;
  /** Shoots with the big camera button (with every other enabled camera). */
  enabled: boolean;
  /** Video being recorded: pictures taken so far. */
  recording: { cells: number } | null;
  /** How its pictures go into the film; seen live, and kept by each photo (changeable later). */
  shot: Shot;
  /** The sequence its photos go into; a new one each time its cell is picked. */
  seq: string;
}

/** A camera's settings for its pictures: what each photo or recorded picture starts with. */
export interface Shot {
  transform: Transform2D;
  opacity: number;
  look: Look;
}

/** One color per camera, to tell them and their cells apart. */
export const RIG_COLORS = ["#ff5b5b", "#5cc8b5", "#ffd84a", "#b98cff", "#ff9a3d"];

export function rigColor(index: number): string {
  return RIG_COLORS[Math.max(0, index) % RIG_COLORS.length]!;
}

export const PLAIN_SHOT: Shot = { transform: IDENTITY_TRANSFORM, opacity: 1, look: {} };

/** How a camera's live picture shows in a track: the track's settings with the camera's on top. */
export function shotOn(rig: Rig | undefined, track: Pick<Track, "transform" | "opacity">): { transform: Transform2D; opacity: number; look?: Look } {
  const shot = rig?.shot ?? PLAIN_SHOT;
  return { transform: composeTransforms(track.transform, shot.transform), opacity: track.opacity * shot.opacity, look: shot.look };
}

interface CameraState {
  /** Webcams and DSLRs found; phones come from useRemote. */
  webcams: SourceOption[];
  dslrs: SourceOption[];
  rigs: Rig[];
  activeRig: string | null;
  resolutionId: string;
  /** The camera whose target is being picked in the timeline. */
  picking: string | null;
  /** Makes a camera the active one and waits for a cell to be picked for it. */
  startPicking(rigId: string): void;
  /** Picks the cell for the camera being picked for, and stops picking. */
  pick(target: GridCursor): void;
  cancelPicking(): void;
  /** Shows or hides a camera's live view on the grid (a hidden webcam turns off until it is shown again). */
  setLive(rigId: string, on: boolean): void;
  setEnabled(rigId: string, enabled: boolean): void;
  /** The camera's next photos start a sequence of their own. */
  newSequence(rigId: string): void;
  /** Changes a camera's settings for its pictures (remembered for that camera). */
  setShot(rigId: string, shot: Partial<Shot>): void;

  // The active camera, mirrored (see Rig).
  selectedId: string | null;
  source: CameraSource | null;
  controls: CameraControl[];
  opening: boolean;
  error: { message: string; code?: DslrErrorCode } | null;
  overview: string | null;
  autoRotation: number | null;

  /** What a click on the live view does. */
  pointerTool: "none" | "focus" | "probe";
  setPointerTool(tool: "none" | "focus" | "probe"): void;
  /** The active camera's name as listed. */
  sourceLabel(): string | null;
  labelOf(deviceId: string | null): string | null;
  /** Turn chosen for each camera (by name): "auto" follows the device when it knows (phones). */
  rotations: Record<string, "auto" | number>;
  /** Clockwise degrees applied to the active camera's picture. */
  rotation(): 0 | 90 | 180 | 270;
  rotationOf(rig: Rig): 0 | 90 | 180 | 270;
  /** Turns the active camera's picture a quarter turn (±90) from what is shown now, or back to automatic. */
  rotate(delta: 90 | -90 | "auto"): void;
  /** The active camera's live picture, upright. */
  live(): LiveFrame | null;
  liveOf(rig: Rig): LiveFrame | null;
  /** Where a camera's photos go now. */
  targetOf(rig: Rig): GridCursor;
  /** Moves a camera's target; the grid cursor goes along if it was looking at it. */
  setTarget(rigId: string, target: GridCursor): void;

  /** Opens the cameras used last time (or the default webcam). */
  start(): Promise<void>;
  /** Closes every camera. */
  stop(): void;
  /** Switches the active camera to another device. */
  select(deviceId: string): Promise<void>;
  /** Opens one more camera and makes it the active one. */
  addCamera(deviceId: string): Promise<void>;
  removeCamera(rigId: string): void;
  /** A camera's device is gone (a phone disconnected): it stays, without picture, saying why. */
  lose(rigId: string, message: string): void;
  /** Gives a camera another device (a phone that came back has a new session). */
  setDevice(rigId: string, deviceId: string): Promise<void>;
  activate(rigId: string): void;
  selectResolution(id: string): Promise<void>;
  setControl(control: CameraControl, value: ControlValue): Promise<void>;
  /** A camera's configuration as it is now (null while it is not open). */
  currentSetup(rigId: string): CameraSetup | null;
  /** Sets a camera as a configuration says (what it has of it), and the film remembers it so. */
  applySetup(rigId: string, setup: Pick<CameraSetup, "controls" | "shot">): Promise<void>;
  /** Puts every open camera as the film remembers it (a film just opened). */
  restoreAll(): void;
  setRecording(rigId: string, recording: Rig["recording"]): void;
  refreshDevices(): Promise<void>;
}

const PREFS_KEY = "gepetta.camera";
const MODEL_KEY = "gepetta.camera.dslrModel";
const ROTATIONS_KEY = "gepetta.camera.rotations";
const SHOTS_KEY = "gepetta.camera.shots";
const RECONNECT_MS = 3000;

interface Prefs {
  /** Devices open last time (phones are never restored: their session changes). */
  devices: (string | null)[];
  resolutionId: string;
}

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    const listed: unknown[] = Array.isArray(p.devices) ? p.devices : [p.selectedId ?? null];
    // A device is one camera: a list saved with one twice (it happened with a DSLR that would not open) is mended.
    const devices = [...new Set(listed)].filter((d): d is string | null => d === null || (typeof d === "string" && !d.startsWith("phone:")));
    // No cameras is a choice too (all were taken off, or only phones were in use): only a first run starts with the webcam.
    const untouched = !Array.isArray(p.devices) && p.selectedId === undefined;
    return { devices: untouched ? [null] : devices, resolutionId: p.resolutionId ?? "1080" };
  } catch {
    return { devices: [null], resolutionId: "1080" };
  }
}

/**
 * The DSLRs that already are a camera in the bar. One that is open holds its
 * port; one that is not (asleep, unplugged, refusing) has a port that may have
 * changed since, so it holds a found camera nobody else has: found again, it is
 * that same tool coming back, never a second one.
 */
export function claimedDslrs(rigs: Pick<Rig, "deviceId" | "source">[], found: { id: string }[]): Set<string> {
  const listed = new Set(found.map((d) => d.id));
  const held = new Set<string>();
  const adrift: unknown[] = [];
  for (const r of rigs) {
    const id = r.source?.id ?? r.deviceId;
    if (!id?.startsWith("dslr:")) continue;
    if (r.source || listed.has(id)) held.add(id);
    else adrift.push(r);
  }
  for (const d of found) {
    if (adrift.length === 0) break;
    if (!held.has(d.id)) {
      held.add(d.id);
      adrift.pop();
    }
  }
  return held;
}

function savePrefs(rigs: Rig[], resolutionId: string) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ devices: rigs.map((r) => r.deviceId), resolutionId }));
  } catch {
    // Preferences are a convenience only.
  }
}

function loadRotations(): Record<string, "auto" | number> {
  try {
    return JSON.parse(localStorage.getItem(ROTATIONS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function saveRotations(rotations: Record<string, "auto" | number>) {
  try {
    localStorage.setItem(ROTATIONS_KEY, JSON.stringify(rotations));
  } catch {
    // Only a convenience.
  }
}

/** Each camera's settings for its pictures, by camera name. */
function loadShots(): Record<string, Shot> {
  try {
    return JSON.parse(localStorage.getItem(SHOTS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function saveShot(label: string, shot: Shot) {
  try {
    localStorage.setItem(SHOTS_KEY, JSON.stringify({ ...loadShots(), [label]: shot }));
  } catch {
    // Only a convenience.
  }
}

function errorMessage(e: unknown): string {
  if (e instanceof DOMException) return describeMediaError(e);
  // Electron prefixes errors thrown in the main process.
  return e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e);
}

/** Bumped by every (re)open of a camera, so a slow, superseded open does not win. */
const generations = new Map<string, number>();
const unsubscribes = new Map<string, () => void>();
/** Cameras being set from a configuration: what changes then is not the user's doing. */
const applying = new Set<string>();
/** When the user last changed each camera, and the pending note of it in the film. */
const touched = new Map<string, number>();
const noting = new Map<string, ReturnType<typeof setTimeout>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolves when the camera says something changed, or after `ms`. */
function heard(source: CameraSource, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      off();
      resolve();
    };
    const timer = setTimeout(done, ms);
    const off = source.onChange(done);
  });
}
let reconnectTimer: ReturnType<typeof setInterval> | undefined;

function newRig(deviceId: string | null, target: GridCursor): Rig {
  return {
    id: newId(),
    deviceId,
    source: null,
    controls: [],
    opening: false,
    error: null,
    overview: null,
    autoRotation: null,
    target,
    live: false,
    enabled: true,
    recording: null,
    shot: PLAIN_SHOT,
    seq: newId(),
  };
}

export const useCamera = create<CameraState>((set, get) => {
  /** Copies the active camera's fields to the top level. */
  function mirror() {
    const rig = get().rigs.find((r) => r.id === get().activeRig);
    set({
      selectedId: rig?.deviceId ?? null,
      source: rig?.source ?? null,
      controls: rig?.controls ?? [],
      opening: rig?.opening ?? false,
      error: rig?.error ?? null,
      overview: rig?.overview ?? null,
      autoRotation: rig?.autoRotation ?? null,
    });
  }

  function patch(rigId: string, changes: Partial<Rig>) {
    set({ rigs: get().rigs.map((r) => (r.id === rigId ? { ...r, ...changes } : r)) });
    if (rigId === get().activeRig) mirror();
  }

  function rig(rigId: string): Rig | undefined {
    return get().rigs.find((r) => r.id === rigId);
  }

  function detach(rigId: string) {
    unsubscribes.get(rigId)?.();
    unsubscribes.delete(rigId);
    rig(rigId)?.source?.close();
  }

  function attach(rigId: string, source: CameraSource | null) {
    detach(rigId);
    if (rigId === get().activeRig) {
      // A different camera frames differently: old measuring spots no longer apply.
      useFocusProbes.getState().clear();
      set({ pointerTool: "none" });
    }
    patch(rigId, { source, controls: source?.controls() ?? [], overview: null });
    if (source) {
      unsubscribes.set(
        rigId,
        source.onChange(() => {
          patch(rigId, { controls: source.controls(), autoRotation: source.autoRotation?.() ?? null });
          // What a change of the user's ends up as may come a moment later (a phone answers; an automatic mode reopens its camera).
          if (Date.now() - (touched.get(rigId) ?? 0) < 6000) note(rigId);
        }),
      );
    }
  }

  async function openDevice(rigId: string, deviceId: string | null): Promise<CameraSource> {
    const [kind, ...rest] = (deviceId ?? "webcam:").split(":");
    const ref = rest.join(":");
    if (kind === "phone") return openPhone(ref);
    if (kind === "dslr") {
      const port = await resolveDslrPort(rigId, ref);
      const mine = () => rig(rigId)?.source?.id === `dslr:${port}`;
      return openDslr(
        port,
        (message, code) => {
          if (!mine()) return;
          patch(rigId, { error: { message, code } });
          // Turned off, unplugged or taken by the system: look for it until it is back.
          if (code !== "failed") reconnect();
        },
        () => mine() && patch(rigId, { error: null }),
      );
    }
    const res = RESOLUTIONS.find((r) => r.id === get().resolutionId) ?? RESOLUTIONS[1]!;
    try {
      return await openWebcam(ref || null, res);
    } catch (e) {
      // The remembered webcam may be unplugged: fall back to the default one.
      if (!ref) throw e;
      return openWebcam(null, res);
    }
  }

  /** Opens (or reopens) a camera's device. */
  async function open(rigId: string) {
    const gen = (generations.get(rigId) ?? 0) + 1;
    generations.set(rigId, gen);
    attach(rigId, null);
    patch(rigId, { opening: true, error: null });
    try {
      const source = await openDevice(rigId, rig(rigId)?.deviceId ?? null);
      if (generations.get(rigId) !== gen || !rig(rigId)) return source.close();
      // Two tools that found the same camera at once (both were looking for it): one is enough.
      if (get().rigs.some((r) => r.id !== rigId && r.source?.id === source.id)) {
        source.close();
        return get().removeCamera(rigId);
      }
      attach(rigId, source);
      const shot = loadShots()[shotKey(source)];
      if (shot) patch(rigId, { shot: { ...PLAIN_SHOT, ...shot } });
      void restore(rigId);
      if (source.kind === "dslr") {
        const label = get().dslrs.find((d) => d.id === source.id)?.label;
        if (label) localStorage.setItem(MODEL_KEY, label);
        // Remember the camera by its current port too.
        patch(rigId, { deviceId: source.id });
        savePrefs(get().rigs, get().resolutionId);
      }
    } catch (e) {
      if (generations.get(rigId) !== gen) return;
      console.error("[gepetta] camera", e);
      patch(rigId, { error: { message: errorMessage(e) } });
      if (rig(rigId)?.deviceId?.startsWith("dslr:")) reconnect();
    } finally {
      if (generations.get(rigId) === gen) patch(rigId, { opening: false });
    }
  }

  /**
   * USB ports change when a camera is replugged or wakes up, so a remembered
   * "dslr:<port>" that is gone falls back to the camera of the same model (or any).
   */
  async function resolveDslrPort(rigId: string, port: string): Promise<string> {
    const dslrs = await listDslrs().catch(() => []);
    set({ dslrs });
    // A camera another tool has open is not this one.
    const taken = new Set(get().rigs.filter((r) => r.id !== rigId).map((r) => r.source?.id));
    const free = dslrs.filter((d) => !taken.has(d.id));
    if (free.some((d) => d.id === `dslr:${port}`)) return port;
    const model = localStorage.getItem(MODEL_KEY);
    const match = free.find((d) => d.label === model) ?? free[0];
    if (!match) throw new Error("No encuentro la cámara réflex. Revisá que esté prendida y enchufada.");
    return match.id.slice("dslr:".length);
  }

  /**
   * While a DSLR is gone (asleep, turned off, unplugged), look for it again
   * every few seconds and open it as soon as it is back, as it was.
   */
  function reconnect() {
    if (reconnectTimer) return;
    let searching = false;
    reconnectTimer = setInterval(async () => {
      const lost = get().rigs.filter((r) => r.deviceId?.startsWith("dslr:") && !r.opening && (!r.source || (r.error && r.error.code !== "failed")));
      if (lost.length === 0) {
        clearInterval(reconnectTimer);
        reconnectTimer = undefined;
        return;
      }
      if (searching) return;
      searching = true;
      try {
        const dslrs = await listDslrs().catch(() => []);
        if (dslrs.length === 0) return;
        // On a Mac the system takes a camera that is turned on (ptpcamerad): let it go, as «Liberar cámara» does.
        if (window.gepetta?.platform === "darwin") await window.gepetta.dslr.releaseUsb().catch(() => undefined);
        await Promise.all(lost.map((r) => open(r.id)));
      } finally {
        searching = false;
      }
    }, RECONNECT_MS);
  }

  /**
   * What a film knows a camera by: a phone by itself (it says who it is, and
   * which of its cameras), the others by their name (a webcam's id changes
   * from one computer to another, a DSLR's port each time it is plugged).
   */
  function cameraKey(source: CameraSource): string | null {
    const label = get().labelOf(source.id);
    if (source.kind === "phone") return `phone:${source.identity?.() ?? label ?? source.id}`;
    // Not named yet (the cameras found are still being listed): no telling which it is.
    return label ? `${source.kind}:${label}` : null;
  }

  /** The film keeps where a camera's live cell is (see liveCells), to put it back there next time. */
  function remember(rigId: string) {
    const r = rig(rigId);
    const { filmId, film } = useEditor.getState();
    const key = r?.source && cameraKey(r.source);
    if (r?.live && key && filmId && film?.tracks.some((t) => t.id === r.target.track)) rememberCell(filmId, key, r.target);
  }

  function setupNow(r: Rig): CameraSetup | null {
    if (!r.source) return null;
    return { camera: get().labelOf(r.source.id) ?? "Cámara", controls: snapshotControls(r.source.controls()), shot: r.shot };
  }

  /** Writes down in the film how the camera is, once it settles: the user just changed it. */
  function note(rigId: string) {
    clearTimeout(noting.get(rigId));
    noting.set(
      rigId,
      setTimeout(() => {
        noting.delete(rigId);
        const r = rig(rigId);
        const setup = r && !applying.has(rigId) && r.source?.controls().length ? setupNow(r) : null;
        const key = r?.source && cameraKey(r.source);
        if (key && setup) useEditor.getState().setCameraSetup(key, setup);
      }, 1200),
    );
  }

  function userChanged(rigId: string) {
    touched.set(rigId, Date.now());
    note(rigId);
  }

  /** Asks the camera for each setting that differs, in the order that works (see setupOrder). */
  async function applyValues(rigId: string, values: ControlValues) {
    const source = rig(rigId)?.source;
    if (!source) return;
    applying.add(rigId);
    try {
      for (const key of setupOrder(source.controls(), values)) {
        if (rig(rigId)?.source !== source) return;
        const step = setupStep(source.controls(), values, key);
        if (!step) continue;
        // A phone is asked and answers later (what reopens its camera, much later); the others are done when they return.
        const answer = source.kind === "phone" ? heard(source, key.startsWith("gepetta.") ? 8000 : 3000) : null;
        await source.setControl(step.control, step.value).catch((e) => console.warn("[gepetta] camera setup", key, e));
        if (answer) await answer.then(() => sleep(250));
      }
    } finally {
      applying.delete(rigId);
    }
  }

  /**
   * A camera just opened is put as the film remembers it; one the film does
   * not know starts all manual (nothing changes by itself from one picture to
   * the next), which the film remembers from then on.
   */
  async function restore(rigId: string) {
    const source = rig(rigId)?.source;
    if (!source) return;
    const ready = () => source.controls().length > 0 && (source.kind !== "phone" || !!source.identity?.());
    for (let i = 0; i < 50 && !ready() && rig(rigId)?.source === source; i++) await sleep(100);
    if (!cameraKey(source)) await get().refreshDevices();
    const editor = useEditor.getState();
    const key = cameraKey(source);
    if (rig(rigId)?.source !== source || !editor.filmId || !key) return;
    // Its live cell goes where it was in this film, when that track is still there.
    const at = recallCell(editor.filmId, key);
    const now = rig(rigId)!;
    if (at && editor.film?.tracks.some((t) => t.id === at.track) && !(now.live && now.target.track === at.track && now.target.cell === at.cell)) {
      patch(rigId, { target: { track: at.track, cell: Math.min(at.cell, editor.film.length) }, live: true, seq: newId() });
    }
    const saved = editor.cameras[key];
    if (saved) {
      if (saved.shot) patch(rigId, { shot: { ...PLAIN_SHOT, ...saved.shot } });
      // It takes a few seconds on a phone (one setting at a time): say so, the panel shows it half done meanwhile.
      const differs = setupOrder(source.controls(), saved.controls).some((k) => setupStep(source.controls(), saved.controls, k));
      if (differs) useBusy.getState().notify(`Poniendo «${saved.camera}» como la recuerda esta película…`);
      await applyValues(rigId, saved.controls);
      if (differs && rig(rigId)?.source === source) useBusy.getState().notify(`«${saved.camera}» quedó como la recuerda esta película.`);
      return;
    }
    const manual = manualDefaults(source.controls());
    if (Object.keys(manual).length === 0) return;
    // A moment for the camera to find its exposure and focus: manual keeps what it has then.
    await sleep(1500);
    if (rig(rigId)?.source !== source || useEditor.getState().filmId !== editor.filmId) return;
    useBusy.getState().notify("Cámara nueva en esta película: la pongo toda en manual…");
    await applyValues(rigId, manualDefaults(source.controls()));
    userChanged(rigId);
  }

  /** What a camera's settings are remembered by: a webcam's id is stable; DSLR ports and phone sessions change, their names do not. */
  function shotKey(source: CameraSource): string {
    return source.kind === "webcam" ? source.id : (get().labelOf(source.id) ?? source.id);
  }

  /** The grid cursor goes to the new active camera's target, to see it live. */
  function becomeActive(rigId: string) {
    const prev = get().activeRig;
    set({ activeRig: rigId, pointerTool: "none" });
    useFocusProbes.getState().clear();
    mirror();
    const next = rig(rigId);
    if (next && prev !== rigId) useEditor.getState().moveTo(inLoop(next.target).cell, next.target.track);
  }

  return {
    webcams: [],
    dslrs: [],
    rigs: [],
    activeRig: null,
    resolutionId: loadPrefs().resolutionId,
    picking: null,
    selectedId: null,
    source: null,
    controls: [],
    opening: false,
    error: null,
    overview: null,
    autoRotation: null,
    pointerTool: "none",
    rotations: loadRotations(),

    rotationOf(r) {
      const label = get().labelOf(r.source?.id ?? r.deviceId);
      const chosen = label ? get().rotations[label] : undefined;
      if (typeof chosen === "number") return quarterTurns(chosen);
      return quarterTurns(r.source?.autoRotation?.() ?? 0);
    },

    rotation() {
      const r = rig(get().activeRig ?? "");
      return r ? get().rotationOf(r) : 0;
    },

    rotate(delta) {
      const label = get().sourceLabel();
      if (!label) return;
      const value: "auto" | number = delta === "auto" ? "auto" : quarterTurns(get().rotation() + delta);
      const rotations = { ...get().rotations, [label]: value };
      set({ rotations });
      if (get().activeRig) patch(get().activeRig!, { overview: null });
      saveRotations(rotations);
    },

    liveOf(r) {
      const frame = r.source?.live();
      return frame ? rotateFrame(frame, get().rotationOf(r)) : null;
    },

    live() {
      const r = rig(get().activeRig ?? "");
      return r ? get().liveOf(r) : null;
    },

    targetOf(r) {
      return inLoop(r.target);
    },

    setTarget(rigId, to) {
      const r = rig(rigId);
      if (!r) return;
      const target = inLoop(to);
      const { cursor, moveTo } = useEditor.getState();
      const watching = cursor.track === r.target.track && cursor.cell === inLoop(r.target).cell;
      patch(rigId, { target });
      remember(rigId);
      if (watching) moveTo(target.cell, target.track, true);
    },

    startPicking(rigId) {
      if (!rig(rigId)) return;
      becomeActive(rigId);
      set({ picking: rigId });
    },

    pick(to) {
      const target = inLoop(to);
      const rigId = get().picking;
      if (!rigId || !rig(rigId)) return set({ picking: null });
      // Choosing a cell shows the camera live there and starts a new sequence of photos
      // (live before picking ends, so a webcam does not turn off in between).
      patch(rigId, { target, seq: newId(), live: true });
      remember(rigId);
      set({ picking: null });
      useEditor.getState().moveTo(target.cell, target.track);
    },

    cancelPicking() {
      set({ picking: null });
    },

    setLive(rigId, on) {
      patch(rigId, { live: on });
    },

    setEnabled(rigId, enabled) {
      patch(rigId, { enabled });
    },

    newSequence(rigId) {
      patch(rigId, { seq: newId() });
    },

    setShot(rigId, changes) {
      const r = rig(rigId);
      if (!r) return;
      const shot = { ...r.shot, ...changes };
      patch(rigId, { shot });
      if (r.source) saveShot(shotKey(r.source), shot);
      userChanged(rigId);
    },

    setPointerTool(tool) {
      set({ pointerTool: tool });
    },

    labelOf(deviceId) {
      if (!deviceId) return get().webcams[0]?.label ?? "Webcam";
      const phone = useRemote.getState().devices.find((d) => `phone:${d.sessionId}` === deviceId);
      return phone?.device ?? [...get().webcams, ...get().dslrs].find((o) => o.id === deviceId)?.label ?? null;
    },

    sourceLabel() {
      const r = rig(get().activeRig ?? "");
      return r ? get().labelOf(r.source?.id ?? r.deviceId) : null;
    },

    async start() {
      const cursor = useEditor.getState().cursor;
      if (get().rigs.length === 0) {
        const rigs = loadPrefs().devices.map((d) => newRig(d, cursor));
        set({ rigs, activeRig: rigs[0]?.id ?? null });
        mirror();
      }
      await Promise.all(get().rigs.map((r) => open(r.id)));
      void get().refreshDevices();
    },

    stop() {
      clearInterval(reconnectTimer);
      reconnectTimer = undefined;
      for (const r of get().rigs) {
        generations.set(r.id, (generations.get(r.id) ?? 0) + 1);
        detach(r.id);
      }
      // Targets belong to a film: the next one starts from its own cursor.
      set({ rigs: [], activeRig: null, pointerTool: "none", picking: null });
      mirror();
    },

    async select(deviceId) {
      const active = get().activeRig;
      // Already open as another camera: switch to it.
      const existing = get().rigs.find((r) => r.deviceId === deviceId);
      if (existing) return get().activate(existing.id);
      if (!active) return get().addCamera(deviceId);
      patch(active, { deviceId });
      savePrefs(get().rigs, get().resolutionId);
      await open(active);
    },

    async addCamera(deviceId) {
      const rigs = get().rigs;
      const same = rigs.find((r) => (r.source?.id ?? r.deviceId) === deviceId);
      if (same) return get().activate(same.id);
      if (deviceId.startsWith("dslr:")) {
        // A DSLR tool that lost its camera takes the one found (its port changes when replugged): no second tool for it.
        const listed = new Set(get().dslrs.map((d) => d.id));
        const adrift = rigs.find((r) => !r.source && r.deviceId?.startsWith("dslr:") && !listed.has(r.deviceId));
        if (adrift) {
          patch(adrift.id, { deviceId });
          savePrefs(get().rigs, get().resolutionId);
          get().activate(adrift.id);
          if (!adrift.opening) await open(adrift.id);
          return;
        }
      }
      const r = newRig(deviceId, useEditor.getState().cursor);
      set({ rigs: [...get().rigs, r] });
      // A new camera asks where its photos go.
      get().startPicking(r.id);
      savePrefs(get().rigs, get().resolutionId);
      await open(r.id);
    },

    removeCamera(rigId) {
      generations.set(rigId, (generations.get(rigId) ?? 0) + 1);
      detach(rigId);
      const rigs = get().rigs.filter((r) => r.id !== rigId);
      set({ rigs, picking: get().picking === rigId ? null : get().picking });
      if (get().activeRig === rigId) {
        set({ activeRig: null });
        if (rigs[0]) becomeActive(rigs[0].id);
        else mirror();
      }
      savePrefs(rigs, get().resolutionId);
    },

    lose(rigId, message) {
      if (!rig(rigId)) return;
      generations.set(rigId, (generations.get(rigId) ?? 0) + 1);
      attach(rigId, null);
      patch(rigId, { opening: false, error: { message } });
    },

    async setDevice(rigId, deviceId) {
      if (!rig(rigId)) return;
      patch(rigId, { deviceId });
      savePrefs(get().rigs, get().resolutionId);
      await open(rigId);
    },

    activate(rigId) {
      if (rig(rigId)) becomeActive(rigId);
    },

    async selectResolution(id) {
      set({ resolutionId: id });
      savePrefs(get().rigs, id);
      const active = rig(get().activeRig ?? "");
      if (active?.source?.kind === "webcam") await open(active.id);
    },

    async setControl(control, value) {
      const active = get().activeRig;
      if (!active) return;
      // Remember the whole picture before magnifying, to show where the magnifier is looking.
      if (control.kind === "magnify" && value !== "1" && control.value === "1") patch(active, { overview: snapshot() });
      try {
        await rig(active)?.source?.setControl(control, value);
        // Commands (focus nearer, magnify) are not settings.
        if (control.kind === "range" || control.kind === "choice" || control.kind === "toggle") userChanged(active);
      } catch (e) {
        patch(active, { error: { message: errorMessage(e) } });
      }
    },

    currentSetup(rigId) {
      const r = rig(rigId);
      return r ? setupNow(r) : null;
    },

    async applySetup(rigId, setup) {
      const r = rig(rigId);
      if (!r?.source) return;
      if (setup.shot) {
        const shot = { ...PLAIN_SHOT, ...setup.shot };
        patch(rigId, { shot });
        saveShot(shotKey(r.source), shot);
      }
      await applyValues(rigId, setup.controls);
      userChanged(rigId);
    },

    restoreAll() {
      for (const r of get().rigs) if (r.source && !applying.has(r.id)) void restore(r.id);
    },

    setRecording(rigId, recording) {
      patch(rigId, { recording });
    },

    async refreshDevices() {
      const [webcams, dslrs] = await Promise.all([
        listWebcams().catch(() => []),
        dslrAvailable ? listDslrs().catch(() => []) : Promise.resolve([]),
      ]);
      set({ webcams, dslrs });
    },
  };
});

/** A small JPEG data URL of the active camera's live frame. */
function snapshot(): string | null {
  const live = useCamera.getState().live();
  if (!live) return null;
  const scale = Math.min(1, 480 / live.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(live.width * scale);
  canvas.height = Math.round(live.height * scale);
  canvas.getContext("2d")!.drawImage(live.image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

/** In a loop film there is no "after the end": the cell after the last one is the first. */
function inLoop(target: GridCursor): GridCursor {
  const film = useEditor.getState().film;
  return film ? { ...target, cell: wrapCell(film, target.cell) } : target;
}

/**
 * Undoing a photo takes the camera back to its cell (the next photo goes
 * where the undone one was, not one further, leaving a hole); redoing it
 * moves the camera on again. The cursor goes along when it was on the camera's cell.
 */
useEditor.subscribe((state, prev) => {
  const [now, was] = [state.history, prev.history];
  // Undo and redo move the cursor over the same steps.
  if (!now || !was || now.entries !== was.entries || now.cursor === was.cursor || !state.film || !prev.film || state.filmId !== prev.filmId) return;
  const [film, before] = [state.film, prev.film];
  const camera = useCamera.getState();
  for (const r of camera.rigs) {
    const { track, cell } = r.target;
    // A picture that went away ending where the camera is: back to its start. One that came back starting there: on to its end.
    const gone = Object.values(before.clips).find((c) => !film.clips[c.id] && c.track === track && c.start + c.length === cell);
    const back = Object.values(film.clips).find((c) => !before.clips[c.id] && c.track === track && c.start === cell);
    const to = gone ? gone.start : back ? back.start + back.length : null;
    if (to === null) continue;
    camera.setTarget(r.id, { track, cell: to });
    if (state.cursor.track === track && state.cursor.cell === cell) useEditor.getState().moveTo(to, track);
  }
});

/**
 * A webcam is on only while something shows it: live on a cell, choosing its
 * cell, or recording. Otherwise it sleeps, so its light goes off; it wakes
 * by itself when a cell is chosen again.
 */
useCamera.subscribe((state) => {
  for (const r of state.rigs) {
    const source = r.source;
    if (!source?.sleep || !source.wake) continue;
    if (r.live || r.recording || state.picking === r.id) {
      source.wake().catch((e) => {
        console.error("[gepetta] camera", e);
        useBusy.getState().notify("No se pudo volver a prender la cámara: fijate que no la esté usando otro programa.");
      });
    } else source.sleep();
  }
});

/**
 * A phone that disconnects stays as a camera, without picture (no other
 * camera takes its place); when a phone connects again (it comes with a new
 * session) the camera that lost its phone takes it.
 */
useRemote.subscribe((state, prev) => {
  if (state.devices === prev.devices) return;
  const camera = useCamera.getState();
  const connected = (r: Rig) => state.devices.some((d) => `phone:${d.sessionId}` === r.deviceId);
  const lost = camera.rigs.filter((r) => r.deviceId?.startsWith("phone:") && !connected(r));
  const free = state.devices.filter((d) => d.mode === "live" && !camera.rigs.some((r) => r.deviceId === `phone:${d.sessionId}`));
  for (const r of lost) {
    const back = free.shift();
    if (back) void camera.setDevice(r.id, `phone:${back.sessionId}`);
    else if (r.source) {
      useBusy.getState().notify("Se desconectó el celular.");
      camera.lose(r.id, "Se desconectó el celular. Cuando vuelva a conectarse (abrí de nuevo la cámara en el celular) sigue acá.");
    }
  }
});

/** A film that opens puts the cameras as it remembers them. */
useEditor.subscribe((state, prev) => {
  if (state.filmId && state.filmId !== prev.filmId) useCamera.getState().restoreAll();
});

navigator.mediaDevices?.addEventListener("devicechange", () => void useCamera.getState().refreshDevices());

// App state lives here (open cameras, the film being edited): a hot update would
// start an empty copy beside the old one, so a change here reloads the app instead.
import.meta.hot?.accept(() => location.reload());
