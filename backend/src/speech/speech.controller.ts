import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PER_IP, rateLimit } from '../common/rate-limit.js';
import { retryOnce } from '../common/retry.js';
import { SarvamService } from './sarvam.service.js';
import { DOMAIN } from '../assistant/domain.js';
import { withoutLeak } from './hint-leak.js';
import { codeOf, langOf } from '../assistant/wording/index.js';

class TranscribeDto {
  /** "transcribe" gives a second, independent reading, used to double-check phone numbers. */
  @IsOptional()
  @IsIn(['codemix', 'transcribe'])
  mode?: 'codemix' | 'transcribe';

  /** The conversation's language, such as "kn-IN". Left out, it is detected from the recording. */
  @IsOptional()
  @IsString()
  @MaxLength(10)
  lang?: string;
}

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
  async transcribe(@UploadedFile() file?: Express.Multer.File, @Body() dto: TranscribeDto = {}) {
    if (!file) throw new BadRequestException('Send the recording as multipart field "file"');
    const result = await retryOnce(() =>
      this.sarvam.hear(file.buffer, file.originalname || 'audio.webm', dto.mode ?? 'codemix', DOMAIN.keyterms, dto.lang),
    );
    return { ...result, transcript: withoutLeak(result.transcript, DOMAIN.keyterms) };
  }

  @Post('speak')
  async speak(@Body() dto: SpeakDto) {
    // Only a language the voice speaks is passed on; anything else is spoken as Hindi.
    const wav = await this.sarvam.synthesize(dto.text, codeOf(langOf(dto.languageCode)));
    return { audioBase64: wav.toString('base64'), mimeType: this.sarvam.ttsMimeType };
  }
}
