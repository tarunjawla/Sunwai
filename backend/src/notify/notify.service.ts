import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface NotifyResult {
  channel: 'sms' | 'whatsapp' | 'none';
  ok: boolean;
  detail?: string;
}

/**
 * Sends status updates to the citizen's phone.
 *
 * SMS goes through Fast2SMS's "Quick SMS" route, which works without DLT
 * registration (₹5 per SMS, manually approved by Fast2SMS before delivery).
 * If SMS fails or isn't configured, WhatsApp Cloud API is tried as a backup.
 */
@Injectable()
export class NotifyService {
  private readonly logger = new Logger(NotifyService.name);

  constructor(private readonly config: ConfigService) {}

  async send(phone: string, message: string): Promise<NotifyResult> {
    const digits = normalizeIndianMobile(phone);
    if (!digits) return { channel: 'none', ok: false, detail: `Not a valid Indian mobile: ${phone}` };

    if (this.config.get('FAST2SMS_API_KEY')) {
      const sms = await this.sendSms(digits, message);
      if (sms.ok) return sms;
      this.logger.warn(`SMS failed, trying WhatsApp: ${sms.detail}`);
    }
    if (this.config.get('WHATSAPP_ACCESS_TOKEN') && this.config.get('WHATSAPP_PHONE_NUMBER_ID')) {
      return this.sendWhatsApp(digits, message);
    }
    return { channel: 'none', ok: false, detail: 'No notification channel configured' };
  }

  private async sendSms(digits: string, message: string): Promise<NotifyResult> {
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: this.config.getOrThrow<string>('FAST2SMS_API_KEY'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ route: 'q', message, language: 'unicode', numbers: digits }),
    });
    const body = (await res.json().catch(() => ({}))) as { return?: boolean; message?: unknown };
    return { channel: 'sms', ok: res.ok && body.return === true, detail: JSON.stringify(body.message) };
  }

  private async sendWhatsApp(digits: string, message: string): Promise<NotifyResult> {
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
    });
    const body = await res.text();
    return { channel: 'whatsapp', ok: res.ok, detail: body.slice(0, 300) };
  }
}

/** Returns the 10-digit number, or null. Accepts +91, 0 and spaces/dashes. */
export function normalizeIndianMobile(input: string): string | null {
  const digits = input.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
