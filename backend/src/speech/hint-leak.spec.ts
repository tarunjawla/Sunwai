import { leakedHints, withoutLeak } from './hint-leak.js';

const hints = ['streetlight', 'pothole', 'drainage', 'garbage', 'complaint', 'sector', 'colony', 'nagar nigam'];

describe('hint word leak', () => {
  it('catches the hint list written in place of speech', () => {
    expect(leakedHints('अगर आपको पता हो तो वहाँ का streetlight,pothole,drainage,garbage,complaint बताइए।', hints)).toBe(true);
    expect(withoutLeak('streetlight, pothole, nagar nigam', hints)).toBe('');
  });

  it('keeps real speech that uses a hint word or two', () => {
    const said = 'हमारी colony में streetlight बंद है और garbage भी पड़ा है';
    expect(leakedHints(said, hints)).toBe(false);
    expect(withoutLeak(said, hints)).toBe(said);
  });

  it('does nothing without a hint list', () => {
    expect(leakedHints('streetlight pothole drainage', [])).toBe(false);
  });
});
