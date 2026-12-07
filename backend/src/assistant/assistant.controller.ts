import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { rateLimit } from '../common/rate-limit.js';
import { AssistantService } from './assistant.service.js';

class TurnDto {
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text: string;

  /** Set false to skip text-to-speech (e.g. for tests). */
  @IsOptional()
  @IsBoolean()
  speak?: boolean;
}

@UseGuards(rateLimit(30))
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('turn')
  turn(@Body() dto: TurnDto) {
    return this.assistant.turn(dto.conversationId, dto.text, dto.speak ?? true);
  }
}
