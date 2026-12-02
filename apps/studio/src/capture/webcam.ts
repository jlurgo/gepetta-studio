import { type CameraControl, type ControlValue, applyTrackControl, readTrackControls, setupOrder, setupStep, snapshotControls } from "@gepetta/protocol";
import { type CameraSource, type CapturedStill, Listeners, type SourceOption } from "./types";

/** Webcams through getUserMedia. Controls depend on what the browser/driver exposes. */

export interface ResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const RESOLUTIONS: ResolutionPreset[] = [
  { id: "4k", label: "4K (3840×2160)", width: 3840, height: 2160 },
  { id: "1080", label: "Full HD (1920×1080)", width: 1920, height: 1080 },
  { id: "720", label: "HD (1280×720)", width: 1280, height: 720 },
  { id: "480", label: "VGA (640×480)", width: 640, height: 480 },
];

export async function listWebcams(): Promise<SourceOption[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "videoinput")
    .map((d, i) => ({ id: `webcam:${d.deviceId}`, kind: "webcam" as const, label: d.label || `Cámara ${i + 1}` }));
}

export function describeMediaError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError") return "No hay permiso para usar la cámara.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No se encontró la cámara.";
  if (name === "NotReadableError") return "La cámara está siendo usada por otra aplicación.";
  return "No se pudo abrir la cámara.";
}

function nextVideoFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => resolve());
    else requestAnimationFrame(() => resolve());
  });
}

/**
 * Grabs the current video frame at full sensor resolution. With `average` > 1 it
 * averages that many consecutive frames, which cleans up sensor noise in dim light.
 */
async function captureStill(video: HTMLVideoElement, average: number): Promise<Blob> {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error("La cámara todavía no está lista");
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: average > 1 })!;
  ctx.drawImage(video, 0, 0, w, h);
  if (average > 1) {
    const sum = new Float32Array(w * h * 4);
    for (let n = 0; n < average; n++) {
      if (n > 0) {
        await nextVideoFrame(video);
        ctx.drawImage(video, 0, 0, w, h);
      }
      const px = ctx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < px.length; i++) sum[i]! += px[i]!;
    }
    const out = ctx.createImageData(w, h);
    for (let i = 0; i < sum.length; i++) out.data[i] = sum[i]! / average;
    ctx.putImageData(out, 0, 0);
  }
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 });
}

/** Opens a webcam. `deviceId` null = the system default. */
export async function openWebcam(deviceId: string | null, res: ResolutionPreset): Promise<CameraSource> {
  const request = (id: string | null) =>
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: id ? { exact: id } : undefined,
        width: { ideal: res.width },
        height: { ideal: res.height },
      },
    });
  let stream = await request(deviceId);
  let track = stream.getVideoTracks()[0]!;
  const realId = track.getSettings().deviceId ?? deviceId;
  const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true });
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  const listeners = new Listeners();
  let controls = readTrackControls(track);
  let asleep = false;
  /** Whether it should be on: a wake that ends after a later sleep turns it off again. */
  let wanted = true;
  let closed = false;
  let waking: Promise<void> | null = null;

  return {
    id: `webcam:${realId ?? "default"}`,
    kind: "webcam",
    live: () =>
      video.readyState >= 2 && video.videoWidth ? { image: video, width: video.videoWidth, height: video.videoHeight } : null,
    controls: () => controls,
    async setControl(control: CameraControl, value: ControlValue) {
      if (asleep) {
        // Kept, and set when it turns on again.
        controls = controls.map((c) => {
          if (c.key === control.key && "value" in c) return { ...c, value, ...(c.kind === "range" && { auto: false }) } as CameraControl;
          // A mode governs its values (automatic: the camera's; manual: ours), and a value set by hand makes its mode manual.
          if (c.kind === "range" && c.manualMode === control.key) return { ...c, auto: value !== "manual" };
          if (control.kind === "range" && c.kind === "choice" && c.key === control.manualMode) return { ...c, value: "manual" };
          return c;
        });
        listeners.emit();
        return;
      }
      try {
        await applyTrackControl(track, control, value);
      } catch (e) {
        console.warn("[gepetta] control not applied", control.key, e);
      }
      controls = readTrackControls(track);
      listeners.emit();
    },
    async capture(average: number): Promise<CapturedStill> {
      return { image: await captureStill(video, average), raw: null };
    },
    onChange: (cb) => listeners.add(cb),
    sleep() {
      wanted = false;
      if (asleep || closed) return;
      asleep = true;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      listeners.emit();
    },
    wake() {
      wanted = true;
      if (!asleep || closed) return waking ?? Promise.resolve();
      waking ??= (async () => {
        try {
          const next = await request(realId ?? null);
          if (closed || !wanted) {
            next.getTracks().forEach((t) => t.stop());
            return;
          }
          stream = next;
          track = stream.getVideoTracks()[0]!;
          // The camera starts again with its own defaults: put back what was set.
          // Modes first, and no value whose mode is automatic (setting it would make the mode manual).
          const kept = snapshotControls(controls);
          for (const key of setupOrder(readTrackControls(track), kept)) {
            const step = setupStep(readTrackControls(track), kept, key);
            if (step) await applyTrackControl(track, step.control, step.value).catch(() => undefined);
          }
          controls = readTrackControls(track);
          video.srcObject = stream;
          await video.play().catch(() => undefined);
          asleep = false;
        } finally {
          waking = null;
          listeners.emit();
        }
      })();
      return waking;
    },
    close() {
      closed = true;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}

export function webcamSettings(source: CameraSource | null): { width?: number; height?: number } {
  if (source?.kind !== "webcam") return {};
  const frame = source.live();
  return frame ? { width: frame.width, height: frame.height } : {};
}
