/**
 * Is it too loud here for the caller to be heard well?
 *
 * Not measured in decibels: the browser cleans up and re-levels the mic's sound
 * before the app sees it, so an absolute loudness means little. What matters is
 * whether the voice stands clear of the background, which is also what the
 * pause detector needs (useLiveTranscription.ts). A voice that barely clears it
 * gets cut off mid-sentence or isn't heard at all, and then holding the button,
 * which keeps the turn open until it is let go, is the way to be heard.
 *
 * The numbers here follow the pause detector's own. They have been tried on
 * made-up sound levels (scripts/check-noise.mjs), not yet on a real street.
 */
export interface StreetNoise {
  /** The caller's voice level, averaged over the last moments they spoke. 0 until they speak. */
  voice: number;
  /** How long the background has drowned the voice, or been loud with nobody speaking. */
  drownedMs: number;
  /** Once a turn counts as too loud, it stays so: advice that comes and goes is harder to read than none. */
  loud: boolean;
}

export const newStreetNoise = (): StreetNoise => ({ voice: 0, drownedMs: 0, loud: false });

// A sound counts as voice at this many times the background, as in the pause detector.
const VOICE_TIMES = 2.5;
const SOFTEST_VOICE = 0.004;
// A voice under this many times the background is only just above the line that
// counts as voice, so the quieter half of every word falls below it.
const CLEAR_TIMES = 4;
// Below this the background is a quiet room, and a faint voice is just a faint voice.
const NOTICEABLE = 0.006;
// A background this loud is a street or a crowd, whoever is or isn't speaking.
const LOUD = 0.02;
// Long enough that a door slam or a horn doesn't count, short enough to say so before the caller is done.
const SUSTAINED_MS = 500;

/**
 * Takes one mic level reading (0 to 1) with the background level at that moment,
 * and how long the reading covers. Returns whether this turn is too loud.
 */
export function hearStreet(noise: StreetNoise, level: number, background: number, blockMs: number): boolean {
  if (noise.loud) return true;
  const voiced = level > Math.max(SOFTEST_VOICE, background * VOICE_TIMES);
  if (voiced) noise.voice = noise.voice ? noise.voice * 0.98 + level * 0.02 : level;
  const clear = noise.voice >= background * CLEAR_TIMES;

  if (voiced) {
    // While they speak: is the voice only just above the background?
    if (background >= NOTICEABLE && !clear) noise.drownedMs += blockMs;
    else noise.drownedMs = Math.max(0, noise.drownedMs - blockMs);
  } else if (background >= LOUD && !clear) {
    // Between words, or before the first: loud, and no voice has shown it can rise above it.
    noise.drownedMs += blockMs;
  }
  noise.loud = noise.drownedMs >= SUSTAINED_MS;
  return noise.loud;
}
