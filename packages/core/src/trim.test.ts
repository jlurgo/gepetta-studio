import { describe, expect, it } from "vitest";
import { type Clip, type FilmState, IDENTITY_TRANSFORM, PHOTO_TRACK, emptyFilm, trackClips } from "./model";
import { applyOp } from "./ops";
import { sequenceRun, trimOps, trimRoom } from "./trim";

const media = { original: "w", proxy: "w", thumb: "w", width: 10, height: 10 };
const ref = { original: "snd", peaks: "pk", duration: 2 };

const clip = (id: string, track: string, start: number, length: number, extra: Partial<Clip> = {}): Clip => ({ id, track, start, length, media, name: id, visible: true, opacity: 1, transform: IDENTITY_TRANSFORM, ...extra });

/** Pictures a (×2), b, c (×3) of sequence "q" from cell 2, a loose picture z at cell 12; a 12-cell sound from cell 4, 0.5 s into a 2 s sound (12 fps). */
function film(): FilmState {
  let f = emptyFilm({ name: "t", fps: 12, width: 160, height: 90 });
  f = applyOp(f, { type: "track.add", track: { id: "s", name: "Sonido", kind: "sound", visible: true, opacity: 1, transform: IDENTITY_TRANSFORM, exported: true } });
  return applyOp(f, {
    type: "clip.place",
    clips: [
      clip("a", PHOTO_TRACK, 2, 2, { seq: "q" }),
      clip("b", PHOTO_TRACK, 4, 1, { seq: "q" }),
      clip("c", PHOTO_TRACK, 5, 3, { seq: "q" }),
      clip("z", PHOTO_TRACK, 12, 1),
      clip("snd", "s", 4, 12, { sound: { ref, from: 0.5, gains: [0.1, 0.2, 0.3] } }),
    ],
  });
}

const trim = (f: FilmState, id: string, edge: "start" | "end", by: number) => trimOps(f, f.clips[id]!, edge, by).reduce(applyOp, f);
const row = (f: FilmState, track = PHOTO_TRACK) => trackClips(f, track).map((c) => `${c.id}@${c.start}x${c.length}`).join(" ");

describe("sequenceRun", () => {
  it("is the pictures of the sequence that follow each other", () => {
    const f = film();
    expect(sequenceRun(f, f.clips.b!).map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(sequenceRun(f, f.clips.z!).map((c) => c.id)).toEqual(["z"]);
  });
});

describe("trimming a sequence of pictures", () => {
  it("hides the pictures past the end, and brings them back", () => {
    let f = trim(film(), "a", "end", -4);
    expect(row(f)).toBe("a@2x2 z@12x1");
    expect(f.stash?.q?.tail.map((c) => `${c.id}x${c.length}`)).toEqual(["bx1", "cx3"]);
    f = trim(f, "a", "end", 2);
    expect(row(f)).toBe("a@2x2 b@4x1 c@5x1 z@12x1");
    f = trim(f, "a", "end", 99);
    expect(row(f)).toBe(row(film()));
    expect(f.stash?.q).toBeUndefined();
  });
  it("cuts a held picture part way, and makes it whole again", () => {
    let f = trim(film(), "c", "end", -1);
    f = trim(f, "c", "end", -1);
    expect(row(f)).toBe("a@2x2 b@4x1 c@5x1 z@12x1");
    expect(f.stash?.q?.tail.map((c) => `${c.id}x${c.length}`)).toEqual(["cx2"]);
    expect(row(trim(f, "a", "end", 2))).toBe(row(film()));
  });
  it("does the same from the start, the end staying where it is", () => {
    let f = trim(film(), "c", "start", 3);
    expect(row(f)).toBe("c@5x3 z@12x1");
    f = trim(f, "c", "start", -1);
    expect(row(f)).toBe("b@4x1 c@5x3 z@12x1");
    f = trim(f, "c", "start", 1);
    f = trim(f, "c", "start", 1);
    expect(row(f)).toBe("c@6x2 z@12x1");
    expect(row(trim(f, "c", "start", -99))).toBe(row(film()));
  });
  it("leaves at least a cell, and has nothing more to show than what it hid", () => {
    const f = film();
    expect(trimRoom(f, f.clips.a!, "end")).toEqual({ min: -5, max: 0 });
    expect(trimRoom(f, f.clips.a!, "start")).toEqual({ min: -0, max: 5 });
    expect(row(trim(f, "a", "end", -99))).toBe("a@2x1 z@12x1");
  });
  it("does not grow over its neighbors", () => {
    let f = trim(film(), "a", "end", -5);
    f = applyOp(f, { type: "clip.place", clips: [clip("y", PHOTO_TRACK, 5, 1)] });
    expect(trimRoom(f, f.clips.a!, "end").max).toBe(2);
    expect(row(trim(f, "a", "end", 99))).toBe("a@2x2 b@4x1 y@5x1 z@12x1");
  });
});

describe("trimming a sound", () => {
  it("starts later in the sound from the start, its cells keeping their volumes", () => {
    const f = trim(film(), "snd", "start", 2);
    const c = f.clips.snd!;
    expect([c.start, c.length]).toEqual([6, 10]);
    expect(c.sound!.from).toBeCloseTo(0.5 + 2 / 12);
    expect(c.sound!.gains).toEqual([0.3]);
  });
  it("goes back no further than the start of the sound", () => {
    const f = film();
    expect(trimRoom(f, f.clips.snd!, "start")).toEqual({ min: -4, max: 11 });
    const c = trim(f, "snd", "start", -99).clips.snd!;
    expect([c.start, c.length]).toEqual([0, 16]);
    expect(c.sound!.from).toBeCloseTo(0.5 - 4 / 12);
  });
  it("ends no later than the sound does", () => {
    const f = film();
    // 1.5 s left of the sound are 18 cells: 6 more than its 12.
    expect(trimRoom(f, f.clips.snd!, "end")).toEqual({ min: -11, max: 6 });
    expect(trim(f, "snd", "end", 99).clips.snd!.length).toBe(18);
    expect(trim(f, "snd", "end", -3).clips.snd!.length).toBe(9);
  });
});
