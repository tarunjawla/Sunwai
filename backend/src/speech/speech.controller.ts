import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PER_IP, rateLimit } from '../common/rate-limit.js';
import { retryOnce } from '../common/retry.js';
import { SarvamService } from './sarvam.service.js';
import { DOMAIN } from '../assistant/domain.js';

class SpeakDto {
  @IsString()
  @MaxLength(2500)
  text: string;

  @IsOptional()
  @IsString()
  languageCode?: string;
}

/** REST fallbacks for when streaming isn't available (e.g. flaky venue Wi-Fi). */
@UseGuards(rateLimit(PER_IP))
@Controller('speech')
export class SpeechController {
  constructor(private readonly sarvam: SarvamService) {}

  @Post('transcribe')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async transcribe(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Send the recording as multipart field "file"');
    return retryOnce(() =>
      this.sarvam.transcribe(file.buffer, file.originalname || 'audio.webm', 'codemix', DOMAIN.keyterms),
    );
  }

  private fillers?: Promise<string[]>;

  /** Short "one second…" clips, synthesized once and cached for the life of the server. */
  @Get('fillers')
  async getFillers() {
    this.fillers ??= Promise.all(
      DOMAIN.fillers.map(async (t) => (await this.sarvam.synthesize(t)).toString('base64')),
    ).catch((err: unknown) => {
      this.fillers = undefined; // retry on the next request
      throw err;
    });
    return { clips: await this.fillers, mimeType: this.sarvam.ttsMimeType };
  }

  @Post('speak')
  async speak(@Body() dto: SpeakDto) {
    const wav = await this.sarvam.synthesize(dto.text, dto.languageCode);
    return { audioBase64: wav.toString('base64'), mimeType: this.sarvam.ttsMimeType };
  }
}
