import { describe, expect, it } from "vitest";
import { type Clip, type FilmState, IDENTITY_TRANSFORM, PHOTO_TRACK, emptyFilm, trackClips } from "./model";
import { applyOp } from "./ops";
import { cutOps, joinOps, neighbor, sequenceRun, slipOps, slipRoom, stretchOps, stretchRoom, trimOps, trimRoom } from "./trim";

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

describe("sliding what a trimmed sequence shows", () => {
  const slip = (f: FilmState, id: string, by: number) => slipOps(f, f.clips[id]!, by).reduce(applyOp, f);
  it("brings in what was hidden on one side and hides as much on the other, the edges staying", () => {
    // a a b c c c, trimmed to its two middle cells: [a b].
    let f = trim(trim(film(), "a", "end", -3), "a", "start", 1);
    expect(row(f)).toBe("a@3x1 b@4x1 z@12x1");
    expect(slipRoom(f, f.clips.a!)).toEqual({ min: -3, max: 1 });
    f = slip(f, "a", -2);
    expect(row(f)).toBe("c@3x2 z@12x1");
    expect(f.stash?.q?.head.map((c) => `${c.id}x${c.length}`)).toEqual(["ax2", "bx1"]);
    expect(f.stash?.q?.tail.map((c) => `${c.id}x${c.length}`)).toEqual(["cx1"]);
    f = slip(f, "c", 99);
    expect(row(f)).toBe("a@3x2 z@12x1");
    // Untrimmed again, it is as it was (two cells later: its start was trimmed by one, and slid one more).
    f = trim(f, "a", "end", 99);
    expect(row(f)).toBe("a@3x2 b@5x1 c@6x3 z@12x1");
  });
  it("does nothing to a sequence that is whole", () => {
    const f = film();
    expect(slipOps(f, f.clips.a!, 2)).toEqual([]);
  });
  it("makes a sound start earlier or later in itself, within the sound", () => {
    const f = film();
    // 0.5 s in (6 cells before), 12 cells of the 18 left.
    expect(slipRoom(f, f.clips.snd!)).toEqual({ min: -6, max: 6 });
    expect(slip(f, "snd", 3).clips.snd!.sound!.from).toBeCloseTo(0.25);
    expect(slip(f, "snd", -99).clips.snd!.sound!.from).toBeCloseTo(1);
    expect(slip(f, "snd", 99).clips.snd!.sound!.from).toBeCloseTo(0);
    expect(slip(f, "snd", 3).clips.snd!.start).toBe(4);
  });
});

describe("squeezing and stretching a sequence", () => {
  const stretch = (f: FilmState, id: string, edge: "start" | "end", by: number) => stretchOps(f, f.clips[id]!, edge, by).reduce(applyOp, f);
  it("shares the cells alike among its pictures", () => {
    // a a b c c c (6 cells, 3 pictures) from cell 2.
    expect(row(stretch(film(), "a", "end", 3))).toBe("a@2x3 b@5x3 c@8x3 z@12x1");
    expect(row(stretch(film(), "a", "end", -3))).toBe("a@2x1 b@3x1 c@4x1 z@12x1");
    expect(row(stretch(film(), "a", "start", -2))).toBe("a@0x2 b@2x3 c@5x3 z@12x1");
  });
  it("leaves pictures out with fewer cells than pictures, and brings them back", () => {
    let f = stretch(film(), "a", "end", -4);
    expect(row(f)).toBe("b@2x1 c@3x1 z@12x1");
    expect(f.stash?.q?.skipped?.map((s) => `${s.clip.id} after ${s.after}`)).toEqual(["a after null"]);
    f = stretch(f, "b", "end", 1);
    expect(row(f)).toBe("a@2x1 b@3x1 c@4x1 z@12x1");
    expect(f.stash?.q).toBeUndefined();
  });
  it("stays within its neighbors, and keeps a cell", () => {
    const f = film();
    expect(stretchRoom(f, f.clips.a!, "end")).toEqual({ min: -5, max: 4 });
    expect(stretchRoom(f, f.clips.a!, "start")).toEqual({ min: -2, max: 5 });
    expect(row(stretch(f, "a", "end", 99))).toBe("a@2x3 b@5x3 c@8x4 z@12x1");
  });
  it("makes a sound play faster or slower, all of it in the cells it is left with", () => {
    const f = film();
    const half = stretch(f, "snd", "end", -6).clips.snd!;
    expect([half.start, half.length, half.sound!.rate]).toEqual([4, 6, 2]);
    const slow = stretch(f, "snd", "start", -4).clips.snd!;
    expect([slow.start, slow.length]).toEqual([0, 16]);
    expect(slow.sound!.rate).toBeCloseTo(0.75);
    // Back to its length: as it was.
    expect(stretch(stretch(f, "snd", "end", -6), "snd", "end", 6).clips.snd!.sound!.rate).toBeUndefined();
    // No faster than 4 times: 12 cells never fewer than 3.
    expect(stretchRoom(f, f.clips.snd!, "end").min).toBe(-9);
  });
  it("trims a faster sound by its own cells", () => {
    // Twice as fast: its 6 cells are 1 s of sound; 0.5 s before and 0.5 s after are 3 cells each.
    const f = stretch(film(), "snd", "end", -6);
    expect(trimRoom(f, f.clips.snd!, "end").max).toBe(3);
    expect(trimRoom(f, f.clips.snd!, "start").min).toBe(-3);
    expect(trim(f, "snd", "start", 1).clips.snd!.sound!.from).toBeCloseTo(0.5 + 2 / 12);
  });
});

describe("cutting a sequence in two and joining two in one", () => {
  const seqs = (f: FilmState, track = PHOTO_TRACK) => trackClips(f, track).map((c) => `${c.id}:${c.seq ?? "-"}`).join(" ");
  it("cuts between two pictures: from there on it is another sequence", () => {
    const f0 = film();
    const f = cutOps(f0, f0.clips.a!, 4, "q2", "x").reduce(applyOp, f0);
    expect(seqs(f)).toBe("a:q b:q2 c:q2 z:-");
    expect(sequenceRun(f, f.clips.c!).map((c) => c.id)).toEqual(["b", "c"]);
  });
  it("splits a held picture across the cut, and takes what was hidden past the end", () => {
    let f = trim(film(), "a", "end", -1);
    f = cutOps(f, f.clips.a!, 6, "q2", "x").reduce(applyOp, f);
    expect(row(f)).toBe("a@2x2 b@4x1 c@5x1 x@6x1 z@12x1");
    expect(seqs(f)).toBe("a:q b:q c:q x:q2 z:-");
    expect(f.stash?.q).toBeUndefined();
    expect(f.stash?.q2?.tail.map((c) => `${c.id}x${c.length}`)).toEqual(["cx1"]);
  });
  it("does not cut at an end", () => {
    const f = film();
    expect(cutOps(f, f.clips.a!, 2, "q2", "x")).toEqual([]);
    expect(cutOps(f, f.clips.a!, 8, "q2", "x")).toEqual([]);
  });
  it("joins two sequences that touch in the first one's", () => {
    const f0 = film();
    let f = cutOps(f0, f0.clips.a!, 4, "q2", "x").reduce(applyOp, f0);
    expect(neighbor(f, f.clips.a!, "end")?.id).toBe("b");
    expect(neighbor(f, f.clips.b!, "start")?.id).toBe("a");
    expect(neighbor(f, f.clips.c!, "end")).toBeNull();
    f = joinOps(f, f.clips.a!, "new").reduce(applyOp, f);
    expect(seqs(f)).toBe(seqs(f0));
  });
  it("cuts a sound in two sounds, and joined again it is one", () => {
    const f0 = film();
    let f = cutOps(f0, f0.clips.snd!, 7, "q2", "x").reduce(applyOp, f0);
    expect(row(f, "s")).toBe("snd@4x3 x@7x9");
    expect(f.clips.x!.sound!.from).toBeCloseTo(0.5 + 3 / 12);
    expect(f.clips.x!.sound!.gains).toEqual([]);
    expect(seqs(f, "s")).toBe("snd:- x:-");
    f = joinOps(f, f.clips.snd!, "new").reduce(applyOp, f);
    expect(row(f, "s")).toBe("snd@4x12");
    expect(f.clips.snd!.sound!.gains).toEqual([0.1, 0.2, 0.3]);
  });
  it("joins two different sounds as one sequence of two, trimmed at its ends", () => {
    let f = applyOp(film(), { type: "clip.place", clips: [clip("other", "s", 16, 4, { sound: { ref: { ...ref, original: "snd2" }, from: 0 } })] });
    f = joinOps(f, f.clips.snd!, "both").reduce(applyOp, f);
    expect(seqs(f, "s")).toBe("snd:both other:both");
    expect(trim(f, "snd", "end", -2).clips.other!.length).toBe(2);
    expect(trim(f, "other", "start", 1).clips.snd!.start).toBe(5);
    expect(slipRoom(f, f.clips.snd!)).toEqual({ min: 0, max: 0 });
  });
});
