/**
 * What a sound clip's cells can do to its sound besides volume and speaker
 * (see SoundSlice): a pitch shifter whose amount can change as it plays, and
 * the echo and the room every sound of a track is sent to.
 */

/** A pitch shifter: `set` schedules how many semitones higher (or lower) it sounds from a time on. */
export interface Shifter {
  input: AudioNode;
  output: AudioNode;
  /** Semitones at `t`, reached by `until` when given (a quick slide, so it does not click). */
  set(semitones: number, t: number, until?: number): void;
  /** Lets go of it at `t` (its own sources end then). */
  end(t: number): void;
}

/**
 * Pitch shifting without changing the timing: two delay lines whose delay
 * sweeps (growing for a lower sound, shrinking for a higher one), crossfaded
 * so the jumps back do not show (after Chris Wilson's "Jungle"). At 0
 * semitones the sound goes through untouched.
 */
export function pitchShifter(ctx: BaseAudioContext): Shifter {
  const BUFFER = 0.1;
  const FADE = 0.05;
  const rate = ctx.sampleRate;
  const active = Math.round(BUFFER * rate);
  const length = active + Math.round((BUFFER - 2 * FADE) * rate);
  // One sweep: from 0 to 1 over BUFFER seconds; and how loud that line is along it.
  const sweep = ctx.createBuffer(1, length, rate);
  const fade = ctx.createBuffer(1, length, rate);
  const s = sweep.getChannelData(0);
  const f = fade.getChannelData(0);
  const fadeLength = FADE * rate;
  for (let i = 0; i < active; i++) {
    s[i] = i / active;
    f[i] = i < fadeLength ? Math.sqrt(i / fadeLength) : i >= active - fadeLength ? Math.sqrt(1 - (i - (active - fadeLength)) / fadeLength) : 1;
  }
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  dry.gain.value = 1;
  wet.gain.value = 0;
  input.connect(dry).connect(output);
  wet.connect(output);
  const sources: AudioBufferSourceNode[] = [];
  const depths: AudioParam[] = [];
  const bases: AudioParam[] = [];
  const t0 = ctx.currentTime;
  for (const offset of [0, BUFFER - FADE]) {
    const mod = ctx.createBufferSource();
    mod.buffer = sweep;
    mod.loop = true;
    const depth = ctx.createGain();
    depth.gain.value = 0;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0;
    mod.connect(depth).connect(delay.delayTime);
    const fader = ctx.createBufferSource();
    fader.buffer = fade;
    fader.loop = true;
    const mix = ctx.createGain();
    mix.gain.value = 0;
    fader.connect(mix.gain);
    input.connect(delay).connect(mix).connect(wet);
    mod.start(t0 + offset);
    fader.start(t0 + offset);
    sources.push(mod, fader);
    depths.push(depth.gain);
    bases.push(delay.delayTime);
  }
  // What was scheduled last, to slide from it.
  let last = { depth: 0, on: false };
  return {
    input,
    output,
    set(semitones, t, until) {
      // The delay grows by `depth` over a sweep: the sound plays (1 - depth / BUFFER) times as fast.
      const depth = (1 - Math.pow(2, semitones / 12)) * BUFFER;
      const on = Math.abs(semitones) > 0.01;
      const go = (p: AudioParam, from: number, to: number) => {
        p.setValueAtTime(until === undefined ? to : from, t);
        if (until !== undefined) p.linearRampToValueAtTime(to, until);
      };
      for (const p of depths) go(p, last.depth, depth);
      // Shrinking, it starts each sweep that much behind.
      for (const p of bases) go(p, Math.max(0, -last.depth), Math.max(0, -depth));
      go(dry.gain, last.on ? 0 : 1, on ? 0 : 1);
      // A bit under: the two lines add up where they cross.
      go(wet.gain, last.on ? 0.85 : 0, on ? 0.85 : 0);
      last = { depth, on };
    },
    end(t) {
      for (const src of sources) src.stop(t);
    },
  };
}

/** The echo and the room a track's sounds are sent to: what goes into each comes out of `out`, wet only. */
export interface Sends {
  echo: AudioNode;
  room: AudioNode;
}

const sends = new WeakMap<AudioNode, Sends>();

/** The echo and the room that play into `out` (one of each, made when first asked for). */
export function sendsFor(ctx: BaseAudioContext, out: AudioNode): Sends {
  let got = sends.get(out);
  if (got) return got;
  // The sound again and again, a bit later and softer and duller each time.
  const echo = ctx.createGain();
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.3;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.42;
  const dull = ctx.createBiquadFilter();
  dull.type = "lowpass";
  dull.frequency.value = 4200;
  const repeats = ctx.createGain();
  repeats.gain.value = 0.6;
  echo.connect(delay).connect(dull).connect(feedback).connect(delay);
  dull.connect(repeats).connect(out);
  // A big room: the sound lingers a couple of seconds.
  const seconds = 2.2;
  const impulse = ctx.createBuffer(2, Math.round(seconds * ctx.sampleRate), ctx.sampleRate);
  // Seeded noise, so an export sounds as it did while working.
  let seed = 11;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let c = 0; c < 2; c++) {
    const d = impulse.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = noise() * Math.pow(1 - i / d.length, 3);
  }
  const room = ctx.createGain();
  const hall = ctx.createConvolver();
  hall.buffer = impulse;
  const level = ctx.createGain();
  level.gain.value = 0.6;
  room.connect(hall).connect(level).connect(out);
  got = { echo, room };
  sends.set(out, got);
  return got;
}
