import { describe, expect, it } from 'vitest';
import { knownLanguage, liveLanguage, otherLanguage } from './spoken-language.js';

describe('which language to listen for', () => {
  it('keeps a language Sunwai speaks', () => {
    expect(liveLanguage('kn-IN')).toBe('kn-IN');
    expect(liveLanguage('hi-IN')).toBe('hi-IN');
  });

  it('detects it when the browser names none, or one Sunwai does not speak', () => {
    for (const asked of [null, undefined, '', 'auto', 'fr-FR', 'kn']) {
      expect(liveLanguage(asked)).toBe('auto');
      expect(knownLanguage(asked)).toBeNull();
    }
  });

  it("uses the live service's own code for Odia", () => {
    expect(liveLanguage('od-IN')).toBe('or-IN');
  });

  it('counts only the nine languages that listening for Hindi cannot hear as "other"', () => {
    expect(otherLanguage('kn-IN')).toBe('kn-IN');
    expect(otherLanguage('or-IN')).toBe('od-IN');
    expect(otherLanguage('od-IN')).toBe('od-IN');
    for (const detected of ['hi-IN', 'en-IN', 'ur-IN', 'ne-IN', '', null, undefined]) {
      expect(otherLanguage(detected)).toBeNull();
    }
  });
});
