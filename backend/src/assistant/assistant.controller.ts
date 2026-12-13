import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsBoolean, IsISO8601, IsIn, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PER_IP, rateLimit, rateLimitPerConversation } from '../common/rate-limit.js';
import { AssistantService } from './assistant.service.js';

class TurnDto {
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text: string;

  /** One id for each thing the user says. Sending it again returns the same answer. */
  @IsOptional()
  @IsUUID()
  turnId?: string;

  /** The same recording transcribed a second way, to double-check a spoken phone number. */
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  heardAgain?: string;

  /** Voice only the first sentence; the app voices the rest while it plays. */
  @IsOptional()
  @IsBoolean()
  firstVoiceOnly?: boolean;

  /** Set false to skip text-to-speech (e.g. for tests). */
  @IsOptional()
  @IsBoolean()
  speak?: boolean;
}

class LocationDto {
  @IsLatitude()
  lat: number;

  @IsLongitude()
  lng: number;

  /** Metres, as the phone reports it. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracy?: number;

  @IsOptional()
  @IsIn(['gps', 'map'])
  source?: 'gps' | 'map';
}

/** Sent as form fields beside the recording, so numbers arrive as text. */
class OfflineDto {
  /** Chosen by the phone when it saved the recording. Sending it again returns the same complaint. */
  @IsUUID()
  id: string;

  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  lat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  lng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracy?: number;

  /** Typed on the phone. One that isn't a mobile number is left out, not refused. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsISO8601()
  recordedAt?: string;
}

// A person speaks a few turns a minute; 20 per conversation leaves plenty of room.
@UseGuards(rateLimit(PER_IP), rateLimitPerConversation(20))
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('turn')
  turn(@Body() dto: TurnDto) {
    return this.assistant.turn(dto.conversationId, dto.text, dto.speak ?? true, dto.turnId, dto.heardAgain, dto.firstVoiceOnly);
  }

  /** Phones shrink photos before sending; 6 MB still allows one that wasn't. */
  @Post('conversations/:id/photo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024 } }))
  photo(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.mimetype)) {
      throw new BadRequestException('Send a JPEG, PNG or WebP photo as multipart field "file"');
    }
    return this.assistant.addPhoto(id, file.mimetype, file.buffer);
  }

  /**
   * A complaint recorded with no connection, sent by the phone once it has one:
   * the recording as "file", and optionally a photo, the phone's location and a number.
   */
  @Post('offline')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'file', maxCount: 1 },
        { name: 'photo', maxCount: 1 },
      ],
      { limits: { fileSize: 6 * 1024 * 1024 } },
    ),
  )
  offline(@UploadedFiles() files: { file?: Express.Multer.File[]; photo?: Express.Multer.File[] } = {}, @Body() dto: OfflineDto) {
    const audio = files.file?.[0];
    const photo = files.photo?.[0];
    if (!audio) throw new BadRequestException('Send the recording as multipart field "file"');
    // A photo that can't be used (HEIC from some phones) is left out. Refusing the request
    // would lose the complaint with it: the phone doesn't send a refused recording again.
    const usable = photo && /^image\/(jpeg|png|webp)$/.test(photo.mimetype) ? photo : undefined;
    const located = dto.lat !== undefined && dto.lng !== undefined;
    return this.assistant.fileOffline({
      id: dto.id,
      audio: audio.buffer,
      photo: usable && { mime: usable.mimetype, data: usable.buffer },
      phone: dto.phone,
      geo: located ? { lat: dto.lat!, lng: dto.lng!, accuracy: dto.accuracy ?? null, source: 'gps' } : undefined,
      recordedAt: dto.recordedAt,
    });
  }

  @Post('conversations/:id/location')
  location(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LocationDto) {
    return this.assistant.addLocation(id, { lat: dto.lat, lng: dto.lng, accuracy: dto.accuracy ?? null, source: dto.source ?? 'gps' });
  }

  /** Where to open the map: a spoken place, such as "Malviya Nagar, Jaipur". */
  @Get('places')
  async place(@Query('q') q?: string) {
    if (!q || q.length > 200) throw new BadRequestException('Send a place as ?q=');
    return { place: await this.assistant.findPlace(q) };
  }

  /** The photo an official added when marking a complaint fixed. Open to anyone with the complaint number. */
  @Get('proof/:reference')
  async proof(@Param('reference') reference: string) {
    if (!/^SUN-\d{6}$/i.test(reference)) throw new BadRequestException('Not a complaint number');
    const proof = await this.assistant.proofOf(reference);
    return new StreamableFile(proof.data, { type: proof.mime });
  }

  @Get('conversations/:id')
  resume(@Param('id', ParseUUIDPipe) id: string) {
    return this.assistant.resume(id);
  }
}
