import { isPlainYes } from './quick-yes.js';

describe('plain yes', () => {
  it.each(['हाँ सही है', 'हाँ, सही है।', 'जी हाँ', 'बिल्कुल सही है', 'Yes, correct', "Yes, that's correct.", 'haan sahi hai', 'ok'])('files on "%s"', (said) =>
    expect(isPlainYes(said)).toBe(true),
  );

  it.each(['हाँ, पर नंबर बदलना है', 'नहीं', 'yes but the place is wrong', 'हाँ 9876543210', 'सड़क पर गड्ढा है', 'not correct'])(
    'leaves "%s" to the AI',
    (said) => expect(isPlainYes(said)).toBe(false),
  );
});
