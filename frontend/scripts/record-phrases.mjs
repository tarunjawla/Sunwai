// Records every phrase in lib/phrases.ts with the backend's own voice.
// Usage, from frontend/: node scripts/record-phrases.mjs [backend address] [languages, e.g. kn,ta]
// With languages given, only those are recorded and the other recordings are left as they are.
import { writeFile } from "node:fs/promises";
import { PHRASES, WAITING, recordingOf } from "../lib/phrases.ts";

const backend = process.argv[2] ?? "http://localhost:4000";
const only = process.argv[3]?.split(",");

async function record(lang, moment, text) {
  if (only && !only.includes(lang)) return;
  const res = await fetch(`${backend}/api/speech/speak`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, languageCode: `${lang}-IN` }),
  });
  if (!res.ok) throw new Error(`${text}: ${res.status} ${await res.text()}`);
  const file = recordingOf(lang, moment, text);
  await writeFile(`public${file}`, Buffer.from((await res.json()).audioBase64, "base64"));
  console.log(file, text);
}

for (const [moment, byLanguage] of Object.entries(PHRASES)) {
  for (const [lang, texts] of Object.entries(byLanguage)) {
    for (const text of texts) await record(lang, moment, text);
  }
}
// The other languages have one set of phrases for every moment.
for (const [lang, texts] of Object.entries(WAITING)) {
  for (const text of texts) await record(lang, "other", text);
}
