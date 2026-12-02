import type { CameraControl, ControlValue } from "./controls";

/**
 * Controls of a getUserMedia video track (webcams, phone cameras). What exists
 * depends on browser, OS and driver: Chrome on Android/Windows exposes most,
 * Safari and macOS very few.
 */

const RANGES: Record<string, { label: string; manualMode?: string }> = {
  zoom: { label: "Zoom" },
  focusDistance: { label: "Foco", manualMode: "focusMode" },
  colorTemperature: { label: "Balance de blancos (K)", manualMode: "whiteBalanceMode" },
  exposureTime: { label: "Tiempo de exposición", manualMode: "exposureMode" },
  exposureCompensation: { label: "Compensación de exposición" },
  iso: { label: "ISO", manualMode: "exposureMode" },
  brightness: { label: "Brillo" },
  contrast: { label: "Contraste" },
  saturation: { label: "Saturación" },
  sharpness: { label: "Nitidez" },
  pan: { label: "Paneo" },
  tilt: { label: "Inclinación" },
};

const MODES: Record<string, string> = {
  focusMode: "Modo de foco",
  whiteBalanceMode: "Modo de balance de blancos",
  exposureMode: "Modo de exposición",
};

const MODE_VALUES: Record<string, string> = {
  continuous: "Automático",
  "single-shot": "Una vez",
  manual: "Manual",
  none: "Ninguno",
};

type Caps = Record<string, unknown>;

/**
 * The color temperatures Chrome on Android really sets: it says "2850 to 7000
 * in steps of 50", but turns any of them into the nearest of the camera's
 * white balance presets (incandescent, warm fluorescent, fluorescent, twilight,
 * daylight, cloudy, shade). Measured on a moto g power: 3000 to 3600 all give 2950.
 */
const ANDROID_TEMPERATURES = [2850, 2950, 4250, 4600, 5000, 6000, 7000];

const onAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent ?? "");

/**
 * A mode as the track reports it, among the ones it offers. Chrome on Android
 * reports "none" for a manual mode with a value set (e.g. a fixed exposure
 * time), which is not one of the modes it lists: that is "manual".
 */
function modeOf(value: unknown, options: string[]): string {
  if (value === "none" && !options.includes("none") && options.includes("manual")) return "manual";
  return String(value ?? options[0]);
}

/**
 * Whether a mode asked to be automatic did not become so. Chrome on Android
 * keeps using a color temperature once one was set, whatever the mode asked
 * after: only opening the camera again brings automatic back.
 */
export function modeStuck(track: MediaStreamTrack, control: CameraControl, value: ControlValue): boolean {
  if (control.kind !== "choice" || value !== "continuous") return false;
  return (track.getSettings() as Caps)[control.key] !== "continuous";
}

/**
 * Whether the values a camera takes for `key` are worth measuring: for now, a
 * phone's color temperature (see ANDROID_TEMPERATURES; which presets it has
 * depends on the phone).
 */
export function worthMeasuring(track: MediaStreamTrack, android = onAndroid()): boolean {
  const caps = (track.getCapabilities?.() ?? {}) as Caps;
  const range = caps.colorTemperature as { min?: number; max?: number } | undefined;
  return android && typeof range?.min === "number" && typeof range.max === "number" && range.min < range.max;
}

/**
 * Asks the camera for each color temperature it may have and keeps the ones it
 * says it set: the values this very camera takes. It leaves the white balance
 * manual, which Chrome on Android only undoes by opening the camera again.
 */
export async function measureTemperatures(track: MediaStreamTrack, settle = 400): Promise<number[]> {
  const caps = (track.getCapabilities?.() ?? {}) as Caps;
  const range = caps.colorTemperature as { min: number; max: number };
  const read = () => (track.getSettings() as Caps).colorTemperature;
  const taken = new Set<number>();
  for (const asked of ANDROID_TEMPERATURES.filter((t) => t >= range.min && t <= range.max)) {
    const before = read();
    await track.applyConstraints({ advanced: [{ whiteBalanceMode: "manual", colorTemperature: asked } as MediaTrackConstraintSet] });
    // What it set shows a moment later; one that maps to the value before never changes, and takes the whole wait.
    for (let waited = 0; waited < settle && read() === before; waited += 30) await new Promise((r) => setTimeout(r, 30));
    const got = read();
    if (typeof got === "number" && got >= range.min && got <= range.max) taken.add(got);
  }
  return [...taken].sort((a, b) => a - b);
}

/** `measured`: the values this camera was found to take (measureTemperatures), by control; without them a phone's usual ones are assumed. */
export function readTrackControls(track: MediaStreamTrack, android = onAndroid(), measured: Record<string, number[] | undefined> = {}): CameraControl[] {
  const caps = (track.getCapabilities?.() ?? {}) as Caps;
  const settings = track.getSettings() as Caps;
  const controls: CameraControl[] = [];
  for (const [key, label] of Object.entries(MODES)) {
    const options = caps[key];
    if (Array.isArray(options) && options.length > 1) {
      controls.push({
        kind: "choice",
        key,
        label,
        options: options.map((o: string) => ({ value: o, label: MODE_VALUES[o] ?? o })),
        value: modeOf(settings[key], options),
      });
    }
  }
  for (const [key, meta] of Object.entries(RANGES)) {
    const range = caps[key] as { min?: number; max?: number; step?: number } | undefined;
    if (!range || typeof range.min !== "number" || typeof range.max !== "number" || range.min === range.max) continue;
    const step = range.step && range.step > 0 ? range.step : (range.max - range.min) / 100;
    const value = typeof settings[key] === "number" ? (settings[key] as number) : range.min;
    const modes = meta.manualMode ? caps[meta.manualMode] : null;
    const auto = Array.isArray(modes) && ["continuous", "single-shot"].includes(modeOf(settings[meta.manualMode!], modes));
    const values = measured[key] ?? (android && key === "colorTemperature" ? ANDROID_TEMPERATURES.filter((t) => t >= range.min! && t <= range.max!) : []);
    controls.push({ kind: "range", key, label: meta.label, min: range.min, max: range.max, step, value, manualMode: meta.manualMode, auto, ...(values.length > 1 ? { values } : {}) });
  }
  if (caps.torch === true) controls.push({ kind: "toggle", key: "torch", label: "Linterna", value: settings.torch === true });
  return controls;
}

export async function applyTrackControl(track: MediaStreamTrack, control: CameraControl, value: ControlValue) {
  const constraint: Caps = { [control.key]: value };
  // A manual value only sticks if its mode is manual (e.g. focus distance needs focusMode=manual).
  if (control.kind === "range" && control.manualMode) constraint[control.manualMode] = "manual";
  // Chrome on Android takes a manual mode only with a value to hold (asked alone, the white balance stays
  // automatic): the values of that mode go along, as they are now.
  if (control.kind === "choice" && value === "manual") {
    const now = track.getSettings() as Caps;
    const caps = (track.getCapabilities?.() ?? {}) as Caps;
    for (const [key, meta] of Object.entries(RANGES)) {
      if (meta.manualMode !== control.key) continue;
      const range = caps[key] as { min?: number; max?: number } | undefined;
      if (!range || typeof range.min !== "number" || typeof range.max !== "number") continue;
      // An automatic white balance does not say its temperature (a moto g reports 0): daylight is a start.
      const said = now[key];
      const held = typeof said === "number" && said >= range.min && said <= range.max ? said : key === "colorTemperature" ? Math.min(range.max, Math.max(range.min, 5000)) : null;
      if (held !== null) constraint[key] = held;
    }
  }
  // Chrome on Android turns a manual focus distance into its inverse (0.26 ↔ 3.85) each time anything
  // else is set without it: a manual focus always goes along, as it is.
  const settings = track.getSettings() as Caps;
  if (constraint.focusMode === undefined && settings.focusMode === "manual" && typeof settings.focusDistance === "number") {
    constraint.focusMode = "manual";
    constraint.focusDistance = settings.focusDistance;
  }
  await track.applyConstraints({ advanced: [constraint as MediaTrackConstraintSet] });
}
