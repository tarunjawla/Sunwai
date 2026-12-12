import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { Conversation, type Turn } from './conversation.model.js';
import { TurnReceipt } from './turn-receipt.model.js';
import { LlmService, type TurnResult } from './llm.service.js';
import { SAY_AGAIN, checkTurn, langOf } from './filing-checks.js';
import { QueuePerKey } from '../common/queue-per-key.js';
import { retryOnce } from '../common/retry.js';
import { SarvamService } from '../speech/sarvam.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { departmentOf, type Department } from './departments.js';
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
  /** Who usually handles this, once everything needed to tell is known. */
  department: Department | null;
  timings: { llmMs: number; ttsMs: number };
}

/** What a saved turn keeps: everything but the audio. */
type Answer = Omit<TurnResponse, 'audio' | 'audioMimeType'>;

/** After this long, a refreshed page starts afresh: someone else may be using the phone or kiosk. */
const RESUME_WITHIN_MS = 30 * 60_000;

/** One spoken turn: user text -> Claude -> spoken reply, plus ticket creation on confirm. */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    @InjectModel(Conversation) private readonly conversations: typeof Conversation,
    @InjectModel(TurnReceipt) private readonly receipts: typeof TurnReceipt,
    private readonly llm: LlmService,
    private readonly sarvam: SarvamService,
    private readonly tickets: TicketsService,
  ) {}

  private readonly queue = new QueuePerKey();

  /**
   * Turns of one conversation run one at a time, so two "yes" messages sent at
   * the same moment can't both file the complaint. Sending a `turnId` again
   * returns the first answer.
   */
  async turn(conversationId: string | undefined, text: string, speak = true, turnId?: string): Promise<TurnResponse> {
    const answer = await this.queue.run(conversationId ?? turnId ?? randomUUID(), async () => {
      const receipt = turnId ? await this.receipts.findByPk(turnId) : null;
      return receipt ? (receipt.answer as Answer) : this.handle(conversationId, text, turnId);
    });

    const started = Date.now();
    const audio = speak ? await this.speak(answer.reply, answer.replyLanguage) : [];
    return {
      ...answer,
      audio,
      audioMimeType: this.sarvam.ttsMimeType,
      timings: { ...answer.timings, ttsMs: Date.now() - started },
    };
  }

  /** The conversation so far, for a page that was refreshed or closed by accident. */
  async resume(conversationId: string) {
    const convo = await this.conversations.findByPk(conversationId);
    if (!convo || Date.now() - convo.updatedAt.getTime() > RESUME_WITHIN_MS) {
      throw new NotFoundException('Conversation not found');
    }
    const filed = convo.ticketId ? await this.tickets.get(convo.ticketId) : null;
    const lang = convo.language ?? 'hi-IN';
    return {
      conversationId: convo.id,
      stage: convo.stage,
      fields: convo.fields,
      replyLanguage: lang,
      turns: convo.turns.map((t): Turn => ({ ...t, text: withPhone(t.text, convo.fields.phone, lang) })),
      ticket: filed && { id: filed.id, reference: filed.reference },
      department: filed ? departmentOf(filed.fields) : settledDepartment(convo.stage, convo.fields),
    };
  }

  private async handle(conversationId: string | undefined, text: string, turnId?: string): Promise<Answer> {
    const convo = conversationId
      ? await this.conversations.findByPk(conversationId)
      : await this.conversations.create({});
    if (!convo) throw new NotFoundException('Conversation not found');

    const started = Date.now();
    const result = checkTurn(convo, await this.understand(convo, text));
    const llmMs = Date.now() - started;
    const agreed = convo.stage === 'confirming' && result.stage === 'confirmed';

    // All or nothing: a crash halfway can't leave a complaint filed that the
    // conversation doesn't know about, which the caller would then file again.
    return this.conversations.sequelize!.transaction(async (transaction) => {
      const ticket = agreed ? await this.file(convo, result, transaction) : null;
      await convo.update(
        {
          turns: [...convo.turns, { role: 'user', text }, { role: 'assistant', text: result.reply }],
          fields: result.fields,
          stage: result.stage,
          language: result.reply_language,
          ...(ticket && { ticketId: ticket.id }),
        },
        { transaction },
      );

      const department = settledDepartment(result.stage, result.fields);
      let reply = withPhone(result.reply, result.fields.phone, result.reply_language);
      // Speak the reference number so the user can note it down.
      if (ticket) {
        if (department && department.key !== 'undecided') reply += ` ${spokenDepartment(department, result.reply_language)}`;
        reply += ` ${spokenReference(ticket.reference, result.reply_language)}`;
      }

      const answer: Answer = {
        conversationId: convo.id,
        stage: result.stage,
        fields: result.fields,
        reply,
        replyLanguage: result.reply_language,
        ticket,
        department,
        timings: { llmMs, ttsMs: 0 },
      };
      if (turnId) await this.receipts.create({ turnId, answer }, { transaction });
      return answer;
    });
  }

  /**
   * Someone can report a second problem in the same conversation, which gets its
   * own ticket. Saying yes twice to the same one returns the ticket it already has.
   */
  private async file(convo: Conversation, result: TurnResult, transaction: Transaction) {
    const filed = convo.ticketId ? await this.tickets.get(convo.ticketId) : null;
    const { id, reference } =
      filed && sameComplaint(filed.fields, result.fields)
        ? filed
        : await this.tickets.create(result.fields, result.reply_language, convo.id, transaction);
    return { id, reference };
  }

  private async speak(reply: string, language: string): Promise<string[]> {
    try {
      const clips = await this.sarvam.synthesizeSentences(reply, language);
      return clips.map((c) => c.toString('base64'));
    } catch (err) {
      // The text reply is still useful on screen if TTS fails.
      this.logger.warn(`TTS failed: ${(err as Error).message}`);
      return [];
    }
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

/**
 * Numbers are spelled out in code, not by the LLM, which can miscount repeated
 * digits ("1 1 1" vs "1 1"). The read-back must match exactly what was saved.
 */
function withPhone(reply: string, phone: string | null | undefined, language: string): string {
  return reply.replace(/\{phone\}/g, spokenDigits(phone ?? '', language));
}

function settledDepartment(stage: Conversation['stage'], fields: Partial<DomainFields>): Department | null {
  return stage === 'confirming' || stage === 'confirmed' ? departmentOf(fields) : null;
}

/** "Usually": who owns a road can differ, and nothing has been sent to them. */
function spokenDepartment(department: Department, language: string): string {
  return language.startsWith('en')
    ? `This is usually handled by ${department.en.replace(/ \(.*\)/, '')}.`
    : `इसकी ज़िम्मेदारी आमतौर पर ${department.hi} की होती है।`;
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
