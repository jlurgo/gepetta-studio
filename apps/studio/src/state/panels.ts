import { create } from "zustand";

/** The parts of the editor whose size is the user's to set. */
export type Panel = "side" | "library" | "history" | "timeline";

/** Sizes in px (the timeline's: how tall it may get), and which parts are folded away. Remembered on this computer. */
interface PanelSizes {
  sizes: Partial<Record<Panel, number>>;
  folded: Partial<Record<"side" | "timeline", boolean>>;
  resize(panel: Panel, size: number): void;
  fold(panel: "side" | "timeline", folded: boolean): void;
}

export const PANEL_LIMITS: Record<Panel, { min: number; max: number; start: number }> = {
  side: { min: 200, max: 640, start: 280 },
  library: { min: 200, max: 640, start: 300 },
  history: { min: 200, max: 640, start: 280 },
  timeline: { min: 90, max: 1400, start: 0 },
};

const KEY = "gepetta.panels";

function load(): Pick<PanelSizes, "sizes" | "folded"> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { sizes: saved.sizes ?? {}, folded: saved.folded ?? {} };
  } catch {
    return { sizes: {}, folded: {} };
  }
}

export const usePanels = create<PanelSizes>((set, get) => {
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ sizes: get().sizes, folded: get().folded }));
    } catch {
      // Not remembered, then.
    }
  };
  return {
    ...load(),
    resize(panel, size) {
      const { min, max } = PANEL_LIMITS[panel];
      set({ sizes: { ...get().sizes, [panel]: Math.round(Math.max(min, Math.min(max, size))) } });
      save();
    },
    fold(panel, folded) {
      set({ folded: { ...get().folded, [panel]: folded } });
      save();
    },
  };
});
