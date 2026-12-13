import { otherLanguage } from './spoken-language.js';

/**
 * How long one listener's sentence waits for the other's. They hear the same
 * audio and either may finish first. Over 71 sentences the detector was behind
 * by 20 ms in the middle case, under 300 ms for 70 of them, and 533 ms at worst.
 * A Hindi caller waits only for as long as the detector is behind, and only on
 * turns heard both ways; too short a wait gives a Kannada caller the Hindi
 * listener's translation.
 */
export const PARTNER_WAIT_MS = 600;

type Send = (message: object) => void;

/**
 * Picks between two listeners that hear the same caller, used while the
 * conversation has no language yet (see spoken-language.ts).
 *
 *   - the Hindi listener is the one the app always had. A Hindi or English
 *     caller gets its text, word for word what they got before other languages
 *     were added.
 *   - the detector works out the language. Its text is used only when it names
 *     one of the other nine languages, which the Hindi listener would have
 *     translated into Hindi.
 *
 * The detector only knows the language when a sentence ends (until then it
 * guesses "English" for nearly everything), so each finished sentence from one
 * listener waits a moment for the same sentence from the other.
 */
export class TwoListeners {
  private hindi: string | null = null;
  private detected: { text: string; language: string | null } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private detecting = true;

  constructor(
    private readonly toBrowser: Send,
    private readonly waitMs = PARTNER_WAIT_MS,
  ) {}

  /** A finished sentence from the Hindi listener. */
  hindiHeard(text: string) {
    if (!this.detecting) return this.send(text, 'hi-IN');
    if (this.detected) {
      const detected = this.detected;
      this.clear();
      return this.choose(text, detected);
    }
    this.settle(); // an earlier sentence the detector never answered
    this.hindi = text;
    this.timer = setTimeout(() => this.settle(), this.waitMs);
  }

  /** The same from the detector, with the language it named. */
  detectorHeard(text: string, language: string | null | undefined) {
    const detected = { text, language: language ?? null };
    if (this.hindi !== null) {
      const hindi = this.hindi;
      this.clear();
      return this.choose(hindi, detected);
    }
    this.settle();
    this.detected = detected;
    this.timer = setTimeout(() => this.settle(), this.waitMs);
  }

  /** The detector failed or closed: from here on this is the one listener the app always had. */
  detectorGone() {
    this.detecting = false;
    this.settle();
  }

  close() {
    this.clear();
  }

  private choose(hindi: string, detected: { text: string; language: string | null }) {
    if (otherLanguage(detected.language)) this.send(detected.text, detected.language);
    else this.send(hindi, 'hi-IN');
  }

  /** Whatever is waiting has waited long enough: it goes without its partner. */
  private settle() {
    const { hindi, detected } = this;
    this.clear();
    if (hindi !== null) this.send(hindi, 'hi-IN');
    // The detector alone counts only for a language the Hindi listener can't hear.
    else if (detected && otherLanguage(detected.language)) this.send(detected.text, detected.language);
  }

  private clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.hindi = null;
    this.detected = null;
  }

  private send(text: string, language: string | null) {
    this.toBrowser({ type: 'final', text, language });
  }
}
