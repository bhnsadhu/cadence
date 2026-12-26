import { LowPass, noise, RATE, silence, type Sound } from "./synth";

/**
 * The sound of a room, for a reverb: noise that dies away, the highs sooner than the lows, with a
 * handful of early reflections in front. Left and right differ, which is what makes it wide.
 */
export function room(seconds: number, bright: number, seed = 1): Sound {
  const out = silence(seconds);
  [out.left, out.right].forEach((ch, side) => {
    const r = noise(seed * 7 + side);
    const dark = new LowPass(bright * 0.35, 0.6);
    const light = new LowPass(bright, 0.6);
    let energy = 0;
    for (let i = 0; i < ch.length; i++) {
      const t = i / RATE;
      const grow = Math.min(1, t / 0.012);
      const v = r();
      ch[i] = grow * (dark.next(v) * 1.5 * Math.exp((-6.2 * t) / seconds) + light.next(v) * 0.7 * Math.exp((-11 * t) / seconds));
    }
    for (let k = 0; k < 7; k++) {
      const at = Math.round((0.007 + 0.045 * ((r() + 1) / 2)) * RATE);
      if (at < ch.length) ch[at] += (r() > 0 ? 1 : -1) * 0.35 * (1 - at / RATE / 0.08);
    }
    // Same loudness whatever the length. The very low end only adds mud.
    let slow = 0;
    for (let i = 0; i < ch.length; i++) {
      slow += (ch[i] - slow) * 0.02;
      ch[i] -= slow;
      energy += ch[i] ** 2;
    }
    const g = 1 / Math.sqrt(energy);
    for (let i = 0; i < ch.length; i++) ch[i] *= g;
  });
  return out;
}

/** Dust on a record: a soft hiss with small ticks at random. Loops without a seam. */
export function dust(seconds: number): Sound {
  const out = silence(seconds);
  [out.left, out.right].forEach((ch, side) => {
    const r = noise(91 + side);
    const soft = new LowPass(3200, 0.6);
    const n = ch.length;
    const lead = 2000; // let the filter settle before the loop starts
    const hiss = new Float32Array(n + lead);
    for (let i = 0; i < hiss.length; i++) hiss[i] = soft.next(r()) * 0.09;
    for (let i = 0; i < n; i++) ch[i] = hiss[i + lead];
    for (let i = 0; i < 2000; i++) {
      const k = i / 2000;
      ch[n - 2000 + i] = ch[n - 2000 + i] * (1 - k) + hiss[i] * k;
    }
  });
  // Ticks land in both ears, a little to one side.
  const r = noise(5);
  for (let k = 0; k < seconds * 9; k++) {
    const at = Math.floor(((r() + 1) / 2) * (out.left.length - 400));
    const size = 0.05 + 0.5 * ((r() + 1) / 2) ** 6;
    const side = r() * 0.4;
    const pitch = 0.25 + 0.3 * ((r() + 1) / 2);
    for (let i = 0; i < 90; i++) {
      const v = size * Math.exp(-i / (9 + 14 * size)) * Math.cos(i * pitch);
      out.left[at + i] += v * (1 - side);
      out.right[at + i] += v * (1 + side);
    }
  }
  return out;
}
