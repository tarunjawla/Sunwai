import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Controller('health')
export class HealthController {
  constructor(private readonly config: ConfigService) {}

  /** Shows which integrations have keys configured, without exposing the keys. */
  @Get()
  check() {
    const has = (k: string) => Boolean(this.config.get<string>(k));
    return {
      ok: true,
      sarvam: has('SARVAM_API_KEY'),
      anthropic: has('ANTHROPIC_API_KEY'),
      fast2sms: has('FAST2SMS_API_KEY'),
      whatsapp: has('WHATSAPP_ACCESS_TOKEN') && has('WHATSAPP_PHONE_NUMBER_ID'),
    };
  }
}
