import { describe, expect, it } from "vitest";
import { applyTrackControl, measureTemperatures, modeStuck, readTrackControls, worthMeasuring } from "./track";

const fakeTrack = (caps: Record<string, unknown>, settings: Record<string, unknown>) => ({ getCapabilities: () => caps, getSettings: () => settings }) as unknown as MediaStreamTrack;

const CAPS = {
  whiteBalanceMode: ["continuous", "manual"],
  exposureMode: ["continuous", "manual"],
  colorTemperature: { min: 2850, max: 7000, step: 50 },
  exposureTime: { min: 0.2, max: 2500, step: 0.1 },
  zoom: { min: 1, max: 8, step: 0.1 },
};

describe("readTrackControls", () => {
  it('reads Chrome on Android\'s "none" (a manual mode with a value set) as manual', () => {
    const controls = readTrackControls(fakeTrack(CAPS, { whiteBalanceMode: "continuous", exposureMode: "none", exposureTime: 635, colorTemperature: 4250, zoom: 1 }));
    const mode = controls.find((c) => c.key === "exposureMode");
    expect(mode).toMatchObject({ kind: "choice", value: "manual" });
  });

  it("marks as automatic the values whose mode is automatic", () => {
    const controls = readTrackControls(fakeTrack(CAPS, { whiteBalanceMode: "continuous", exposureMode: "none", exposureTime: 635, colorTemperature: 4250, zoom: 1 }));
    const auto = Object.fromEntries(controls.filter((c) => c.kind === "range").map((c) => [c.key, c.kind === "range" && c.auto]));
    expect(auto).toEqual({ colorTemperature: true, exposureTime: false, zoom: false });
  });
});

describe("the values a device takes", () => {
  const settings = { whiteBalanceMode: "manual", colorTemperature: 5000 };
  it("lists the white balance presets of a phone, within its range", () => {
    const wb = readTrackControls(fakeTrack({ ...CAPS, colorTemperature: { min: 2850, max: 6000, step: 50 } }, settings), true).find((c) => c.key === "colorTemperature");
    expect(wb).toMatchObject({ values: [2850, 2950, 4250, 4600, 5000, 6000] });
  });
  it("measures the ones this phone has", async () => {
    // A phone without twilight nor shade: it gives the nearest it has.
    const has = [2850, 2950, 4250, 5000, 6000];
    const state: Record<string, unknown> = { whiteBalanceMode: "continuous", colorTemperature: 0 };
    const track = {
      getCapabilities: () => CAPS,
      getSettings: () => state,
      applyConstraints: async (c: { advanced: { colorTemperature: number }[] }) => {
        const asked = c.advanced[0]!.colorTemperature;
        state.colorTemperature = has.reduce((best, x) => (Math.abs(x - asked) < Math.abs(best - asked) ? x : best));
      },
    } as unknown as MediaStreamTrack;
    expect(worthMeasuring(track, true)).toBe(true);
    expect(worthMeasuring(track, false)).toBe(false);
    const measured = await measureTemperatures(track, 30);
    expect(measured).toEqual(has);
    expect(readTrackControls(track, true, { colorTemperature: measured }).find((c) => c.key === "colorTemperature")).toMatchObject({ values: has });
  });
  it("leaves a webcam's white balance on its steps", () => {
    const wb = readTrackControls(fakeTrack(CAPS, settings), false).find((c) => c.key === "colorTemperature");
    expect(wb).not.toHaveProperty("values");
  });
});

describe("modeStuck", () => {
  const control = { kind: "choice" as const, key: "whiteBalanceMode", label: "", options: [], value: "manual" };
  it("tells when a mode asked to be automatic stayed manual", () => {
    expect(modeStuck(fakeTrack(CAPS, { whiteBalanceMode: "manual" }), control, "continuous")).toBe(true);
    expect(modeStuck(fakeTrack(CAPS, { whiteBalanceMode: "continuous" }), control, "continuous")).toBe(false);
    expect(modeStuck(fakeTrack(CAPS, { whiteBalanceMode: "manual" }), control, "manual")).toBe(false);
  });
});

describe("applyTrackControl", () => {
  const asked = async (settings: Record<string, unknown>, control: Parameters<typeof applyTrackControl>[1], value: number | string) => {
    let sent: unknown = null;
    const track = { getSettings: () => settings, applyConstraints: async (c: { advanced: unknown[] }) => void (sent = c.advanced[0]) } as unknown as MediaStreamTrack;
    await applyTrackControl(track, control, value);
    return sent;
  };
  const zoom = { kind: "range" as const, key: "zoom", label: "", min: 1, max: 8, step: 0.1, value: 1 };
  const focusMode = { kind: "choice" as const, key: "focusMode", label: "", options: [], value: "manual" };

  it("sends a manual focus along with any other change (Chrome on Android loses it otherwise)", async () => {
    expect(await asked({ focusMode: "manual", focusDistance: 0.26 }, zoom, 2)).toEqual({ zoom: 2, focusMode: "manual", focusDistance: 0.26 });
  });
  it("sends a value to hold along with a manual mode (Chrome on Android stays automatic otherwise)", async () => {
    const wbMode = { kind: "choice" as const, key: "whiteBalanceMode", label: "", options: [], value: "continuous" };
    const sentWith = async (settings: Record<string, unknown>, value: string) => {
      let sent: unknown = null;
      const track = { getCapabilities: () => CAPS, getSettings: () => settings, applyConstraints: async (c: { advanced: unknown[] }) => void (sent = c.advanced[0]) } as unknown as MediaStreamTrack;
      await applyTrackControl(track, wbMode, value);
      return sent;
    };
    expect(await sentWith({ whiteBalanceMode: "continuous", colorTemperature: 4250 }, "manual")).toEqual({ whiteBalanceMode: "manual", colorTemperature: 4250 });
    expect(await sentWith({ whiteBalanceMode: "continuous" }, "manual")).toEqual({ whiteBalanceMode: "manual", colorTemperature: 5000 });
    expect(await sentWith({ whiteBalanceMode: "continuous", colorTemperature: 0 }, "manual")).toEqual({ whiteBalanceMode: "manual", colorTemperature: 5000 });
    expect(await sentWith({ whiteBalanceMode: "manual", colorTemperature: 4250 }, "continuous")).toEqual({ whiteBalanceMode: "continuous" });
    // Exposure and focus go manual alone: what they report while automatic is not what they are using.
    const sentMode = async (key: string) => {
      let sent: unknown = null;
      const track = { getCapabilities: () => ({ ...CAPS, focusDistance: { min: 0.1, max: 4, step: 0.01 }, iso: { min: 100, max: 1600, step: 1 } }), getSettings: () => ({ focusMode: "continuous", focusDistance: 0.1, exposureMode: "continuous", exposureTime: 0, iso: 100 }), applyConstraints: async (c: { advanced: unknown[] }) => void (sent = c.advanced[0]) } as unknown as MediaStreamTrack;
      await applyTrackControl(track, { kind: "choice", key, label: "", options: [], value: "continuous" }, "manual");
      return sent;
    };
    expect(await sentMode("focusMode")).toEqual({ focusMode: "manual" });
    expect(await sentMode("exposureMode")).toEqual({ exposureMode: "manual" });
  });
  it("does not send along a focus distance the camera would refuse (it made every other change fail)", async () => {
    let sent: unknown = null;
    const track = { getCapabilities: () => ({ focusDistance: { min: 0.1, max: 4.08, step: 0.01 } }), getSettings: () => ({ focusMode: "manual", focusDistance: 10 }), applyConstraints: async (c: { advanced: unknown[] }) => void (sent = c.advanced[0]) } as unknown as MediaStreamTrack;
    await applyTrackControl(track, zoom, 2);
    expect(sent).toEqual({ zoom: 2 });
  });
  it("on Android lets the white balance go with the temperature before locking it (locked, the picture ignores it)", async () => {
    const sent: unknown[] = [];
    const track = { getCapabilities: () => CAPS, getSettings: () => ({ whiteBalanceMode: "manual", colorTemperature: 5000 }), applyConstraints: async (c: { advanced: unknown[] }) => void sent.push(c.advanced[0]) } as unknown as MediaStreamTrack;
    const wb = { kind: "range" as const, key: "colorTemperature", label: "", min: 2850, max: 7000, step: 50, value: 5000, manualMode: "whiteBalanceMode" };
    await applyTrackControl(track, wb, 2850, true, 1);
    expect(sent).toEqual([{ whiteBalanceMode: "continuous", colorTemperature: 2850 }, { whiteBalanceMode: "manual", colorTemperature: 2850 }]);
    sent.length = 0;
    await applyTrackControl(track, wb, 2850, false, 1);
    expect(sent).toEqual([{ colorTemperature: 2850, whiteBalanceMode: "manual" }]);
  });
  it("leaves an automatic focus alone, and a change of the focus mode itself", async () => {
    expect(await asked({ focusMode: "continuous", focusDistance: 0.26 }, zoom, 2)).toEqual({ zoom: 2 });
    expect(await asked({ focusMode: "manual", focusDistance: 0.26 }, focusMode, "continuous")).toEqual({ focusMode: "continuous" });
  });
});
