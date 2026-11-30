import { Module } from '@nestjs/common';
import { SarvamService } from './sarvam.service.js';
import { SttGateway } from './stt.gateway.js';
import { SpeechController } from './speech.controller.js';

@Module({
  providers: [SarvamService, SttGateway],
  controllers: [SpeechController],
  exports: [SarvamService],
})
export class SpeechModule {}
