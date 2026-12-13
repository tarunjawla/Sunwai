import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { retryOnce } from '../common/retry.js';
import { knownLanguage } from './spoken-language.js';

const SARVAM_BASE = 'https://api.sarvam.ai';

/** Give up on a stalled call, so it can be tried again while the user is still waiting. */
const STT_TIMEOUT_MS = 15_000;
const TTS_TIMEOUT_MS = 8_000;

export interface TranscribeResult {
  transcript: string;
  languageCode: string | null;
}

/** Thin client for Sarvam's REST speech APIs (Saaras STT, Bulbul TTS). */
@Injectable()
export class SarvamService {
  private readonly logger = new Logger(SarvamService.name);
  readonly sttModel: string;
  readonly ttsModel: string;
  readonly ttsSpeaker: string;

  constructor(private readonly config: ConfigService) {
    this.sttModel = config.get('SARVAM_STT_MODEL') ?? 'saaras:v4';
    this.ttsModel = config.get('SARVAM_TTS_MODEL') ?? 'bulbul:v4-flash';
    // A Hindi-English code-mixed voice, so Hinglish replies sound natural. It speaks all
    // eleven languages: a sentence in each came back word for word through speech-to-text.
    this.ttsSpeaker =
      config.get('SARVAM_TTS_SPEAKER') ?? 'simran_enhi_customer';
  }

  get hasKey(): boolean {
    return Boolean(this.config.get<string>('SARVAM_API_KEY'));
  }

  /** The app must start without keys, so a missing key is a clear 503, not a crash. */
  get apiKey(): string {
    const key = this.config.get<string>('SARVAM_API_KEY');
    if (!key)
      throw new ServiceUnavailableException(
        'Speech key not set (SARVAM_API_KEY)',
      );
    return key;
  }

  /**
   * Transcribes up to 30s of audio. `codemix` keeps English words in Latin
   * script inside Hindi sentences, which is how Hinglish speakers actually talk.
   */
  async transcribe(
    audio: Buffer,
    filename: string,
    mode: 'transcribe' | 'codemix' | 'translit' | 'translate' = 'codemix',
    keyterms?: string[],
    /** Sarvam's code for the language. Left out, Sarvam detects it, as it did before Sunwai spoke other languages. */
    languageCode?: string,
  ): Promise<TranscribeResult> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)]), filename);
    form.append('model', this.sttModel);
    form.append('mode', mode);
    if (languageCode) form.append('language_code', languageCode);
    if (keyterms?.length) form.append('keyterms', JSON.stringify(keyterms));

    const res = await fetch(`${SARVAM_BASE}/speech-to-text`, {
      method: 'POST',
      headers: { 'api-subscription-key': this.apiKey },
      body: form,
      signal: AbortSignal.timeout(STT_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new BadGatewayException(
        `Speech-to-text failed (${res.status}): ${await res.text()}`,
      );
    }
    const body = (await res.json()) as {
      transcript: string;
      language_code: string | null;
    };
    return { transcript: body.transcript, languageCode: body.language_code };
  }

  /**
   * Transcribes a recording in the conversation's language if `asked` names
   * one. With none, the request is the one the app always sent, and Sarvam
   * detects the language. One thing is added: detection hears some accented
   * Hindi as Urdu and writes it in Urdu script (3 of 20 accented clips,
   * eval/results/detection.md). Sunwai answers a language it doesn't speak in
   * Hindi anyway, so a recording detected as one is heard again as Hindi.
   */
  async hear(
    audio: Buffer,
    filename: string,
    mode: 'transcribe' | 'codemix' = 'codemix',
    keyterms?: string[],
    asked?: string | null,
  ): Promise<TranscribeResult> {
    const language = knownLanguage(asked);
    const result = await this.transcribe(audio, filename, mode, keyterms, language ?? undefined);
    if (language || !result.languageCode || knownLanguage(result.languageCode)) return result;
    this.logger.log(`Detected ${result.languageCode}, which Sunwai doesn't speak: hearing it again as Hindi`);
    return this.transcribe(audio, filename, mode, keyterms, 'hi-IN');
  }

  /** MIME type of what synthesize() returns. MP3 at 16 kHz is ~3x smaller than WAV for phones. */
  readonly ttsMimeType = 'audio/mpeg';

  /** Returns MP3 audio for `text`. Bulbul accepts up to 2,500 characters. */
  async synthesize(text: string, languageCode = 'hi-IN'): Promise<Buffer> {
    const res = await fetch(`${SARVAM_BASE}/text-to-speech`, {
      method: 'POST',
      headers: {
        'api-subscription-key': this.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: text.slice(0, 2500),
        language_code: languageCode,
        model: this.ttsModel,
        speaker: this.ttsSpeaker,
        speech_sample_rate: 16000,
        output_audio_codec: 'mp3',
      }),
      signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new BadGatewayException(
        `Text-to-speech failed (${res.status}): ${await res.text()}`,
      );
    }
    const body = (await res.json()) as { audios: string[] };
    return Buffer.from(body.audios.join(''), 'base64');
  }

  /**
   * Synthesizes each sentence in parallel and returns the clips in order.
   * TTS time grows with text length, so the first clip is ready in about the
   * time of one sentence instead of the whole reply.
   */
  async synthesizeSentences(
    text: string,
    languageCode = 'hi-IN',
  ): Promise<Buffer[]> {
    return Promise.all(
      splitSentences(text).map((s) =>
        retryOnce(() => this.synthesize(s, languageCode)),
      ),
    );
  }
}

/** Splits on sentence ends (। . ? !), merging fragments too short to sound natural alone. */
export function splitSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[।.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (out.length && out[out.length - 1].length < 20)
      out[out.length - 1] += ` ${part}`;
    else out.push(part);
  }
  return out;
}
