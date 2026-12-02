import type { CameraControl, ControlValue } from "./controls";

/**
 * A camera's configuration: the values of its settings, by control key, as a
 * film remembers them for each camera, and as they are saved, loaded and
 * exported. What the camera chooses by itself (an automatic exposure time) is
 * not in it: its mode is.
 */
export type ControlValues = Record<string, ControlValue>;

/** Kinds of control that hold a setting (not commands, nor the focus and magnifier of a DSLR). */
const HELD = new Set(["range", "choice", "toggle"]);

export function snapshotControls(controls: CameraControl[]): ControlValues {
  const values: ControlValues = {};
  for (const c of controls) {
    if (!HELD.has(c.kind) || !("value" in c)) continue;
    // Not a value out of its range either: a camera that does not know says anything (a phone's focus just made manual).
    if (c.kind === "range" && (c.auto || c.value < c.min || c.value > c.max)) continue;
    values[c.key] = c.value as ControlValue;
  }
  return values;
}

/** Every mode that can be manual, manual: how a camera starts in a film that knows nothing of it. */
export function manualDefaults(controls: CameraControl[]): ControlValues {
  const values: ControlValues = {};
  for (const c of controls) {
    if (c.kind === "choice" && c.value !== "manual" && c.options.some((o) => o.value === "manual")) values[c.key] = "manual";
  }
  return values;
}

/** The order settings are applied in: what reopens the camera, then modes, then the values those modes allow. */
function rank(c: CameraControl): number {
  if (c.key.startsWith("gepetta.")) return 0;
  return c.kind === "choice" ? 1 : c.kind === "range" ? 2 : 3;
}

export function setupOrder(controls: CameraControl[], wanted: ControlValues): string[] {
  return controls
    .filter((c) => c.key in wanted)
    .sort((a, b) => rank(a) - rank(b))
    .map((c) => c.key);
}

/**
 * What to ask a camera for `key` to be as `wanted` says, given how it is now:
 * null when it already is, when it has no such setting or value (another
 * model's configuration), or when its mode was left automatic.
 */
export function setupStep(controls: CameraControl[], wanted: ControlValues, key: string): { control: CameraControl; value: ControlValue } | null {
  const control = controls.find((c) => c.key === key);
  const value = wanted[key];
  if (!control || value === undefined || !HELD.has(control.kind)) return null;
  if (control.kind === "choice") {
    if (typeof value !== "string" || value === control.value || !control.options.some((o) => o.value === value)) return null;
    return { control, value };
  }
  if (control.kind === "toggle") return typeof value === "boolean" && value !== control.value ? { control, value } : null;
  if (control.kind !== "range" || typeof value !== "number") return null;
  const mode = control.manualMode ? wanted[control.manualMode] : undefined;
  if (mode !== undefined && mode !== "manual") return null;
  // Out of this camera's range (another model's configuration, or a value it never really had): left as it is.
  if (value < control.min - control.step / 2 || value > control.max + control.step / 2) return null;
  const fitted = Math.min(control.max, Math.max(control.min, value));
  return control.auto || Math.abs(fitted - control.value) > control.step / 2 ? { control, value: fitted } : null;
}

/** A configuration as a file, to carry to another computer. */
export interface CameraSetupFile {
  gepetta: "camara";
  version: 1;
  name: string;
  /** The camera it was made with. */
  camera: string;
  controls: ControlValues;
  /** How its pictures go into the film (placement, opacity, look), when kept. */
  shot?: unknown;
}

export function parseSetupFile(text: string): CameraSetupFile | null {
  try {
    const f = JSON.parse(text);
    if (f?.gepetta !== "camara" || typeof f.controls !== "object" || !f.controls) return null;
    const controls: ControlValues = {};
    for (const [key, value] of Object.entries(f.controls)) {
      if (["number", "string", "boolean"].includes(typeof value)) controls[key] = value as ControlValue;
    }
    return { gepetta: "camara", version: 1, name: String(f.name ?? "Configuración").slice(0, 80), camera: String(f.camera ?? "").slice(0, 80), controls, ...(f.shot && typeof f.shot === "object" ? { shot: f.shot } : {}) };
  } catch {
    return null;
  }
}
