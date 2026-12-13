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
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsIn, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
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
