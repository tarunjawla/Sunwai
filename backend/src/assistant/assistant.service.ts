import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Conversation } from './conversation.model.js';
import { LlmService, type TurnResult } from './llm.service.js';
import { SAY_AGAIN, checkTurn, langOf } from './filing-checks.js';
import { retryOnce } from '../common/retry.js';
import { SarvamService } from '../speech/sarvam.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import type { DomainFields } from './domain.js';

export interface TurnResponse {
  conversationId: string;
  stage: Conversation['stage'];
  fields: Partial<DomainFields>;
  reply: string;
  replyLanguage: string;
  /** Base64 audio clips, one per sentence; play them in order. */
  audio: string[];
  audioMimeType: string;
  ticket: { id: string; reference: string } | null;
  timings: { llmMs: number; ttsMs: number };
}

/** One spoken turn: user text -> Claude -> spoken reply, plus ticket creation on confirm. */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    @InjectModel(Conversation) private readonly conversations: typeof Conversation,
    private readonly llm: LlmService,
    private readonly sarvam: SarvamService,
    private readonly tickets: TicketsService,
  ) {}

  async turn(conversationId: string | undefined, text: string, speak = true): Promise<TurnResponse> {
    const convo = conversationId
      ? await this.conversations.findByPk(conversationId)
      : await this.conversations.create({});
    if (!convo) throw new NotFoundException('Conversation not found');

    const t0 = Date.now();
    const stageBefore = convo.stage;
    const result = checkTurn(convo, await this.understand(convo, text));
    const llmMs = Date.now() - t0;

    convo.turns = [...convo.turns, { role: 'user', text }, { role: 'assistant', text: result.reply }];
    convo.fields = result.fields;
    convo.stage = result.stage;
    convo.language = result.reply_language;

    let ticket: TurnResponse['ticket'] = null;
    if (stageBefore === 'confirming' && result.stage === 'confirmed') {
      // Someone can report a second problem in the same conversation. Saying yes
      // twice to the same one must not file it twice.
      const filed = convo.ticketId ? await this.tickets.get(convo.ticketId) : null;
      const saved =
        filed && sameComplaint(filed.fields, result.fields)
          ? filed
          : await this.tickets.create(result.fields, result.reply_language, convo.id);
      convo.ticketId = saved.id;
      ticket = { id: saved.id, reference: saved.reference };
    }
    await convo.save();

    // Numbers are spelled out in code, not by the LLM, which can miscount repeated
    // digits ("1 1 1" vs "1 1"). The read-back must match exactly what was saved.
    let reply = result.reply.replace(
      /\{phone\}/g,
      spokenDigits(result.fields.phone ?? '', result.reply_language),
    );
    // Speak the reference number so the user can note it down.
    if (ticket) reply += ` ${spokenReference(ticket.reference, result.reply_language)}`;

    const t1 = Date.now();
    let audio: string[] = [];
    if (speak) {
      try {
        const clips = await this.sarvam.synthesizeSentences(reply, result.reply_language);
        audio = clips.map((c) => c.toString('base64'));
      } catch (err) {
        // The text reply is still useful on screen if TTS fails.
        this.logger.warn(`TTS failed: ${(err as Error).message}`);
      }
    }

    return {
      conversationId: convo.id,
      stage: convo.stage,
      fields: convo.fields,
      reply,
      replyLanguage: result.reply_language,
      audio,
      audioMimeType: this.sarvam.ttsMimeType,
      ticket,
      timings: { llmMs, ttsMs: Date.now() - t1 },
    };
  }

  /** Asks the AI what was meant. If it fails twice, asks the user to repeat and changes nothing else. */
  private async understand(convo: Conversation, text: string): Promise<TurnResult> {
    try {
      return await retryOnce(() =>
        this.llm.runTurn(convo.turns, convo.fields, convo.stage, text, convo.language),
      );
    } catch (err) {
      if (err instanceof ServiceUnavailableException) throw err; // no key: a setup problem, say so
      this.logger.error(`AI failed twice: ${(err as Error).message}`);
      const lang = langOf(convo.language);
      return {
        fields: convo.fields as DomainFields,
        stage: convo.stage,
        reply: SAY_AGAIN[lang],
        reply_language: lang === 'en' ? 'en-IN' : 'hi-IN',
      };
    }
  }
}

function sameComplaint(a: DomainFields, b: DomainFields): boolean {
  return (['category', 'description', 'location', 'city', 'phone'] as const).every((k) => a[k] === b[k]);
}

const DIGIT_WORDS: Record<'hi' | 'en', string[]> = {
  hi: ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ'],
  en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
};

/** "9811122233" -> "नौ आठ एक एक एक, दो दो दो तीन तीन" (two groups of five, as Indians say mobiles). */
export function spokenDigits(digits: string, language: string): string {
  const words = DIGIT_WORDS[language.startsWith('en') ? 'en' : 'hi'];
  const spoken = digits.replace(/\D/g, '').split('').map((d) => words[Number(d)]);
  if (spoken.length !== 10) return spoken.join(' ');
  return `${spoken.slice(0, 5).join(' ')}, ${spoken.slice(5).join(' ')}`;
}

function spokenReference(reference: string, language: string): string {
  const spaced = reference.replace('-', ' ').split('').join(' ').replace(/\s+/g, ' ');
  return language.startsWith('en')
    ? `Your reference number is ${spaced}.`
    : `आपका reference number है ${spaced}.`;
}
