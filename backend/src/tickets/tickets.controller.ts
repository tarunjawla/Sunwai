import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { TicketsService } from './tickets.service.js';
import { PasscodeGuard } from './passcode.guard.js';
import { rateLimit } from '../common/rate-limit.js';
import { TICKET_STATUSES, type TicketStatus } from './ticket.model.js';

class UpdateStatusDto {
  @IsIn(TICKET_STATUSES)
  status: TicketStatus;

  /** Each SMS costs money, so the dashboard decides whether to send one. */
  @IsOptional()
  @IsBoolean()
  notify?: boolean;
}

// The limit comes first so it also slows down passcode guessing.
@UseGuards(rateLimit(120), PasscodeGuard)
@Controller('tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  list() {
    return this.tickets.list();
  }

  /** Accepts the UUID or the spoken reference, e.g. "SUN-482113". */
  @Get(':id')
  get(@Param('id') id: string) {
    return this.tickets.get(id);
  }

  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() dto: UpdateStatusDto) {
    return this.tickets.updateStatus(id, dto.status, dto.notify ?? true);
  }

  @Post(':id/message')
  resendMessage(@Param('id') id: string) {
    return this.tickets.resendMessage(id);
  }
}
