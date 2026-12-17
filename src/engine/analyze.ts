import { PitchDetector } from "pitchy";
import { fft, freqToMidi, hann, median, percentile, rms } from "./dsp";
import { detectKey, snapToKey } from "./theory";
import type { Analysis, DrumHit, DrumKind, Note } from "./types";
import { STEPS_PER_BAR } from "./types";

const FRAME = 1024;
const HOP = 256;
const PITCH_FRAME = 2048;
const PITCH_HOP = 512;

interface Onset {
  time: number;
  strength: number;
  /** Spectral centroid right after the hit, Hz. */
  centroid: number;
  loudness: number;
}

interface RawNote {
  start: number;
  end: number;
  midi: number;
  loudness: number;
}

export interface AnalyzeOptions {
  /** Used when the recording has too few events to read a tempo from. */
  fallbackBpm?: number;
}

/** Turns a mono recording into a tempo, drum hits and a melody on a 16th-note grid. */
export function analyze(input: Float32Array, sampleRate: number, opts: AnalyzeOptions = {}): Analysis {
  const empty: Analysis = { bpm: opts.fallbackBpm ?? 90, bars: 2, drums: [], melody: [], key: null };
  if (peakOf(input) < 0.01) return empty;
  const x = normalize(input);
  const gate = noiseGate(x);
  if (gate >= 0.5) return empty; // Only steady noise: nothing stands out from the room.

  const { flux, frameRms, centroids } = spectralFrames(x, sampleRate);
  const frameRate = sampleRate / HOP;
  const onsets = pickOnsets(flux, frameRms, centroids, sampleRate, gate);
  // A kick drum (or a beatboxed "b") has a short, low, falling pitch. That is a drum hit,
  // not a sung note, so drop low short "notes" that begin with a sharp attack.
  const notes = trackNotes(x, sampleRate, gate).filter(
    (n) =>
      !(
        n.end - n.start < 0.25 &&
        n.midi < 50 &&
        onsets.some((o) => o.strength >= 0.3 && o.time > n.start - 0.07 && o.time < n.start + 0.12)
      ),
  );

  // An onset at the start of a hummed note is the note's own attack, not a drum.
  const drumOnsets = onsets.filter(
    (o) => !notes.some((n) => o.time > n.start - 0.07 && o.time < n.start + 0.12),
  );

  const eventTimes = [...drumOnsets.map((o) => o.time), ...notes.map((n) => n.start)].sort((a, b) => a - b);
  if (eventTimes.length === 0) return empty;

  let bpm = eventTimes.length >= 3 ? estimateTempo(flux, notes, frameRate) : (opts.fallbackBpm ?? 90);
  let origin = eventTimes[0];
  ({ bpm, origin } = refineGrid(eventTimes, bpm, origin));
  const sixteenth = 60 / bpm / 4;
  const toStep = (t: number) => Math.max(0, Math.round((t - origin) / sixteenth));

  // Drums.
  const kinds = classifyDrums(drumOnsets, drumOnsets.map((o) => toStep(o.time)));
  const maxLoud = Math.max(1e-9, ...drumOnsets.map((o) => o.loudness));
  let drums: DrumHit[] = drumOnsets.map((o, i) => ({
    step: toStep(o.time),
    kind: kinds[i],
    velocity: clamp(0.35 + 0.65 * (o.loudness / maxLoud), 0, 1),
  }));
  drums = dedupeDrums(drums);

  // Melody.
  const key = detectKey(notes.map((n) => ({ midi: n.midi, length: n.end - n.start })));
  let melody: Note[] = [];
  if (key) {
    const maxNoteLoud = Math.max(1e-9, ...notes.map((n) => n.loudness));
    melody = notes.map((n) => ({
      step: toStep(n.start),
      length: Math.max(1, Math.round((n.end - n.start) / sixteenth)),
      midi: snapToKey(n.midi, key),
      velocity: clamp(0.5 + 0.5 * (n.loudness / maxNoteLoud), 0, 1),
    }));
    melody = moveToSingingRange(dedupeNotes(melody));
  }

  // Loop length: 2 or 4 bars. A one-bar idea repeats to fill two.
  const lastStep = Math.max(0, ...drums.map((d) => d.step + 1), ...melody.map((n) => n.step + 1));
  const usedBars = Math.max(1, Math.ceil(lastStep / STEPS_PER_BAR));
  const bars = usedBars <= 2 ? 2 : 4;
  const total = bars * STEPS_PER_BAR;
  drums = drums.filter((d) => d.step < total);
  melody = melody.filter((n) => n.step < total).map((n) => ({ ...n, length: Math.min(n.length, total - n.step) }));
  if (usedBars === 1) {
    drums = [...drums, ...drums.map((d) => ({ ...d, step: d.step + STEPS_PER_BAR }))];
    melody = [...melody, ...melody.map((n) => ({ ...n, step: n.step + STEPS_PER_BAR }))];
  }

  return { bpm: Math.round(bpm), bars, drums, melody, key };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function peakOf(x: Float32Array): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

function normalize(input: Float32Array): Float32Array {
  let mean = 0;
  for (let i = 0; i < input.length; i++) mean += input[i];
  mean /= Math.max(1, input.length);
  let peak = 0;
  for (let i = 0; i < input.length; i++) peak = Math.max(peak, Math.abs(input[i] - mean));
  const out = new Float32Array(input.length);
  const g = peak > 0 ? 0.9 / peak : 1;
  for (let i = 0; i < input.length; i++) out[i] = (input[i] - mean) * g;
  return out;
}

/** Level below which a frame counts as room noise. */
function noiseGate(x: Float32Array): number {
  const levels: number[] = [];
  for (let i = 0; i + FRAME <= x.length; i += HOP) levels.push(rms(x, i, FRAME));
  const floor = percentile(levels, 20);
  const loud = percentile(levels, 95);
  return Math.max(floor * 2.5, loud * 0.08, 0.005);
}

function spectralFrames(x: Float32Array, sampleRate: number) {
  const win = hann(FRAME);
  const bins = FRAME / 2 + 1;
  const frames = Math.max(0, Math.floor((x.length - FRAME) / HOP) + 1);
  const flux = new Float64Array(frames);
  const frameRms = new Float64Array(frames);
  const centroids = new Float64Array(frames);
  let prev = new Float64Array(bins);
  // Bands: lows (kick), mids (snare body, voice), highs (hats, clicks).
  const bandOf = new Uint8Array(bins);
  const bandSize = [0, 0, 0];
  for (let k = 1; k < bins; k++) {
    const hz = (k * sampleRate) / FRAME;
    bandOf[k] = hz < 200 ? 0 : hz < 2500 ? 1 : 2;
    bandSize[bandOf[k]]++;
  }
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < FRAME; i++) {
      re[i] = x[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float64Array(bins);
    const bandFlux = [0, 0, 0];
    let num = 0;
    let den = 0;
    for (let k = 1; k < bins; k++) {
      const m = Math.hypot(re[k], im[k]);
      const lm = Math.log1p(100 * m);
      mag[k] = lm;
      const d = lm - prev[k];
      if (d > 0) bandFlux[bandOf[k]] += d;
      num += m * ((k * sampleRate) / FRAME);
      den += m;
    }
    // Average change per bin within each band, then take the strongest band. A kick only
    // moves a handful of low bins; summing over all bins would let any noisy snare drown it.
    flux[f] = Math.max(bandFlux[0] / bandSize[0], bandFlux[1] / bandSize[1], bandFlux[2] / bandSize[2]);
    centroids[f] = den > 0 ? num / den : 0;
    frameRms[f] = rms(x, off, FRAME);
    prev = mag;
  }
  // Normalize flux to 0..1.
  let max = 0;
  for (const v of flux) max = Math.max(max, v);
  if (max > 0) for (let i = 0; i < flux.length; i++) flux[i] /= max;
  return { flux, frameRms, centroids };
}

function pickOnsets(
  flux: Float64Array,
  frameRms: Float64Array,
  centroids: Float64Array,
  sampleRate: number,
  gate: number,
): Onset[] {
  const frameRate = sampleRate / HOP;
  const minGap = Math.round(0.07 * frameRate);
  const out: Onset[] = [];
  for (let i = 1; i < flux.length - 1; i++) {
    let isMax = true;
    for (let j = Math.max(0, i - 3); j <= Math.min(flux.length - 1, i + 3); j++) {
      if (flux[j] > flux[i]) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    let mean = 0;
    let n = 0;
    for (let j = Math.max(0, i - 20); j <= Math.min(flux.length - 1, i + 5); j++) {
      mean += flux[j];
      n++;
    }
    mean /= n;
    if (flux[i] < mean + 0.08 || flux[i] < 0.22) continue;
    // Must be audible just after the attack.
    let peakRms = 0;
    for (let j = i; j < Math.min(frameRms.length, i + 8); j++) peakRms = Math.max(peakRms, frameRms[j]);
    if (peakRms < gate) continue;
    let c = 0;
    let cn = 0;
    for (let j = i; j < Math.min(centroids.length, i + 4); j++) {
      c += centroids[j];
      cn++;
    }
    const onset: Onset = {
      // A Hann window "sees" a hit most strongly when it sits mid-frame.
      time: (i * HOP + FRAME / 2) / sampleRate,
      strength: flux[i],
      centroid: c / Math.max(1, cn),
      loudness: peakRms,
    };
    const last = out[out.length - 1];
    if (last && (onset.time - last.time) * frameRate < minGap) {
      if (onset.strength > last.strength) out[out.length - 1] = onset;
      continue;
    }
    out.push(onset);
  }
  return out;
}

/** Finds sustained, pitched sounds (humming, singing) and turns them into notes. */
function trackNotes(x: Float32Array, sampleRate: number, gate: number): RawNote[] {
  const detector = PitchDetector.forFloat32Array(PITCH_FRAME);
  detector.minVolumeAbsolute = Math.min(0.5, gate * 0.8);
  const frames: { t: number; midi: number | null; loud: number }[] = [];
  for (let off = 0; off + PITCH_FRAME <= x.length; off += PITCH_HOP) {
    const slice = x.subarray(off, off + PITCH_FRAME);
    const loud = rms(slice, 0, PITCH_FRAME);
    const t = (off + PITCH_FRAME / 2) / sampleRate;
    if (loud < gate) {
      frames.push({ t, midi: null, loud });
      continue;
    }
    const [freq, clarity] = detector.findPitch(slice, sampleRate);
    const ok = clarity >= 0.9 && freq >= 65 && freq <= 1100;
    frames.push({ t, midi: ok ? freqToMidi(freq) : null, loud });
  }

  const hopSec = PITCH_HOP / sampleRate;
  const minFrames = Math.max(3, Math.ceil(0.09 / hopSec));
  const notes: RawNote[] = [];
  let group: typeof frames = [];
  let gap = 0;
  const flush = () => {
    const pitched = group.filter((f) => f.midi !== null);
    if (pitched.length >= minFrames) {
      notes.push({
        start: group[0].t - (PITCH_FRAME / 4) / sampleRate,
        end: group[group.length - 1].t + (PITCH_FRAME / 4) / sampleRate,
        midi: median(pitched.map((f) => f.midi as number)),
        loudness: Math.max(...pitched.map((f) => f.loud)),
      });
    }
    group = [];
    gap = 0;
  };
  for (const fr of frames) {
    if (fr.midi === null) {
      if (group.length && gap < 1) {
        gap++;
        continue;
      }
      if (group.length) flush();
      continue;
    }
    if (group.length) {
      const center = median(group.filter((f) => f.midi !== null).map((f) => f.midi as number));
      if (Math.abs(fr.midi - center) > 0.8) flush();
    }
    gap = 0;
    group.push(fr);
  }
  if (group.length) flush();

  // A held note can break up for a frame or two (breath, wobble). Join same-pitch pieces.
  const merged: RawNote[] = [];
  for (const n of notes) {
    const last = merged[merged.length - 1];
    if (last && n.start - last.end < 0.08 && Math.abs(n.midi - last.midi) < 0.6) {
      last.end = n.end;
      last.loudness = Math.max(last.loudness, n.loudness);
      continue;
    }
    merged.push({ ...n });
  }

  // As a hum fades out its pitch sags, which reads as a tiny extra note. Fold those
  // short scraps into the long note right next to them.
  const SCRAP = 0.14;
  const dur = (n: RawNote) => n.end - n.start;
  const out: RawNote[] = [];
  for (let i = 0; i < merged.length; i++) {
    const n = merged[i];
    if (dur(n) < SCRAP) {
      const prev = out[out.length - 1];
      const next = merged[i + 1];
      const near = (o: RawNote | undefined, gap: number) =>
        o !== undefined && dur(o) >= SCRAP && gap < 0.08 && Math.abs(o.midi - n.midi) <= 1.5;
      if (prev && near(prev, n.start - prev.end)) {
        prev.end = Math.max(prev.end, n.end);
        continue;
      }
      if (next && near(next, next.start - n.end)) {
        next.start = Math.min(next.start, n.start);
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

/** Tempo from the autocorrelation of the onset envelope, with a prior toward ~110 BPM. */
function estimateTempo(flux: Float64Array, notes: RawNote[], frameRate: number): number {
  const env = Float64Array.from(flux);
  for (const n of notes) {
    const i = Math.round(n.start * frameRate - FRAME / (2 * HOP));
    if (i >= 0 && i < env.length) env[i] = Math.max(env[i], 0.8);
  }
  // Keep only peaks so sustained sounds don't smear the envelope.
  const peaks = new Float64Array(env.length);
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] >= env[i - 1] && env[i] >= env[i + 1] && env[i] > 0.1) peaks[i] = env[i];
  }
  // Blur peaks a little so slightly early or late hits still line up.
  const blurred = new Float64Array(peaks.length);
  for (let i = 0; i < peaks.length; i++) {
    if (!peaks[i]) continue;
    for (let d = -2; d <= 2; d++) {
      const j = i + d;
      if (j >= 0 && j < blurred.length) blurred[j] = Math.max(blurred[j], peaks[i] * (1 - Math.abs(d) * 0.3));
    }
  }
  let best = 90;
  let bestScore = -Infinity;
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const lag = (60 / bpm) * frameRate;
    let score = 0;
    // Score the beat period and its halves, so 8th-note patterns count too.
    for (const mult of [1, 2]) {
      const L = lag * mult;
      const li = Math.floor(L);
      const frac = L - li;
      let s = 0;
      for (let i = 0; i + li + 1 < blurred.length; i++) {
        if (!blurred[i]) continue;
        s += blurred[i] * (blurred[i + li] * (1 - frac) + blurred[i + li + 1] * frac);
      }
      score += s / mult;
    }
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.8) ** 2);
    score *= prior;
    if (score > bestScore) {
      bestScore = score;
      best = bpm;
    }
  }
  return best;
}

/** Least-squares fit of event times to the 16th grid, to correct slight tempo drift. */
function refineGrid(times: number[], bpm: number, origin: number): { bpm: number; origin: number } {
  let b = bpm;
  let o = origin;
  for (let iter = 0; iter < 3; iter++) {
    const s16 = 60 / b / 4;
    const steps = times.map((t) => Math.round((t - o) / s16));
    const n = times.length;
    const ms = steps.reduce((a, v) => a + v, 0) / n;
    const mt = times.reduce((a, v) => a + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (steps[i] - ms) * (times[i] - mt);
      den += (steps[i] - ms) ** 2;
    }
    if (den === 0) break;
    const slope = num / den;
    const nb = 60 / (slope * 4);
    // Only accept small corrections. Big jumps mean the step guesses were off.
    if (!Number.isFinite(nb) || Math.abs(nb - b) / b > 0.08) break;
    b = nb;
    o = mt - slope * ms;
  }
  return { bpm: b, origin: Math.min(o, times[0]) };
}

/**
 * Decides kick, snare or hat for each hit. Clearly different sounds (a low thud vs a
 * bright click) are split by brightness. Hits that all sound alike, like tapping one
 * spot on a table, are assigned by where they land in the bar instead.
 */
function classifyDrums(onsets: Onset[], steps: number[]): DrumKind[] {
  if (onsets.length === 0) return [];
  const xs = onsets.map((o) => Math.log2(Math.max(50, o.centroid)));
  const sorted = [...xs].sort((a, b) => a - b);
  const gaps: { at: number; size: number }[] = [];
  for (let i = 1; i < sorted.length; i++) gaps.push({ at: (sorted[i] + sorted[i - 1]) / 2, size: sorted[i] - sorted[i - 1] });
  const bigGaps = gaps.filter((g) => g.size >= 1.0).sort((a, b) => b.size - a.size).slice(0, 2);

  if (bigGaps.length === 0) {
    const maxLoud = Math.max(...onsets.map((o) => o.loudness));
    return steps.map((s, i) => {
      const pos = ((s % 16) + 16) % 16;
      if (pos === 0 || pos === 8) return "kick";
      if (pos === 4 || pos === 12) return "snare";
      return onsets[i].loudness > 0.8 * maxLoud ? "kick" : "hat";
    });
  }

  const cuts = bigGaps.map((g) => g.at).sort((a, b) => a - b);
  const clusterOf = (x: number) => cuts.filter((c) => x > c).length;
  if (cuts.length === 2) {
    const names: DrumKind[] = ["kick", "snare", "hat"];
    return xs.map((x) => names[clusterOf(x)]);
  }
  // Two clusters: low is a kick. High is a hat if it is very bright, otherwise a snare.
  const highs = onsets.filter((_, i) => clusterOf(xs[i]) === 1).map((o) => o.centroid);
  const highKind: DrumKind = median(highs) > 5000 ? "hat" : "snare";
  return xs.map((x) => (clusterOf(x) === 0 ? "kick" : highKind));
}

function dedupeDrums(hits: DrumHit[]): DrumHit[] {
  const map = new Map<string, DrumHit>();
  for (const h of hits) {
    const k = `${h.step}:${h.kind}`;
    const prev = map.get(k);
    if (!prev || prev.velocity < h.velocity) map.set(k, h);
  }
  return [...map.values()].sort((a, b) => a.step - b.step);
}

function dedupeNotes(notes: Note[]): Note[] {
  const sorted = [...notes].sort((a, b) => a.step - b.step || b.length - a.length);
  const out: Note[] = [];
  for (const n of sorted) {
    const last = out[out.length - 1];
    if (last && last.step === n.step) continue;
    if (last && last.step + last.length > n.step) last.length = Math.max(1, n.step - last.step);
    out.push({ ...n });
  }
  return out;
}

/** Shifts the whole melody by octaves so it sits around middle C. */
function moveToSingingRange(notes: Note[]): Note[] {
  if (notes.length === 0) return notes;
  const mid = median(notes.map((n) => n.midi));
  let shift = 0;
  while (mid + shift < 60) shift += 12;
  while (mid + shift > 76) shift -= 12;
  return notes.map((n) => ({ ...n, midi: n.midi + shift }));
}
