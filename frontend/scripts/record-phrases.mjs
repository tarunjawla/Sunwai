// Records every phrase in lib/phrases.ts with the backend's own voice.
// Usage, from frontend/: node scripts/record-phrases.mjs [backend address]
import { writeFile } from "node:fs/promises";
import { PHRASES, recordingOf } from "../lib/phrases.ts";

const backend = process.argv[2] ?? "http://localhost:4000";

for (const [moment, byLanguage] of Object.entries(PHRASES)) {
  for (const [lang, texts] of Object.entries(byLanguage)) {
    for (const text of texts) {
      const res = await fetch(`${backend}/api/speech/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, languageCode: lang === "en" ? "en-IN" : "hi-IN" }),
      });
      if (!res.ok) throw new Error(`${text}: ${res.status} ${await res.text()}`);
      const file = recordingOf(lang, moment, text);
      await writeFile(`public${file}`, Buffer.from((await res.json()).audioBase64, "base64"));
      console.log(file, text);
    }
  }
}
