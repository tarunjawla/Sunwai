import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Conversation } from './conversation.model.js';
import { LlmService } from './llm.service.js';
import { AssistantService } from './assistant.service.js';
import { AssistantController } from './assistant.controller.js';
import { SpeechModule } from '../speech/speech.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';

@Module({
  imports: [SequelizeModule.forFeature([Conversation]), SpeechModule, TicketsModule],
  providers: [LlmService, AssistantService],
  controllers: [AssistantController],
})
export class AssistantModule {}
