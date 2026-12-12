import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/sequelize';
import type { Sequelize } from 'sequelize-typescript';

const DB_TIMEOUT_MS = 3_000;

@Controller('health')
export class HealthController {
  constructor(
    private readonly config: ConfigService,
    @InjectConnection() private readonly db: Sequelize,
  ) {}

  /**
   * Answers 503 if the database can't be used, so a broken release never goes
   * live. Also shows which integrations have keys, without exposing the keys.
   */
  @Get()
  async check() {
    const has = (k: string) => Boolean(this.config.get<string>(k));
    const database = await this.databaseWorks();
    const status = {
      ok: database,
      database,
      sarvam: has('SARVAM_API_KEY'),
      anthropic: has('ANTHROPIC_API_KEY'),
      fast2sms: has('FAST2SMS_API_KEY'),
      whatsapp: has('WHATSAPP_ACCESS_TOKEN') && has('WHATSAPP_PHONE_NUMBER_ID'),
    };
    if (!database) throw new ServiceUnavailableException(status);
    return status;
  }

  private async databaseWorks(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const tooSlow = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), DB_TIMEOUT_MS);
    });
    const answered = this.db.query('SELECT 1').then(
      () => true,
      () => false,
    );
    return Promise.race([answered, tooSlow]).finally(() => clearTimeout(timer));
  }
}
