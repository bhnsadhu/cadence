import { lengthOf, songOf, type Beat } from "../engine/beat";
import type { Bank } from "../audio/bank";
import type { Mine } from "../audio/plan";
import { render } from "../audio/render";
import { encodeWav } from "../audio/wav";
import { RATE } from "../sound/synth";

/** Once round as a WAV that repeats without a seam: what rings over the end is already in the start. */
export async function makeLoop(beat: Beat, bank: Bank, mine: Mine): Promise<Blob> {
  const song = songOf(beat);
  const long = Math.round((lengthOf(song) * 60 * RATE) / song.bpm / 4);
  const twice = await render(beat, bank, mine, { loops: 2, tail: 0.1 });
  return encodeWav([0, 1].map((c) => twice.getChannelData(c).slice(long, long * 2)), RATE);
}
