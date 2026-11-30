import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';
import { SpeechModule } from './speech/speech.module.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { TicketsModule } from './tickets/tickets.module.js';
import { NotifyModule } from './notify/notify.module.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [
    // Secrets live in the repo-root .env so backend, frontend and eval share one file.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['../.env', '.env'] }),
    SequelizeModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        dialect: 'postgres',
        uri: config.getOrThrow<string>('DATABASE_URL'),
        autoLoadModels: true,
        // Fine for a hackathon; switch to migrations if this ever goes to production.
        synchronize: true,
        logging: false,
        // Hosted Postgres reached over the public internet usually requires TLS.
        ...(config.get<string>('DB_SSL') === 'true'
          ? { dialectOptions: { ssl: { require: true, rejectUnauthorized: false } } }
          : {}),
      }),
    }),
    SpeechModule,
    AssistantModule,
    TicketsModule,
    NotifyModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
