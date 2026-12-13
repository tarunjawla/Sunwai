import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Ticket } from './ticket.model.js';
import { Photo } from './photo.model.js';
import { ProofPhoto } from './proof-photo.model.js';
import { TicketEvent } from './ticket-event.model.js';
import { TicketsService } from './tickets.service.js';
import { TicketsController } from './tickets.controller.js';

@Module({
  imports: [SequelizeModule.forFeature([Ticket, TicketEvent, Photo, ProofPhoto])],
  providers: [TicketsService],
  controllers: [TicketsController],
  exports: [TicketsService],
})
export class TicketsModule {}
