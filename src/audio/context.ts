import { RATE } from "../sound/synth";

/** The one connection to the speakers. Browsers only allow it to start from a tap or a key. */
let context: AudioContext | null = null;

export function audio(): AudioContext {
  // At the rate every sound is made at, so nothing is converted on the way to the mix.
  context ??= new AudioContext({ latencyHint: "interactive", sampleRate: RATE });
  return context;
}

/** Call from a tap or key press, before anything slow. */
export async function wake(): Promise<AudioContext> {
  const ctx = audio();
  session("playback");
  if (ctx.state !== "running") await ctx.resume();
  return ctx;
}

/**
 * On iPhones, tells the system this is music, so the silent switch doesn't mute it, or that the
 * microphone is needed. Other browsers have no such setting.
 */
export function session(type: "playback" | "play-and-record") {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  try {
    if (nav.audioSession) nav.audioSession.type = type;
  } catch {
    // Not allowed right now. Sound still works, only the silent switch wins.
  }
}
