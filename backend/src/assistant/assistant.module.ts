import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Conversation } from './conversation.model.js';
import { TurnReceipt } from './turn-receipt.model.js';
import { LlmService } from './llm.service.js';
import { AssistantService } from './assistant.service.js';
import { AssistantController } from './assistant.controller.js';
import { SpeechModule } from '../speech/speech.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { Geocoder } from '../geo/geocoder.service.js';

@Module({
  imports: [SequelizeModule.forFeature([Conversation, TurnReceipt]), SpeechModule, TicketsModule],
  providers: [LlmService, AssistantService, Geocoder],
  controllers: [AssistantController],
})
export class AssistantModule {}
