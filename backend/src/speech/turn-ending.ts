/**
 * Tracks Sarvam's speech detector (endpointing=vad) for one browser connection.
 * Loudness can't tell music or an announcement that starts as the caller stops
 * from the caller still talking; the detector can, and reports the end of speech
 * about a second after the caller stops. Those events go on to the browser,
 * which ends tapped turns on them (held turns end only when let go).
 *
 * Sarvam can't be told to finish mid-sentence in this mode, and a settings change
 * waits for the next sentence, so when the browser wants the text while someone is
 * still speaking it uploads the turn's recording instead (useLiveTranscription.ts).
 */
export const TAP_SILENCE_MS = 1000;

type Send = (message: object) => void;

export class TurnEnding {
  private spoke = false;

  constructor(private readonly toBrowser: Send) {}

  /** A new turn. */
  start() {
    this.spoke = false;
  }

  /** The browser wants this turn's text now. */
  stop() {
    // Nobody spoke, so no text will come: say so at once instead of making the browser wait.
    if (!this.spoke) this.toBrowser({ type: 'final', text: '' });
  }

  /** An event from Sarvam. Returns true if it was handled here. */
  fromSarvam(event: string): boolean {
    if (event === 'vad.speech_start') {
      this.spoke = true;
      this.toBrowser({ type: 'speech_start' });
      return true;
    }
    if (event === 'vad.speech_end') {
      this.toBrowser({ type: 'speech_end' });
      return true;
    }
    return false;
  }
}
