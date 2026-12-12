/** What the mic picked up in one turn, measured from its level (0 to 1). */
export interface TurnSound {
  /** Loudest moment. */
  peak: number;
  /** Total time clearly above the background noise. */
  voiceMs: number;
}

// Far below a quiet room through any working mic, so this means a dead or muted one.
const NO_SOUND = 0.001;
// Even a short "haan" lasts about 200 ms.
export const MIN_VOICE_MS = 100;

/**
 * Decides if a transcript can be trusted.
 *
 * The speech service turns silence into "हाँ।", which at the read-back would
 * file a complaint nobody agreed to. So short text needs a voice behind it.
 * Longer text is kept even when no voice stood out, because someone speaking
 * softly in a loud hall may not rise above the noise.
 */
export function judgeTurn(sound: TurnSound, text: string): "ok" | "no-sound" | "no-speech" {
  if (sound.peak < NO_SOUND) return "no-sound";
  const words = text.split(/[\s।.,!?]+/).filter(Boolean).length;
  if (words === 0 || (words <= 2 && sound.voiceMs < MIN_VOICE_MS)) return "no-speech";
  return "ok";
}
