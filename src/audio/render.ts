import { lengthOf, songOf, type Beat } from "../engine/beat";
import type { RowId } from "../engine/types";
import type { Bank } from "./bank";
import { DESKS, Mixer } from "./mixer";
import { plan, swung, type Mine } from "./plan";
import { RATE } from "../sound/synth";

export interface RenderOptions {
  /** How many times round. */
  loops?: number;
  /** Silence before the first beat, in seconds. */
  lead?: number;
  /** Time for the last sounds to ring out, in seconds. */
  tail?: number;
  /** Strikes the first beat once more after the last round, so the music ends instead of stopping. */
  ending?: boolean;
  /** Only these rows, for listening to one part on its own. */
  rows?: ReadonlySet<RowId>;
  /** Anything else that belongs in the file, such as the recording itself. */
  extra?: (ctx: OfflineAudioContext, mixer: Mixer) => void;
}

/** Plays the beat into a file, through the same desk as the speakers and faster than real time. */
export async function render(beat: Beat, bank: Bank, mine: Mine, o: RenderOptions = {}): Promise<AudioBuffer> {
  const { loops = 1, lead = 0, tail = 2, ending = false, rows } = o;
  const song = songOf(beat);
  const stepSeconds = 60 / song.bpm / 4;
  const total = lengthOf(song);
  const plays = plan(beat, mine).filter((p) => !rows || rows.has(p.row));
  await bank.prepare(plays);
  const seconds = lead + loops * total * stepSeconds;
  const ctx = new OfflineAudioContext(2, Math.ceil((seconds + tail) * RATE), RATE);
  const mixer = new Mixer(ctx, beat.style, await bank.room(...DESKS[beat.style].room));
  mixer.setTempo(stepSeconds, total);
  mixer.out.connect(ctx.destination);
  for (let round = 0; round < loops + (ending ? 1 : 0); round++) {
    for (const p of plays) {
      if (round === loops && p.step > 0.5) continue;
      const time = lead + swung(round * total + p.step, song.swing) * stepSeconds;
      const buffer = bank.get(p.asset);
      if (!buffer) continue;
      mixer.strike(buffer, p, time);
      if (p.row === "kick") mixer.duck(time);
    }
  }
  if (mixer.dusty && !beat.justMine && !rows) mixer.dust(await bank.dust(), lead, seconds);
  o.extra?.(ctx, mixer);
  return ctx.startRendering();
}
