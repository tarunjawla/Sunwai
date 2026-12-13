import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PARTNER_WAIT_MS, TwoListeners } from './two-listeners.js';

const HINDI = 'यह मेरा opinion है।';
const HINDI_AS_ENGLISH = 'Yeh mera opinion hai.';
const KANNADA = 'ನಮ್ಮ ಬೀದಿಯ street light 4 ದಿನಗಳಿಂದ off ಆಗಿದೆ.';
const KANNADA_AS_HINDI = 'हमारी बीदी का street light 4 दिनों से off है।';

function listeners() {
  const sent: object[] = [];
  return { two: new TwoListeners((message) => sent.push(message)), sent };
}
const final = (text: string, language: string) => ({ type: 'final', text, language });

describe('TwoListeners', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives a Hindi caller the Hindi listener\'s words, whichever listener finishes first', () => {
    for (const hindiFirst of [true, false]) {
      const { two, sent } = listeners();
      if (hindiFirst) two.hindiHeard(HINDI);
      two.detectorHeard(HINDI, 'hi-IN');
      if (!hindiFirst) two.hindiHeard(HINDI);
      expect(sent).toEqual([final(HINDI, 'hi-IN')]);
    }
  });

  it('does not make a Hindi caller wait once both have finished', () => {
    const { two, sent } = listeners();
    two.detectorHeard(HINDI, 'hi-IN');
    two.hindiHeard(HINDI);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(PARTNER_WAIT_MS * 2);
    expect(sent).toHaveLength(1);
  });

  it('keeps the Hindi listener\'s words when detection calls Hindi "English" or "Urdu"', () => {
    for (const [text, language] of [[HINDI_AS_ENGLISH, 'en-IN'], ['یہ میرا opinion ہے', 'ur-IN']]) {
      const { two, sent } = listeners();
      two.detectorHeard(text, language);
      two.hindiHeard(HINDI);
      expect(sent).toEqual([final(HINDI, 'hi-IN')]);
    }
  });

  it('gives a Kannada caller the detector\'s words, not the Hindi translation', () => {
    for (const hindiFirst of [true, false]) {
      const { two, sent } = listeners();
      if (hindiFirst) two.hindiHeard(KANNADA_AS_HINDI);
      two.detectorHeard(KANNADA, 'kn-IN');
      if (!hindiFirst) two.hindiHeard(KANNADA_AS_HINDI);
      expect(sent).toEqual([final(KANNADA, 'kn-IN')]);
    }
  });

  it('knows Odia by the live service\'s code for it', () => {
    const { two, sent } = listeners();
    two.hindiHeard('हमारी गली');
    two.detectorHeard('ଆମ ଗଳି', 'or-IN');
    expect(sent).toEqual([final('ଆମ ଗଳି', 'or-IN')]);
  });

  it('sends the Hindi words after a short wait if the detector says nothing', () => {
    const { two, sent } = listeners();
    two.hindiHeard(HINDI);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(PARTNER_WAIT_MS);
    expect(sent).toEqual([final(HINDI, 'hi-IN')]);
  });

  it('sends the detector\'s words alone only for a language the Hindi listener cannot hear', () => {
    const kannada = listeners();
    kannada.two.detectorHeard(KANNADA, 'kn-IN');
    vi.advanceTimersByTime(PARTNER_WAIT_MS);
    expect(kannada.sent).toEqual([final(KANNADA, 'kn-IN')]);

    const hindi = listeners();
    hindi.two.detectorHeard(HINDI_AS_ENGLISH, 'en-IN');
    vi.advanceTimersByTime(PARTNER_WAIT_MS);
    expect(hindi.sent).toEqual([]);
  });

  it('pairs each sentence with its own partner over several sentences', () => {
    const { two, sent } = listeners();
    two.hindiHeard('पहला');
    two.detectorHeard('pehla', 'en-IN');
    two.detectorHeard('दूसरा', 'hi-IN');
    two.hindiHeard('दूसरा');
    expect(sent).toEqual([final('पहला', 'hi-IN'), final('दूसरा', 'hi-IN')]);
  });

  it('does not hold up a second sentence behind one the detector never answered', () => {
    const { two, sent } = listeners();
    two.hindiHeard('पहला');
    two.hindiHeard('दूसरा');
    expect(sent).toEqual([final('पहला', 'hi-IN')]);
    vi.advanceTimersByTime(PARTNER_WAIT_MS);
    expect(sent).toEqual([final('पहला', 'hi-IN'), final('दूसरा', 'hi-IN')]);
  });

  it('is the one Hindi listener, with no wait, once the detector is gone', () => {
    const { two, sent } = listeners();
    two.hindiHeard('पहला');
    two.detectorGone();
    expect(sent).toEqual([final('पहला', 'hi-IN')]);
    two.hindiHeard('दूसरा');
    expect(sent).toEqual([final('पहला', 'hi-IN'), final('दूसरा', 'hi-IN')]);
  });
});
