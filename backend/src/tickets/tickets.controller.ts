import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { TicketsService } from './tickets.service.js';
import { PasscodeGuard } from './passcode.guard.js';
import { rateLimit } from '../common/rate-limit.js';
import { DEPARTMENT_KEYS, type DepartmentKey } from '../assistant/departments.js';
import { TICKET_STATUSES, type TicketStatus } from './ticket.model.js';

class UpdateStatusDto {
  @IsIn(TICKET_STATUSES)
  status: TicketStatus;

  /** Each SMS costs money, so the dashboard decides whether to send one. */
  @IsOptional()
  @IsBoolean()
  notify?: boolean;
}

class ChangeDepartmentDto {
  @IsIn(DEPARTMENT_KEYS)
  department: DepartmentKey;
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

  @Get(':id/photo')
  async photo(@Param('id', ParseUUIDPipe) id: string) {
    const photo = await this.tickets.photoOf(id);
    return new StreamableFile(photo.data, { type: photo.mime });
  }

  /** A photo of the fix, added when marking a complaint fixed. */
  @Post(':id/proof')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024 } }))
  async addProof(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.mimetype)) {
      throw new BadRequestException('Send a JPEG, PNG or WebP photo as multipart field "file"');
    }
    await this.tickets.saveProof(id, file.mimetype, file.buffer);
    return { ok: true };
  }

  @Get(':id/proof')
  async proof(@Param('id', ParseUUIDPipe) id: string) {
    const proof = await this.tickets.proofOf(id);
    return new StreamableFile(proof.data, { type: proof.mime });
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

  @Patch(':id/department')
  changeDepartment(@Param('id') id: string, @Body() dto: ChangeDepartmentDto) {
    return this.tickets.changeDepartment(id, dto.department);
  }

  @Post(':id/message')
  resendMessage(@Param('id') id: string) {
    return this.tickets.resendMessage(id);
  }
}
