import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizeIndianMobile } from '../common/phone.js';

export interface NotifyResult {
  channel: 'sms' | 'whatsapp' | 'none';
  ok: boolean;
  detail?: string;
}

/** Give up on a provider that doesn't answer, so an official isn't left waiting. */
const TIMEOUT_MS = 8_000;

/**
 * Sends status updates to the citizen's phone.
 *
 * SMS goes through Fast2SMS's "Quick SMS" route, which works without DLT
 * registration (₹5 per SMS, manually approved by Fast2SMS before delivery).
 * If SMS fails or isn't configured, WhatsApp Cloud API is tried as a backup.
 * Never throws: a failure comes back as `ok: false` with the reason.
 */
@Injectable()
export class NotifyService {
  private readonly logger = new Logger(NotifyService.name);

  constructor(private readonly config: ConfigService) {}

  async send(phone: string, message: string): Promise<NotifyResult> {
    const digits = normalizeIndianMobile(phone);
    if (!digits) return { channel: 'none', ok: false, detail: `Not a valid Indian mobile: ${phone}` };

    let failedSms: NotifyResult | null = null;
    if (this.config.get('FAST2SMS_API_KEY')) {
      const sms = await this.attempt('sms', () => this.sendSms(digits, message));
      if (sms.ok) return sms;
      this.logger.warn(`SMS failed: ${sms.detail}`);
      failedSms = sms;
    }
    if (this.config.get('WHATSAPP_ACCESS_TOKEN') && this.config.get('WHATSAPP_PHONE_NUMBER_ID')) {
      return this.attempt('whatsapp', () => this.sendWhatsApp(digits, message));
    }
    return failedSms ?? { channel: 'none', ok: false, detail: 'No notification channel configured' };
  }

  /**
   * Tries once more if the provider couldn't be reached or said it was busy.
   * A timeout is not retried: the message may already be on its way, and a
   * second SMS costs money and confuses the citizen.
   */
  private async attempt(
    channel: 'sms' | 'whatsapp',
    call: () => Promise<NotifyResult & { busy?: boolean }>,
  ): Promise<NotifyResult> {
    for (let tries = 1; ; tries++) {
      try {
        const { busy, ...result } = await call();
        if (result.ok || !busy || tries === 2) return result;
      } catch (err) {
        const timedOut = (err as Error).name === 'TimeoutError';
        if (timedOut || tries === 2) {
          return { channel, ok: false, detail: timedOut ? 'No answer in time' : 'Could not connect' };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  private async sendSms(digits: string, message: string): Promise<NotifyResult & { busy: boolean }> {
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: this.config.getOrThrow<string>('FAST2SMS_API_KEY'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ route: 'q', message, language: 'unicode', numbers: digits }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as { return?: boolean; message?: unknown };
    return { channel: 'sms', ok: res.ok && body.return === true, busy: isBusy(res), detail: JSON.stringify(body.message) };
  }

  private async sendWhatsApp(digits: string, message: string): Promise<NotifyResult & { busy: boolean }> {
    const phoneId = this.config.getOrThrow<string>('WHATSAPP_PHONE_NUMBER_ID');
    const res = await fetch(`https://graph.facebook.com/v23.0/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.getOrThrow<string>('WHATSAPP_ACCESS_TOKEN')}`,
        'Content-Type': 'application/json',
      },
      // Free-form text only arrives if the recipient messaged the number in the last
      // 24 hours; otherwise Meta requires an approved template (see README).
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: `91${digits}`,
        type: 'text',
        text: { body: message },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    return { channel: 'whatsapp', ok: res.ok, busy: isBusy(res), detail: body.slice(0, 300) };
  }
}

const isBusy = (res: Response) => res.status === 429 || res.status === 503;
