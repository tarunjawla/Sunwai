# Sunwai · सुनवाई

**File a civic complaint just by speaking, in your own language.**

Potholes, broken streetlights, garbage, no water: most people never report them, because
complaint portals mean long forms, usually in English. Sunwai ("a hearing") replaces the
form with one button. You tap, describe the problem the way you'd tell a neighbour, and
Sunwai understands it, asks only for what's missing, reads it back for you to confirm,
files it, and sends an SMS when it's fixed. Officials get a clean dashboard with every
complaint already sorted and dangerous ones flagged.

It answers in the language it is spoken to: Hindi, English and Hinglish, and also Bengali,
Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu (see [Languages](#languages)).

**Live demo:** https://build-out-loud-teal.vercel.app (dashboard at `/dashboard`)

Theme: Public infrastructure and civic services.

## Run it

```bash
docker compose up --build
```

Then open **http://localhost:3000**. No `.env` or API keys are needed to start: the app
shows its main screen, and anything that needs a key says "key not set". The officials' dashboard at `/dashboard` opens with the passcode `sunwai`
(change it with `DASHBOARD_PASSCODE` in `.env`).

To use the voice features, copy `.env.example` to `.env`, add your keys, and run
`docker compose up --build` again.

| Service | Port | What it is |
|---|---|---|
| frontend | 3000 | Next.js app: talk screen and `/dashboard` |
| backend | 4000 | NestJS API + live transcription WebSocket (`/ws/stt`) |
| db | 5433 | Postgres 16 |

## How it works

```
Phone browser ──16 kHz audio over WebSocket──▶ NestJS ──▶ Sarvam Saaras (live speech-to-text, code-mixed)
             ──"what the user said"────────────▶ NestJS ──▶ Claude (structured output: fields + reply)
             ◀──spoken reply────────────────────  NestJS ◀── Sarvam Bulbul (text-to-speech, per sentence)
                                                  NestJS ──▶ Postgres · Fast2SMS · WhatsApp
```

One conversation turn:

1. The user taps the mic and speaks freely. The transcript appears live.
2. The moment they stop, a short "जी, एक second…" plays so there's no silence.
3. Claude turns the messy speech into fields: category, description, location, urgency,
   phone. It keeps self-corrections ("teen din, no wait, chaar din") and converts spoken
   digits.
4. If something required is missing, it asks for just that, in the user's language.
5. For a road, it also asks whether it's a highway, a main road or a neighbourhood street,
   because that decides who repairs it: NHAI, the PWD or the Nagar Nigam.
6. It reads everything back and waits for a "haan". Phone and reference numbers are
   spelled out by code, not the model, so the read-back always matches what's saved.
7. On "haan", the complaint is filed and the user hears which department usually handles it,
   and a reference number like `SUN-482113`.
8. When an official marks it resolved on the dashboard, the citizen gets an SMS.

## Languages

| | Hindi, English, Hinglish | Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu |
|---|---|---|
| Hears and understands | Yes, tested on 60 real clips | Yes; checked with one spoken sentence each, not with real callers |
| Questions and replies | In that language | In that language |
| Read-back, phone number digit by digit, status answers, SMS | Worded by code | Worded by code, translated from the Hindi and English. **Not yet checked by native speakers** |
| "One second…" while it thinks | A phrase for each moment | Three phrases per language |
| Buttons and labels on screen | Hindi or English | English |
| "What happened to my complaint", "use my location", "open the map" | Understood | Only if said with the English words (complaint, status, location, map) |

The same voice speaks all eleven. To check it, the phone-number question and a number were
spoken in each language and heard back through speech-to-text: every digit came back right.

Each language's sentences are in one file, `backend/src/assistant/wording/<language>.ts`,
so a speaker of that language can correct it without reading any other code.

A complaint made in another language reaches the dashboard with its English summary and a
note of the language spoken, so an official knows which language to call back in.

## Why these choices

- **Sarvam Saaras v4 in codemix mode** for speech-to-text. We tested it on 60 real clips
  (accented Hindi from many states, read Hindi, and Hindi-English mixed speech) with
  background noise added. It was the most accurate setting on accented and mixed speech.
  Results and scripts are in `eval/`.
- **Other languages cost Hindi and English nothing.** Nobody picks a language from a menu,
  but detecting the language of every caller made Hindi worse: on the same 60 clips it wrote
  Hindi in Latin letters when the sentence had English words in it, and heard some accented
  Hindi as Urdu. So the first sentence is heard twice at once: as Hindi, exactly as before,
  and by a detector whose words are used only if it names one of the other nine languages.
  After that the mic listens for the conversation's language only. Hindi and Hinglish score
  what they did before (14.8% sound error against 14.7%, where repeating the same run gives
  14.9%); see `eval/results/detection.md`.
- **Claude Sonnet 5.5 with thinking off.** In side-by-side tests it was as accurate as
  Opus and about a second faster. A smaller model misheard phone numbers, which is the
  one mistake this app can't make.
- **One tap, then it's a conversation.** The mic opens by itself after each question and
  sends when the person pauses, judged against the room's own background noise.
- **On a loud street it says how to be heard.** The app doesn't measure decibels: the
  browser cleans up and re-levels the mic before the app sees it, so an absolute loudness
  means little. It checks whether the voice stands clear of the background, which is what
  the pause detector needs too. When the background drowns the voice for half a second,
  the hint under the button changes to "It's loud here. Hold the phone close, and keep the
  button held while you speak": holding keeps the turn open until it is let go. The
  thresholds are checked on made-up sound levels (`frontend/scripts/check-noise.mjs`),
  not yet on a real street.
- **Yellow means it's your turn.** The whole screen turns yellow while the app listens, so
  it works at a glance, in noise, and for people who can't read.
- **Replies are synthesized sentence by sentence in parallel**, so the voice starts in
  about a second instead of waiting for the whole reply.

- **The department is chosen by code, not the AI.** The AI only says what the problem is and
  what kind of road it's on. If nobody can tell, a person chooses on the dashboard instead of
  the complaint going to the wrong office. Nothing is sent to a department automatically.

## Project layout

| Path | What |
|---|---|
| `backend/src/assistant/domain.ts` | Everything problem-specific: purpose, fields, required fields, keywords |
| `backend/src/assistant/departments.ts` | Which department handles what, and its local name in each city |
| `backend/src/assistant/llm.service.ts` | The prompt and structured output for each turn |
| `backend/src/assistant/assistant.service.ts` | One spoken turn: LLM → read-back numbers → speech |
| `backend/src/assistant/wording/` | Every sentence that code words, one file per language |
| `backend/src/speech/stt.gateway.ts` | Live transcription proxy (browser ↔ Sarvam), push-to-talk |
| `backend/src/speech/two-listeners.ts` | Picks between hearing as Hindi and the detected language, while a caller's language isn't known |
| `backend/src/speech/sarvam.service.ts` | Speech-to-text and text-to-speech |
| `backend/src/tickets/` | Complaints API and status-change notifications |
| `backend/src/notify/notify.service.ts` | SMS (Fast2SMS) with WhatsApp fallback |
| `frontend/app/page.tsx` | Talk screen |
| `frontend/lib/useConversation.ts` | The conversation loop: listen, send, speak, retry |
| `frontend/lib/useLiveTranscription.ts` | Live transcription, with the recording as a backup |
| `frontend/lib/streetNoise.ts` | Decides when the background is drowning the caller's voice |
| `frontend/lib/useOfflineQueue.ts` | Keeps complaints recorded with no signal and sends them when there is one |
| `backend/src/assistant/offline-filing.ts` | What a complaint filed from one offline recording contains |
| `frontend/app/dashboard/page.tsx` | Officials' dashboard |
| `frontend/public/pcm-worklet.js` | Converts mic audio to 16 kHz PCM in the browser |
| `eval/` | Speech-to-text accuracy tests on public Hindi/Hinglish datasets, with and without language detection |

## Develop without Docker

```bash
docker compose up -d db                          # Postgres only
cd backend && npm install && npm run start:dev   # http://localhost:4000
cd frontend && npm install && npm run dev        # http://localhost:3000
```

Phones only allow microphone access over HTTPS, so test on a phone with the live link
or your own HTTPS deployment.

## When something fails

Callers may be on a weak connection, so each step can fail without losing what they said:

| What fails | What happens |
|---|---|
| Live transcription is slow, drops or never opens | Each turn is also recorded on the phone and sent in one piece |
| The internet is down | What was said is kept, with a "Try again" button; it also retries by itself once back online |
| There is no signal when a new complaint is spoken | The recording is saved on the phone with a temporary number like `SUN-OFF-104`, with the phone's location, a photo and a typed mobile number if the caller adds them. It is filed by itself when the signal returns, and the dashboard marks it "Filed offline: not read back to the caller" |
| The reply is lost on the way | The phone asks again with the same turn id and gets the same answer (`turn_receipts`) |
| "Yes" is sent twice at once | Turns of one conversation run one at a time, so one complaint is filed |
| The page is refreshed | The conversation comes back, for up to 30 minutes |
| The AI fails twice | The caller is asked to repeat, and the details collected so far are kept |
| Two complaints get the same reference | The database refuses the second, and another is picked |
| An SMS fails | The status is still saved. The dashboard shows it and can send it again |
| The database is down | `/api/health` answers 503, so a broken release doesn't go live |

## Speech accuracy tests

```bash
python3 -I eval/fetch_clips.py   # downloads 60 clips (needs HF_TOKEN)
python3 -I eval/run_stt.py       # writes eval/results/summary.md (needs SARVAM_API_KEY)
```

"Sound error" compares how words sound, so Latin vs Devanagari spelling and digits vs
number words aren't counted as mistakes.

## Deployment

The live demo runs the backend and Postgres on Railway and the frontend on Vercel.

```bash
railway up backend --path-as-root --service backend --detach
cd frontend && vercel deploy --prod --yes
```

Backend variables are set in Railway (API keys, `DATABASE_URL`, `FRONTEND_ORIGIN`,
`DASHBOARD_PASSCODE`). The
frontend's `NEXT_PUBLIC_API_URL` is baked in at build time, so redeploy the frontend if
the backend URL changes.
