// Checks lib/streetNoise.ts on made-up mic levels. Usage, from frontend/: node scripts/check-noise.mjs
//
// Each case is a few seconds of level readings as the mic worklet sends them (one
// every 128 samples at 48 kHz), run through the same background tracker as the
// pause detector. A voice is modelled as syllables with gaps; the background as a
// steady level with a little movement. Real streets will differ: this checks the
// logic, not the thresholds.
import { hearStreet, newStreetNoise } from "../lib/streetNoise.ts";

const BLOCK_MS = (128 / 48000) * 1000;
const blocks = (ms) => Math.round(ms / BLOCK_MS);

/** A repeatable stand-in for Math.random, so the check gives the same answer every run. */
function seeded(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

/**
 * `background(ms)` and `voice(ms)` give levels over time. A voice comes in
 * syllables: about 180 ms of sound and 70 ms of near-silence, rising and falling.
 */
function levels({ ms, background, voice = () => 0, seed = 1 }) {
  const random = seeded(seed);
  return Array.from({ length: blocks(ms) }, (_, i) => {
    const at = i * BLOCK_MS;
    const inSyllable = at % 250;
    const shape = inSyllable < 180 ? Math.sin((Math.PI * inSyllable) / 180) : 0;
    const noise = background(at) * (0.8 + 0.4 * random());
    // Two unrelated sounds add as power, not as level.
    return Math.hypot(noise, voice(at) * shape);
  });
}

/** Runs a turn the way useLiveTranscription does. Returns when (ms) it was called too loud, or null. */
function loudAt(readings) {
  const noise = newStreetNoise();
  let background = 0;
  for (const [i, level] of readings.entries()) {
    background = background === 0 ? level : level < background ? background * 0.9 + level * 0.1 : background * 0.999 + level * 0.001;
    if (i * BLOCK_MS < 300) continue; // the listening tone
    if (hearStreet(noise, level, background, BLOCK_MS)) return Math.round(i * BLOCK_MS);
  }
  return null;
}

const speakingFrom = (start, level) => (at) => (at >= start ? level : 0);
const steady = (level) => () => level;

const cases = [
  ["a quiet room, a normal voice", { ms: 6000, background: steady(0.002), voice: speakingFrom(800, 0.12) }, false],
  ["a quiet room, a faint voice far from the phone", { ms: 6000, background: steady(0.002), voice: speakingFrom(800, 0.01) }, false],
  ["a quiet room, nobody speaking", { ms: 8000, background: steady(0.002) }, false],
  ["a busy hall, a normal voice", { ms: 6000, background: steady(0.01), voice: speakingFrom(800, 0.12) }, false],
  ["a busy hall, nobody speaking yet", { ms: 8000, background: steady(0.01) }, false],
  ["a busy hall, a voice that barely clears it", { ms: 6000, background: steady(0.01), voice: speakingFrom(800, 0.03) }, true],
  ["a loud street, before anyone speaks", { ms: 3000, background: steady(0.05) }, true],
  ["a loud street, a normal voice", { ms: 6000, background: steady(0.05), voice: speakingFrom(600, 0.12) }, true],
  ["a loud street, speaking at once and close to the phone", { ms: 6000, background: steady(0.03), voice: speakingFrom(0, 0.5) }, false],
  ["a quiet street, one horn for half a second", { ms: 6000, background: (at) => (at > 2000 && at < 2500 ? 0.2 : 0.003), voice: speakingFrom(800, 0.12) }, false],
  ["a quiet street, a door slam while nobody speaks", { ms: 6000, background: (at) => (at > 2000 && at < 2150 ? 0.4 : 0.003) }, false],
  ["an auto-rickshaw arriving mid-sentence and staying", { ms: 9000, background: (at) => (at > 3000 ? 0.06 : 0.003), voice: speakingFrom(800, 0.1) }, true],
];

let failed = 0;
for (const [name, turn, expected] of cases) {
  const at = loudAt(levels(turn));
  const ok = (at !== null) === expected;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${at === null ? "not too loud" : `too loud after ${(at / 1000).toFixed(1)} s`}`);
}
// A loud street should be noticed before most people have finished their first sentence.
const early = loudAt(levels({ ms: 3000, background: steady(0.05) }));
if (early === null || early > 1200) {
  failed++;
  console.log(`FAIL a loud street is noticed within about a second (took ${early} ms)`);
} else console.log(`ok   a loud street is noticed within about a second (${early} ms)`);
process.exit(failed ? 1 : 0);
