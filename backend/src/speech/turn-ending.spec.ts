import { TurnEnding } from './turn-ending.js';

function setup() {
  const browser: object[] = [];
  return { turn: new TurnEnding((m) => browser.push(m)), browser };
}

describe('TurnEnding', () => {
  it("passes the detector's start and end of speech to the browser", () => {
    const t = setup();
    t.turn.start();
    expect(t.turn.fromSarvam('vad.speech_start')).toBe(true);
    expect(t.turn.fromSarvam('vad.speech_end')).toBe(true);
    expect(t.turn.fromSarvam('transcript.final')).toBe(false);
    expect(t.browser).toEqual([{ type: 'speech_start' }, { type: 'speech_end' }]);
  });

  it('answers at once when nobody spoke', () => {
    const t = setup();
    t.turn.start();
    t.turn.stop();
    expect(t.browser).toEqual([{ type: 'final', text: '' }]);
  });

  it('leaves the text to Sarvam once someone spoke, and starts afresh each turn', () => {
    const t = setup();
    t.turn.start();
    t.turn.fromSarvam('vad.speech_start');
    t.turn.stop();
    expect(t.browser).toEqual([{ type: 'speech_start' }]);
    t.turn.start();
    t.turn.stop();
    expect(t.browser.at(-1)).toEqual({ type: 'final', text: '' });
  });
});
