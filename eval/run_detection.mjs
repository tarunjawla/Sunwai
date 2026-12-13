// Are Hindi and English heard the same now that Sunwai also detects other languages?
// Plays every test clip to a running Sunwai backend through its live speech socket,
// the way the browser does, three times:
//   before   listening for Hindi only: what the app did before other languages
//   again    the same once more, to show how much two identical runs differ
//   now      with no language yet (lang=auto): Hindi and detection side by side
//
// Usage, from the repo root, with the backend running and eval/fetch_clips.py done:
//   node eval/run_detection.mjs [ws://localhost:4000/ws/stt] && python3 -I eval/score_detection.py
// Cost: about 7 minutes of Sarvam audio, a few rupees.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const HERE = import.meta.dirname;
const SOCKET = process.argv[2] ?? "ws://localhost:4000/ws/stt";
const WebSocket = createRequire(`${HERE}/../backend/`)("ws");
const clips = readFileSync(`${HERE}/data/manifest.jsonl`, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RUNS = { before: "hi-IN", again: "hi-IN", now: "auto" };

/** One clip, sent at the speed it was spoken. Resolves with the text and the language named for each sentence. */
function hear(pcm, lang) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${SOCKET}?lang=${lang}`);
    const finals = [];
    const heardAs = [];
    let error = null;
    const giveUp = setTimeout(() => ws.terminate(), 90_000);
    ws.on("error", (err) => (error = err.message));
    ws.on("open", async () => {
      ws.send(JSON.stringify({ type: "start" }));
      const step = 3200; // 100 ms of 16 kHz audio
      for (let at = 0; at < pcm.length; at += step) (ws.send(pcm.subarray(at, at + step)), await sleep(100));
      for (let i = 0; i < 25; i++) (ws.send(Buffer.alloc(step)), await sleep(100)); // silence, so the last sentence ends
      await sleep(1500);
      ws.close();
    });
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "error") error = msg.message;
      if (msg.type !== "final") return;
      finals.push(msg.text ?? "");
      if (msg.language) heardAs.push(msg.language);
    });
    ws.on("close", () => (clearTimeout(giveUp), resolve({ text: finals.filter(Boolean).join(" "), heardAs, error })));
  });
}

const jobs = clips.flatMap((clip) => Object.keys(RUNS).map((run) => ({ clip, run })));
const rows = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { clip, run } = jobs[next++];
    const pcm = execFileSync("ffmpeg", ["-loglevel", "error", "-i", `${HERE}/${clip.file}`, "-f", "s16le", "-ar", "16000", "-ac", "1", "-"], { maxBuffer: 1 << 28 });
    let result = await hear(pcm, RUNS[run]);
    if (result.error || !result.text) result = await sleep(2000).then(() => hear(pcm, RUNS[run]));
    rows.push({ id: clip.id, set: clip.set, run, reference: clip.reference, ...result });
    if (rows.length % 30 === 0) console.log(`${rows.length} / ${jobs.length}`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
writeFileSync(`${HERE}/results/detection.jsonl`, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
console.log(`Wrote eval/results/detection.jsonl (${rows.filter((row) => row.error).length} failed)`);
