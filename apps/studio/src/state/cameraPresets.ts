import { newId } from "@gepetta/core";
import { type CameraSetupFile, parseSetupFile } from "@gepetta/protocol";
import { create } from "zustand";
import { type CameraSetup, saveBlob } from "../storage";

/**
 * Camera configurations saved by name, kept in this app (for any film): the
 * settings of a camera as they were, to put them back on it, or on another
 * camera, which takes what it has of them. They travel as files too.
 */
export interface CameraPreset extends CameraSetup {
  id: string;
  name: string;
}

const KEY = "gepetta.camera.presets";

function load(): CameraPreset[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.controls) : [];
  } catch {
    return [];
  }
}

function keep(presets: CameraPreset[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(presets));
  } catch {
    // They stay for this session.
  }
}

interface PresetsState {
  presets: CameraPreset[];
  /** Saves a configuration by name; one with that name is replaced. */
  save(name: string, setup: CameraSetup): CameraPreset;
  remove(id: string): void;
}

export const useCameraPresets = create<PresetsState>((set, get) => ({
  presets: load(),
  save(name, setup) {
    const clean = name.trim().slice(0, 80) || "Configuración";
    const same = get().presets.find((p) => p.name.toLowerCase() === clean.toLowerCase());
    const preset: CameraPreset = { ...setup, id: same?.id ?? newId(), name: clean };
    const presets = [...get().presets.filter((p) => p.id !== preset.id), preset].sort((a, b) => a.name.localeCompare(b.name, "es"));
    set({ presets });
    keep(presets);
    return preset;
  },
  remove(id) {
    const presets = get().presets.filter((p) => p.id !== id);
    set({ presets });
    keep(presets);
  },
}));

const fileName = (name: string) => `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "camara"}.gepetta-camara.json`;

/** Writes a configuration to a file the user chooses (to carry it to another computer). */
export function exportSetup(name: string, setup: CameraSetup): Promise<string | null> {
  const file: CameraSetupFile = { gepetta: "camara", version: 1, name, camera: setup.camera, controls: setup.controls, ...(setup.shot && { shot: setup.shot }) };
  return saveBlob(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }), fileName(name));
}

/** Reads a configuration file and saves it by its name; null when the file is not one. */
export async function importSetup(file: File): Promise<CameraPreset | null> {
  const read = parseSetupFile(await file.text());
  if (!read) return null;
  return useCameraPresets.getState().save(read.name, { camera: read.camera, controls: read.controls, ...(read.shot ? { shot: read.shot as CameraSetup["shot"] } : {}) });
}
