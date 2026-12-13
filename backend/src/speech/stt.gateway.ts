import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import WebSocket from 'ws';
import { PER_IP, RateLimiter } from '../common/rate-limit.js';
import { SarvamService } from './sarvam.service.js';
import { DOMAIN } from '../assistant/domain.js';
import { TAP_SILENCE_MS, TurnEnding } from './turn-ending.js';
import { withoutLeak } from './hint-leak.js';
import { liveLanguage } from './spoken-language.js';
import { TwoListeners } from './two-listeners.js';

const SARVAM_REALTIME_URL = 'wss://api.sarvam.ai/speech-to-text-realtime/ws';

/**
 * Live transcription proxy: browser -> this gateway -> Sarvam realtime STT.
 *
 * While the conversation has no language yet (lang=auto) the caller is heard
 * twice: as Hindi, exactly as before, and by a second socket that detects the
 * language. See two-listeners.ts for which one's words the browser gets.
 *
 * The browser never sees the Sarvam key. Protocol with the browser:
 *   - binary frames: raw 16 kHz mono PCM16 audio
 *   - text frames:   {"type":"start"} when a turn starts,
 *                    {"type":"stop"} when the browser wants the turn's text
 *   - we send back:  {"type":"partial"|"final","text":...,"language":...}
 *                    {"type":"error","message":...}
 *
 * Sarvam's speech detector (endpointing=vad) ends turns, so music or an
 * announcement that starts as the caller stops doesn't keep the mic open. We
 * send {"type":"speech_start"|"speech_end"} on to the browser, which decides
 * (held turns end only when let go). See turn-ending.ts.
 */
@WebSocketGateway({ path: '/ws/stt' })
export class SttGateway implements OnGatewayConnection {
  private readonly logger = new Logger(SttGateway.name);

  private readonly limiter = new RateLimiter(PER_IP);

  constructor(private readonly sarvam: SarvamService) {}

  handleConnection(client: WebSocket, req: IncomingMessage) {
    if (!this.sarvam.hasKey) {
      client.send(
        JSON.stringify({
          type: 'error',
          message: 'Speech key not set (SARVAM_API_KEY)',
        }),
      );
      client.close();
      return;
    }
    if (!this.limiter.allow(req)) {
      client.send(JSON.stringify({ type: 'error', message: 'Too many requests, try again in a minute' }));
      client.close();
      return;
    }
    const params = new URL(req.url ?? '', 'http://localhost').searchParams;
    // saaras:v4 + codemix scored best on accented and Hinglish speech (eval/results/summary.md).
    const model = params.get('model') ?? 'saaras:v4';
    const language = liveLanguage(params.get('lang'));
    const detecting = language === 'auto';
    const query = new URLSearchParams({
      // The conversation's language. With none yet, Hindi, as it always was (spoken-language.ts).
      language_code: detecting ? 'hi-IN' : language,
      model,
      stream_type: 'fast',
      mode: params.get('mode') ?? 'codemix',
      // Sarvam's speech detector ends turns; see turn-ending.ts.
      endpointing: 'vad',
      silence_duration_ms: String(TAP_SILENCE_MS),
      encoding: 'linear16',
      sample_rate: '16000',
    });
    if (model === 'saaras:v4' && DOMAIN.keyterms.length) {
      query.set('keyterms', JSON.stringify(DOMAIN.keyterms.slice(0, 50)));
    }

    const upstream = new WebSocket(`${SARVAM_REALTIME_URL}?${query}`, {
      headers: { 'api-subscription-key': this.sarvam.apiKey },
      handshakeTimeout: 5_000, // the browser then sends the recording instead
    });
    const pending: string[] = [];
    const sendUpstream = (msg: object) => {
      const data = JSON.stringify(msg);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data);
      else if (upstream.readyState === WebSocket.CONNECTING) pending.push(data);
    };
    const ending = new TurnEnding((msg) => sendClient(msg));
    const sendClient = (msg: object) => {
      if (client.readyState === WebSocket.OPEN)
        client.send(JSON.stringify(msg));
    };
    const two = detecting ? new TwoListeners(sendClient) : null;
    const detector = two ? this.detector(query, two) : null;

    // Sarvam closes idle sockets (code 1008), so keep it alive between turns.
    const keepAlive = setInterval(() => {
      sendUpstream({ event: 'ping' });
      detector?.send({ event: 'ping' });
    }, 15_000);

    upstream.on('open', () => {
      for (const data of pending.splice(0)) upstream.send(data);
    });

    upstream.on('message', (raw) => {
      let msg: {
        event: string;
        text?: string;
        language?: string;
        message?: string;
        is_fatal?: boolean;
      };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (ending.fromSarvam(msg.event)) return;
      if (
        msg.event === 'transcript.partial' ||
        msg.event === 'transcript.final'
      ) {
        const text = withoutLeak(msg.text ?? '', DOMAIN.keyterms);
        if (msg.event === 'transcript.partial') sendClient({ type: 'partial', text });
        else if (two) two.hindiHeard(text);
        else sendClient({ type: 'final', text, language: msg.language ?? null });
      } else if (msg.event === 'error') {
        this.logger.warn(`Sarvam realtime error: ${msg.message}`);
        sendClient({
          type: 'error',
          message: msg.message ?? 'Speech service error',
        });
      }
    });

    upstream.on('close', (code) => {
      clearInterval(keepAlive);
      two?.close();
      detector?.close();
      if (code !== 1000)
        sendClient({
          type: 'error',
          message: `Speech service closed (${code})`,
        });
      client.close();
    });
    upstream.on('error', (err) =>
      this.logger.warn(`Upstream socket error: ${err.message}`),
    );

    client.on('message', (data, isBinary) => {
      if (isBinary) {
        const audio = { event: 'audio_input', audio: (data as Buffer).toString('base64') };
        sendUpstream(audio);
        detector?.send(audio);
        return;
      }
      try {
        const ctrl = JSON.parse(data.toString()) as { type?: string };
        if (ctrl.type === 'start') ending.start();
        if (ctrl.type === 'stop') ending.stop();
      } catch {
        // Ignore malformed control frames.
      }
    });

    client.on('close', () => {
      clearInterval(keepAlive);
      two?.close();
      detector?.close();
      sendUpstream({ event: 'end' });
      setTimeout(() => upstream.close(1000), 500);
    });
  }

  /**
   * The second socket: the same settings, with the language detected. Only its
   * finished sentences are used. If it fails, the caller is heard as Hindi alone.
   */
  private detector(settings: URLSearchParams, two: TwoListeners) {
    const query = new URLSearchParams(settings);
    query.set('language_code', 'auto');
    const socket = new WebSocket(`${SARVAM_REALTIME_URL}?${query}`, {
      headers: { 'api-subscription-key': this.sarvam.apiKey },
      handshakeTimeout: 5_000,
    });
    const pending: string[] = [];
    socket.on('open', () => {
      for (const data of pending.splice(0)) socket.send(data);
    });
    socket.on('message', (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse((raw as Buffer).toString('utf8')) as { event: string; text?: string; language?: string };
        if (msg.event === 'transcript.final') two.detectorHeard(withoutLeak(msg.text ?? '', DOMAIN.keyterms), msg.language);
      } catch {
        // Not JSON: nothing to use.
      }
    });
    socket.on('close', () => two.detectorGone());
    socket.on('error', (err) => this.logger.warn(`Language detection socket error: ${err.message}`));
    return {
      send: (msg: object) => {
        const data = JSON.stringify(msg);
        if (socket.readyState === WebSocket.OPEN) socket.send(data);
        else if (socket.readyState === WebSocket.CONNECTING) pending.push(data);
      },
      close: () => {
        if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
        else socket.close(1000);
      },
    };
  }
}
