import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import WebSocket from 'ws';
import { PER_IP, RateLimiter } from '../common/rate-limit.js';
import { SarvamService } from './sarvam.service.js';
import { DOMAIN } from '../assistant/domain.js';
import { TAP_SILENCE_MS, TurnEnding } from './turn-ending.js';
import { withoutLeak } from './hint-leak.js';

const SARVAM_REALTIME_URL = 'wss://api.sarvam.ai/speech-to-text-realtime/ws';

/**
 * Live transcription proxy: browser -> this gateway -> Sarvam realtime STT.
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
    const query = new URLSearchParams({
      language_code: params.get('lang') ?? 'hi-IN',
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

    // Sarvam closes idle sockets (code 1008), so keep it alive between turns.
    const keepAlive = setInterval(
      () => sendUpstream({ event: 'ping' }),
      15_000,
    );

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
        sendClient({
          type: msg.event === 'transcript.final' ? 'final' : 'partial',
          text: withoutLeak(msg.text ?? '', DOMAIN.keyterms),
          language: msg.language ?? null,
        });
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
        sendUpstream({
          event: 'audio_input',
          audio: (data as Buffer).toString('base64'),
        });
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
      sendUpstream({ event: 'end' });
      setTimeout(() => upstream.close(1000), 500);
    });
  }
}
