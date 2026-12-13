/**
 * Live text arrives as a quick draft in which Sarvam writes spoken digits as
 * words ("टू सेवन नाइन", "दो सात नौ"); only the final text uses numerals. This
 * turns runs of digit words in the draft into numbers, so a phone number looks
 * like one while it is being said. Only runs of three or more are changed, so
 * "एक गड्ढा" or "दो बाइक" in a sentence stay as words.
 */
const DIGITS: Record<string, string> = {};
const add = (digit: number, ...words: string[]) => words.forEach((w) => (DIGITS[w] = String(digit)));
add(0, 'शून्य', 'ज़ीरो', 'जीरो', 'zero', 'oh');
add(1, 'एक', 'वन', 'वान', 'one', 'ek');
add(2, 'दो', 'टू', 'two', 'do');
add(3, 'तीन', 'थ्री', 'three', 'teen');
add(4, 'चार', 'फोर', 'फ़ोर', 'four', 'char', 'chaar');
add(5, 'पाँच', 'पांच', 'फाइव', 'फ़ाइव', 'five', 'paanch', 'panch');
add(6, 'छह', 'छः', 'छे', 'छै', 'सिक्स', 'six', 'chhah', 'chhe');
add(7, 'सात', 'सेवन', 'seven', 'saat');
add(8, 'आठ', 'एट', 'ऐट', 'eight', 'aath');
add(9, 'नौ', 'नाइन', 'nine', 'nau');
const REPEAT: Record<string, number> = { double: 2, 'डबल': 2, triple: 3, 'ट्रिपल': 3 };

export function digitsInDraft(text: string): string {
  const tokens = text.split(/(\s+|[,.।])/);
  const out: string[] = [];
  let run: string[] = []; // digits so far
  let held: string[] = []; // the original words for the run, in case it is too short
  let tail: string[] = []; // spaces and commas since the last digit
  let repeat = 1;
  const flush = () => {
    if (run.length >= 3) out.push(group(run.join('')), ...tail);
    else out.push(...held, ...tail);
    run = [];
    held = [];
    tail = [];
    repeat = 1;
  };
  for (const token of tokens) {
    const word = token.trim().toLowerCase();
    if (!word || /^[,.।]$/.test(word)) {
      // Spaces and commas between digits belong to the run.
      if (run.length || repeat > 1) tail.push(token);
      else out.push(token);
      continue;
    }
    const digit = DIGITS[word] ?? (/^\d+$/.test(word) ? word : undefined);
    if (digit !== undefined) {
      run.push(digit.repeat(repeat));
      held.push(...tail, token);
      tail = [];
      repeat = 1;
    } else if (REPEAT[word]) {
      repeat = REPEAT[word];
      held.push(...tail, token);
      tail = [];
    } else {
      flush();
      out.push(token);
    }
  }
  flush();
  return out.join('').replace(/\s+/g, ' ');
}

/** A 10-digit mobile reads as two groups of five, the way it is said. */
const group = (digits: string) => (/^\d{10}$/.test(digits) ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits);
