import { describe, expect, it } from "vitest";
import { curveCommit, curvePoints, removePointOps, setPointOps, shiftCurveOps } from "./curves";
import { type Clip, type FilmState, IDENTITY_TRANSFORM, PHOTO_TRACK, emptyFilm } from "./model";
import { type Op, applyOp } from "./ops";
import { removeCellOps } from "./columns";

const media = { original: "w", proxy: "w", thumb: "w", width: 10, height: 10 };
const clip = (id: string, track: string, start: number, length: number, extra: Partial<Clip> = {}): Clip => ({ id, track, start, length, media, name: id, visible: true, opacity: 1, transform: IDENTITY_TRANSFORM, ...extra });

/** Five pictures a–e of sequence "q", one cell each from cell 0; a 6-cell sound from cell 0. */
function film(): FilmState {
  let f = emptyFilm({ name: "t", fps: 12, width: 160, height: 90 });
  f = applyOp(f, { type: "track.add", track: { id: "s", name: "Sonido", kind: "sound", visible: true, opacity: 1, transform: IDENTITY_TRANSFORM, exported: true } });
  return applyOp(f, {
    type: "clip.place",
    clips: [..."abcde"].map((id, i) => clip(id, PHOTO_TRACK, i, 1, { seq: "q" })).concat(clip("snd", "s", 0, 6, { sound: { ref: { original: "o", peaks: "p", duration: 5 }, from: 0 } })),
  });
}

const run = (f: FilmState, ops: Op[]) => ops.reduce(applyOp, f);
const values = (f: FilmState, id: string, v: Parameters<typeof curvePoints>[2]) => curvePoints(f, f.clips[id]!, v).map((p) => `${+p.value.toFixed(2)}${p.key ? "*" : ""}`).join(" ");

describe("a sequence's curve", () => {
  it("holds a control point, and what is between two goes from one to the other", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "a", cell: 0 }, 0));
    expect(values(f, "a", "opacity")).toBe("0* 1 1 1 1");
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "e", cell: 4 }, 1));
    expect(values(f, "a", "opacity")).toBe("0* 0.25 0.5 0.75 1*");
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "c", cell: 2 }, 1));
    expect(values(f, "a", "opacity")).toBe("0* 0.5 1* 1 1*");
    f = run(f, removePointOps(f, f.clips.a!, "opacity", { clip: "c", cell: 2 }));
    expect(values(f, "a", "opacity")).toBe("0* 0.25 0.5 0.75 1*");
  });
  it("moves whole, its shape as it is", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.a!, "brightness", { clip: "a", cell: 0 }, -0.5));
    f = run(f, setPointOps(f, f.clips.a!, "brightness", { clip: "c", cell: 2 }, 0.5));
    f = run(f, shiftCurveOps(f, f.clips.a!, "brightness", 0.25));
    expect(values(f, "a", "brightness")).toBe("-0.25* 0.25 0.75* 0.25 0.25");
    expect(f.clips.b!.look?.effects).toEqual([{ kind: "brightness", amount: 0.25 }]);
  });
  it("works for where the pictures are, and stays within what a value can be", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.a!, "x", { clip: "a", cell: 0 }, -100));
    f = run(f, setPointOps(f, f.clips.a!, "x", { clip: "e", cell: 4 }, 100));
    expect(values(f, "a", "x")).toBe("-100* -50 0 50 100*");
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "a", cell: 0 }, 7));
    expect(f.clips.a!.opacity).toBe(1);
    expect(f.clips.a!.keys).toEqual(["x", "opacity"]);
  });
  it("is, for a sound, the volume of each of its cells", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.snd!, "gains", { clip: "snd", cell: 0 }, 0));
    f = run(f, setPointOps(f, f.clips.snd!, "gains", { clip: "snd", cell: 4 }, 1));
    expect(values(f, "snd", "gains")).toBe("0* 0.25 0.5 0.75 1* 1");
    expect(f.clips.snd!.sound!.gains).toEqual([0, 0.25, 0.5, 0.75, 1, 1]);
    expect(f.clips.snd!.sound!.keys).toEqual({ gains: [0, 4] });
    // In parts (a cell taken from its middle), the curve goes along all of them.
    let g = film();
    for (const op of removeCellOps(g, g.clips.snd!.track, g.clips.snd!.start + 2)) g = applyOp(g, op);
    const parts = Object.values(g.clips).filter((c) => c.sound).sort((a, b) => a.start - b.start);
    expect(parts.length).toBe(2);
    g = run(g, setPointOps(g, parts[0]!, "gains", { clip: parts[0]!.id, cell: parts[0]!.start }, 0));
    g = run(g, setPointOps(g, g.clips[parts[0]!.id]!, "gains", { clip: parts[1]!.id, cell: parts[1]!.start + 1 }, 1.5));
    expect(curvePoints(g, g.clips[parts[1]!.id]!, "gains").map((p) => p.value)).toEqual([0, 0.5, 1, 1.5, 1]);
    // Its pitch, its lows and highs, its echo and its room go the same way, each within its range.
    f = run(f, setPointOps(f, f.clips.snd!, "pitches", { clip: "snd", cell: 0 }, -12));
    f = run(f, setPointOps(f, f.clips.snd!, "pitches", { clip: "snd", cell: 4 }, 40));
    expect(f.clips.snd!.sound!.pitches).toEqual([-12, -6, 0, 6, 12, 0]);
    expect(f.clips.snd!.sound!.keys).toEqual({ gains: [0, 4], pitches: [0, 4] });
    f = run(f, shiftCurveOps(f, f.clips.snd!, "echoes", 0.5));
    expect(f.clips.snd!.sound!.echoes).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
  });
});

describe("a change kept while a curve is worked on", () => {
  it("makes a control point of the one picture changed", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "a", cell: 0 }, 1));
    f = run(f, curveCommit(f, [{ type: "clip.update", id: "c", patch: { opacity: 0 } }], "a", "opacity"));
    expect(values(f, "a", "opacity")).toBe("1* 0.5 0* 1 1");
  });
  it("moves the whole curve when every picture is given the same value", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "a", cell: 0 }, 0.5));
    f = run(f, setPointOps(f, f.clips.a!, "opacity", { clip: "c", cell: 2 }, 0.9));
    const all: Op[] = [..."abcde"].map((id) => ({ type: "clip.update", id, patch: { opacity: 0.4 } }));
    f = run(f, curveCommit(f, all, "a", "opacity"));
    expect(values(f, "a", "opacity")).toBe("0.4* 0.6 0.8* 0.9 0.9");
  });
  it("leaves alone a change of something else", () => {
    const f = film();
    const ops: Op[] = [{ type: "clip.update", id: "c", patch: { name: "x" } }];
    expect(curveCommit(f, ops, "a", "opacity")).toEqual(ops);
  });
  it("makes control points of a sound's cells painted", () => {
    let f = film();
    f = run(f, setPointOps(f, f.clips.snd!, "gains", { clip: "snd", cell: 0 }, 1));
    f = run(f, curveCommit(f, [{ type: "clip.update", id: "snd", patch: { sound: { ...f.clips.snd!.sound!, gains: [1, 1, 1, 1, 0, 1] } } }], "snd", "gains"));
    expect(values(f, "snd", "gains")).toBe("1* 0.75 0.5 0.25 0* 1");
  });
});
