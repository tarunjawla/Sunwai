// Feeds pure tones through public/pcm-worklet.js and reports how loud each comes out
// at 16 kHz. Speech tones should pass; tones above 8 kHz should be gone instead of
// folding back into the speech band. Usage, from frontend/: node scripts/check-worklet.mjs
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../public/pcm-worklet.js", import.meta.url), "utf8");

function outputLevel(rate, freq, seconds = 1) {
  let Processor;
  const chunks = [];
  const scope = {
    sampleRate: rate,
    AudioWorkletProcessor: class {
      port = { postMessage: (m) => m instanceof ArrayBuffer && chunks.push(new Int16Array(m)) };
    },
    registerProcessor: (_name, cls) => (Processor = cls),
  };
  new Function(...Object.keys(scope), source)(...Object.values(scope));
  const p = new Processor();
  const total = Math.round(rate * seconds);
  for (let at = 0; at < total; at += 128) {
    const block = new Float32Array(Math.min(128, total - at)).map((_, i) => 0.5 * Math.sin((2 * Math.PI * freq * (at + i)) / rate));
    p.process([[block]]);
  }
  const out = chunks.flatMap((c) => [...c]).slice(800); // skip the filter's start-up
  const rms = Math.sqrt(out.reduce((s, v) => s + (v / 32768) ** 2, 0) / out.length);
  return 20 * Math.log10(rms / (0.5 / Math.SQRT2)); // dB against the input tone
}

let failed = false;
for (const rate of [44100, 48000]) {
  for (const [freq, ok] of [[1000, (db) => db > -1], [7000, (db) => db > -2], [10000, (db) => db < -40], [12000, (db) => db < -40]]) {
    const db = outputLevel(rate, freq);
    const pass = ok(db);
    failed ||= !pass;
    console.log(`${rate} Hz mic, ${freq} Hz tone: ${db.toFixed(1)} dB ${pass ? "ok" : "FAIL"}`);
  }
}
process.exit(failed ? 1 : 0);
