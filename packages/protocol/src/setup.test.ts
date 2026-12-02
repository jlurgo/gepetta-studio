import { describe, expect, it } from "vitest";
import type { CameraControl } from "./controls";
import { manualDefaults, parseSetupFile, setupOrder, setupStep, snapshotControls } from "./setup";

const mode = (key: string, value: string): CameraControl => ({ kind: "choice", key, label: "", options: [{ value: "continuous", label: "" }, { value: "manual", label: "" }], value });
const phone = (over: Partial<Record<string, unknown>> = {}): CameraControl[] => [
  { kind: "range", key: "exposureTime", label: "", min: 0.2, max: 2500, step: 0.1, value: 0.2, manualMode: "exposureMode", auto: true, ...(over.exposureTime as object) },
  { kind: "range", key: "zoom", label: "", min: 1, max: 8, step: 0.1, value: 2 },
  mode("exposureMode", (over.exposureMode as string) ?? "continuous"),
  { kind: "choice", key: "gepetta.liveSize", label: "", options: [{ value: "1920", label: "" }, { value: "4000", label: "" }], value: "4000" },
  { kind: "toggle", key: "torch", label: "", value: false },
  { kind: "action", key: "focus", label: "", actions: [] } as unknown as CameraControl,
];

describe("camera setups", () => {
  it("keeps settings, not what the camera chooses by itself", () => {
    expect(snapshotControls(phone())).toEqual({ zoom: 2, exposureMode: "continuous", "gepetta.liveSize": "4000", torch: false });
  });

  it("starts a camera all manual", () => {
    expect(manualDefaults(phone())).toEqual({ exposureMode: "manual" });
    expect(manualDefaults(phone({ exposureMode: "manual" }))).toEqual({});
  });

  it("applies what reopens the camera first, then modes, then values", () => {
    const wanted = { exposureTime: 100, torch: true, exposureMode: "manual", "gepetta.liveSize": "1920" };
    expect(setupOrder(phone(), wanted)).toEqual(["gepetta.liveSize", "exposureMode", "exposureTime", "torch"]);
  });

  it("asks only for what differs and the camera has", () => {
    const now = phone();
    expect(setupStep(now, { zoom: 2 }, "zoom")).toBeNull();
    expect(setupStep(now, { zoom: 20 }, "zoom")).toBeNull();
    expect(setupStep(now, { zoom: 8.02 }, "zoom")?.value).toBe(8);
    expect(setupStep(now, { exposureMode: "manual" }, "exposureMode")?.value).toBe("manual");
    expect(setupStep(now, { exposureMode: "single-shot" }, "exposureMode")).toBeNull();
    expect(setupStep(now, { iso: 400 }, "iso")).toBeNull();
    // A value whose mode stays automatic is left to the camera; an automatic one is set even when the number matches.
    expect(setupStep(now, { exposureMode: "continuous", exposureTime: 100 }, "exposureTime")).toBeNull();
    expect(setupStep(now, { exposureMode: "manual", exposureTime: 0.2 }, "exposureTime")?.value).toBe(0.2);
  });

  it("reads a file, and refuses what is not one", () => {
    const file = JSON.stringify({ gepetta: "camara", version: 1, name: "Mesa", camera: "moto g", controls: { zoom: 2, bad: { a: 1 } } });
    expect(parseSetupFile(file)).toEqual({ gepetta: "camara", version: 1, name: "Mesa", camera: "moto g", controls: { zoom: 2 } });
    expect(parseSetupFile("{}")).toBeNull();
    expect(parseSetupFile("hola")).toBeNull();
  });
});
