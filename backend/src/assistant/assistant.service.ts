import { Injectable, Logger, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { Conversation, type Turn } from './conversation.model.js';
import { TurnReceipt } from './turn-receipt.model.js';
import { LlmService, type TurnResult } from './llm.service.js';
import { SAY_AGAIN, askNumberAgain, checkTurn, langOf, numbersDisagree } from './filing-checks.js';
import { QueuePerKey } from '../common/queue-per-key.js';
import { retryOnce } from '../common/retry.js';
import { SarvamService, splitSentences } from '../speech/sarvam.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { departmentOf, type Department, type FiledFields, type Geo } from './departments.js';
import {
  CONFIRMED,
  REOPENED,
  verdictOn,
  languageOfText,
  notFoundReply,
  spokenReference,
  STATUS_ASK,
  statusQuery,
  statusReply,
  waitingForNumber,
  type FoundTicket,
  type StatusAnswer,
} from './status-lookup.js';
import { DOMAIN, FieldsSchema, type DomainFields } from './domain.js';
import { offlineFields } from './offline-filing.js';
import { withoutLeak } from '../speech/hint-leak.js';
import { Geocoder } from '../geo/geocoder.service.js';
import { FILED, isPlainYes } from './quick-yes.js';
import { locationReply, locationRequest, type LocationRequest } from './location-request.js';

export interface TurnResponse {
  conversationId: string;
  stage: Conversation['stage'];
  fields: Partial<DomainFields>;
  reply: string;
  replyLanguage: string;
  /** Base64 audio clips, one per sentence; play them in order. */
  audio: string[];
  audioMimeType: string;
  /** With `firstVoiceOnly`: the reply's later sentences, for the app to voice while the first one plays. */
  laterSentences?: string[];
  /** `others`: earlier complaints about the same spot that this one joined. */
  ticket: { id: string; reference: string; others?: number } | null;
  /** Who usually handles this, once everything needed to tell is known. */
  department: Department | null;
  /** The answer to "what happened to my complaint?", for the screen. */
  lookup?: StatusAnswer | null;
  /** Something only the app can do: take the phone's location, or open the map. */
  action?: LocationRequest | null;
  timings: { llmMs: number; ttsMs: number };
}

/** A recording made with no connection, with whatever else the phone had. */
export interface OfflineRecording {
  /** Chosen by the phone, so sending the same recording twice files one complaint. */
  id: string;
  audio: Buffer;
  photo?: { mime: string; data: Buffer };
  phone?: string;
  geo?: Geo;
  recordedAt?: string;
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
    private readonly geocoder: Geocoder,
  ) {}

  private readonly queue = new QueuePerKey();

  /**
   * Turns of one conversation run one at a time, so two "yes" messages sent at
   * the same moment can't both file the complaint. Sending a `turnId` again
   * returns the first answer.
   */
  /** `heardAgain`: the same recording transcribed a second way, sent when the caller was asked for their number. */
  /** `firstVoiceOnly`: voice just the first sentence, so the caller hears it sooner; see laterSentences. */
  async turn(
    conversationId: string | undefined,
    text: string,
    speak = true,
    turnId?: string,
    heardAgain?: string,
    firstVoiceOnly = false,
  ): Promise<TurnResponse> {
    const answer = await this.queue.run(conversationId ?? turnId ?? randomUUID(), async () => {
      const receipt = turnId ? await this.receipts.findByPk(turnId) : null;
      return receipt ? (receipt.answer as Answer) : this.handle(conversationId, text, turnId, heardAgain);
    });

    const started = Date.now();
    const [first, ...later] = firstVoiceOnly ? splitSentences(answer.reply) : [answer.reply];
    const audio = speak ? await this.speak(first ?? '', answer.replyLanguage) : [];
    return {
      ...answer,
      audio,
      ...(firstVoiceOnly && speak && { laterSentences: later }),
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

  private async handle(conversationId: string | undefined, text: string, turnId?: string, heardAgain?: string): Promise<Answer> {
    const convo = conversationId
      ? await this.conversations.findByPk(conversationId)
      : await this.conversations.create({});
    if (!convo) throw new NotFoundException('Conversation not found');

    const wants = convo.stage === 'cancelled' ? null : locationRequest(text);
    if (wants) {
      const lang = convo.language ? langOf(convo.language) : languageOfText(text);
      return this.answerInCode(convo, text, locationReply(wants, lang), lang === 'en' ? 'en-IN' : 'hi-IN', turnId, wants);
    }

    const status = await this.answerStatus(convo, text, turnId);
    if (status) return status;

    if (numbersDisagree(text, heardAgain)) {
      this.logger.warn('The two readings of a phone number differ: asking again');
      return this.answerInCode(convo, text, askNumberAgain(convo.language), convo.language ?? 'hi-IN', turnId);
    }

    const started = Date.now();
    // A plain yes to the read-back is filed by code; checkTurn still verifies everything.
    const quickYes = convo.stage === 'confirming' && isPlainYes(text);
    const result = checkTurn(convo, quickYes ? this.yes(convo) : await this.understand(convo, text));
    const llmMs = Date.now() - started;
    // The AI never sees or returns the phone's location, so it is carried over here.
    const kept = convo.fields as FiledFields;
    const out = result.fields as FiledFields;
    if (kept.geo) out.geo = kept.geo;
    if (kept.photo_check) {
      out.photo_check = kept.photo_check;
      // Danger seen in the photo outranks what the AI guessed from words.
      if (kept.photo_check.danger) out.urgency = 'high';
    }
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
        if (ticket.others) reply += ` ${spokenOthers(ticket.others, result.reply_language)}`;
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

  /** "What happened to my complaint?": looked up and worded in code, with no AI. Null if the turn is about something else. */
  private async answerStatus(convo: Conversation, text: string, turnId?: string): Promise<Answer | null> {
    const lastTurn = convo.turns.at(-1);
    const lastReply = lastTurn?.role === 'assistant' ? lastTurn.text : undefined;
    const lang = convo.language ? langOf(convo.language) : languageOfText(text);
    let reply = STATUS_ASK[lang];
    let lookup: StatusAnswer | null = null;

    // Straight after "is it really fixed?"
    const verdict = verdictOn(lastReply, text);
    const waiting = waitingForNumber(lastReply);
    const free = !convo.fields.description || convo.stage === 'confirmed' || convo.stage === 'cancelled';
    const query = verdict ? null : statusQuery(text, { awaiting: waiting.awaiting, free });
    if (!verdict && !query) return null;

    if (verdict) {
      try {
        if (verdict.fixed) await this.tickets.confirmedByCitizen(verdict.reference);
        else await this.tickets.reopenByCitizen(verdict.reference);
        reply = (verdict.fixed ? CONFIRMED : REOPENED)[lang];
      } catch {
        reply = notFoundReply(1, lang);
      }
    } else if (query !== 'ask' && query) {
      const found = 'nothing' in query ? [] : await this.tickets.findForStatus(query);
      if (found.length) ({ reply, lookup } = statusReply(found as FoundTicket[], 'phone' in query, lang));
      else reply = notFoundReply(waiting.misses, lang);
    }
    const language = lang === 'en' ? 'en-IN' : 'hi-IN';
    return this.conversations.sequelize!.transaction(async (transaction) => {
      await convo.update(
        { turns: [...convo.turns, { role: 'user', text }, { role: 'assistant', text: reply }], language },
        { transaction },
      );
      const answer: Answer = {
        conversationId: convo.id,
        stage: convo.stage,
        fields: convo.fields,
        reply,
        replyLanguage: language,
        ticket: null,
        department: null,
        lookup,
        timings: { llmMs: 0, ttsMs: 0 },
      };
      if (turnId) await this.receipts.create({ turnId, answer }, { transaction });
      return answer;
    });
  }

  /**
   * A photo of the problem, from the phone's camera. The AI checks it against
   * what was said: a mismatch is shown to the caller, and visible danger marks
   * the complaint as dangerous. The photo is kept even if the check fails.
   */
  async addPhoto(conversationId: string, mime: string, data: Buffer) {
    const convo = await this.recent(conversationId);
    await this.tickets.savePhoto(convo.id, convo.ticketId, mime, data);
    const check = await this.llm.checkPhoto(data, mime, convo.fields);
    if (check) {
      // In the same queue as spoken turns, so neither overwrites the other's details.
      await this.queue.run(conversationId, async () => {
        const now = await this.recent(conversationId);
        const fields = { ...now.fields, photo_check: check, ...(check.danger && { urgency: 'high' as const }) };
        await now.update({ fields: fields as FiledFields });
        if (now.ticketId) await this.tickets.setPhotoCheck(now.ticketId, check);
      });
    }
    return { ok: true, check };
  }

  /**
   * The phone's location, from GPS or a pin the caller dragged. The map's address
   * is looked up and fills the PIN code and city if the caller hasn't said them.
   */
  async addLocation(conversationId: string, geo: Geo) {
    await this.recent(conversationId);
    const address = await this.geocoder.reverse(geo.lat, geo.lng);
    return this.queue.run(conversationId, async () => {
      const convo = await this.recent(conversationId);
      const filled: Partial<DomainFields> = {};
      if (address?.postcode && !convo.fields.pincode) filled.pincode = address.postcode;
      if (address?.city && !convo.fields.city) filled.city = address.city;
      // "Use my location" with no place said yet: the map's road and area become the place.
      const near = [address?.road, address?.area].filter(Boolean).join(', ');
      if (near && !convo.fields.location) filled.location = near;
      const details = { geo: { ...geo, address }, ...filled };
      await convo.update({ fields: { ...convo.fields, ...details } as FiledFields });
      if (convo.ticketId) await this.tickets.addDetails(convo.ticketId, details);
      return { ok: true, address, filled };
    });
  }

  proofOf(reference: string) {
    return this.tickets.proofOf(reference.toUpperCase());
  }

  /**
   * Files a complaint recorded where the phone had no connection. There is nobody
   * to ask and no read-back, so it is filed from the one recording and marked as
   * offline. Any failure throws before anything is filed: the phone keeps the
   * recording and sends it again, and a repeat of one already filed returns it.
   */
  async fileOffline(recording: OfflineRecording) {
    return this.queue.run(recording.id, async () => {
      const before = await this.conversations.findByPk(recording.id);
      if (before?.ticketId) return this.offlineAnswer(await this.tickets.get(before.ticketId), 0);

      const read = await retryOnce(() => this.sarvam.transcribe(recording.audio, 'offline.wav', 'codemix', DOMAIN.keyterms));
      const heard = withoutLeak(read.transcript, DOMAIN.keyterms).trim();
      if (!heard) throw new UnprocessableEntityException('Nothing could be heard in the recording');

      const { geo } = recording;
      const [understood, address] = await Promise.all([
        retryOnce(() => this.llm.understandRecording(heard)),
        geo ? this.geocoder.reverse(geo.lat, geo.lng) : null,
      ]);
      const fields = offlineFields(understood.fields, { heard, phone: recording.phone, geo, address, recordedAt: recording.recordedAt });

      // Before filing, so the complaint is created with its photo.
      const { photo } = recording;
      if (photo) await this.tickets.savePhoto(recording.id, null, photo.mime, photo.data);

      const { made, others } = await this.conversations.sequelize!.transaction(async (transaction) => {
        const made = await this.tickets.create(fields, understood.reply_language, recording.id, transaction);
        const conversation = { turns: [{ role: 'user' as const, text: heard }], fields, stage: 'confirmed' as const, language: understood.reply_language, ticketId: made.id };
        if (before) await before.update(conversation, { transaction });
        else await this.conversations.create({ id: recording.id, ...conversation }, { transaction });
        const first = made.fields.groupOf;
        return { made, others: first ? (await this.tickets.groupSize(first, transaction)) - 1 : 0 };
      });
      this.logger.log(`Filed ${made.reference} from an offline recording`);
      // The phone is waiting for its number; what the photo shows can follow.
      if (photo) void this.checkOfflinePhoto(made.id, photo, fields);
      return this.offlineAnswer(made, others);
    });
  }

  private offlineAnswer(ticket: { id: string; reference: string; fields: FiledFields }, others: number) {
    const { offline, description, location, city, phone } = ticket.fields;
    return {
      ticket: { id: ticket.id, reference: ticket.reference, others },
      heard: offline?.heard ?? '',
      fields: { description, location, city, phone },
      department: departmentOf(ticket.fields),
    };
  }

  private async checkOfflinePhoto(ticketId: string, photo: { mime: string; data: Buffer }, fields: FiledFields) {
    try {
      const check = await this.llm.checkPhoto(photo.data, photo.mime, fields);
      if (check) await this.tickets.setPhotoCheck(ticketId, check);
    } catch (err) {
      this.logger.warn(`Photo check for an offline complaint failed: ${(err as Error).message}`);
    }
  }

  /** A reply worded by code, with no AI, optionally asking the app to act. The turn is saved; nothing else changes. */
  private answerInCode(convo: Conversation, text: string, reply: string, language: string, turnId?: string, action?: LocationRequest): Promise<Answer> {
    return this.conversations.sequelize!.transaction(async (transaction) => {
      await convo.update({ turns: [...convo.turns, { role: 'user', text }, { role: 'assistant', text: reply }], language }, { transaction });
      const answer: Answer = {
        conversationId: convo.id,
        stage: convo.stage,
        fields: convo.fields,
        reply,
        replyLanguage: language,
        ticket: null,
        department: null,
        action: action ?? null,
        timings: { llmMs: 0, ttsMs: 0 },
      };
      if (turnId) await this.receipts.create({ turnId, answer }, { transaction });
      return answer;
    });
  }

  /** Where a spoken place is, to open the map there. */
  findPlace(query: string) {
    return this.geocoder.search(query);
  }

  private async recent(conversationId: string) {
    const convo = await this.conversations.findByPk(conversationId);
    if (!convo || Date.now() - convo.updatedAt.getTime() > RESUME_WITHIN_MS) {
      throw new NotFoundException('Conversation not found');
    }
    return convo;
  }

  /**
   * Someone can report a second problem in the same conversation, which gets its
   * own ticket. Saying yes twice to the same one returns the ticket it already has.
   */
  private async file(convo: Conversation, result: TurnResult, transaction: Transaction) {
    const filed = convo.ticketId ? await this.tickets.get(convo.ticketId) : null;
    if (filed && sameComplaint(filed.fields, result.fields)) return { id: filed.id, reference: filed.reference };
    const made = await this.tickets.create(result.fields, result.reply_language, convo.id, transaction);
    const first = made.fields.groupOf;
    const others = first ? (await this.tickets.groupSize(first, transaction)) - 1 : 0;
    return { id: made.id, reference: made.reference, others };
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

  /** The turn the AI would give for a plain yes, without asking it. */
  private yes(convo: Conversation): TurnResult {
    const lang = langOf(convo.language);
    return { fields: convo.fields as DomainFields, stage: 'confirmed', reply: FILED[lang], reply_language: lang === 'en' ? 'en-IN' : 'hi-IN' };
  }

  /** Asks the AI what was meant. If it fails twice, asks the user to repeat and changes nothing else. */
  private async understand(convo: Conversation, text: string): Promise<TurnResult> {
    try {
      return await retryOnce(() =>
        this.llm.runTurn(convo.turns, spokenFields(convo.fields), convo.stage, text, convo.language),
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

/** The AI gets only the details it fills in, not coordinates or photo checks. */
function spokenFields(fields: Partial<FiledFields>): Partial<DomainFields> {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => key in FieldsSchema.shape)) as Partial<DomainFields>;
}

/** Said after filing when the complaint joined others about the same spot. Nothing is promised beyond what the dashboard shows. */
function spokenOthers(others: number, language: string): string {
  return language.startsWith('en')
    ? `${others === 1 ? 'One other person has' : `${others} other people have`} already reported this spot. Your complaint is grouped with theirs, so officials can see how many people it affects.`
    : `इसी जगह के लिए पहले से ${others === 1 ? 'एक व्यक्ति शिकायत कर चुका है' : `${others} लोग शिकायत कर चुके हैं`}। आपकी शिकायत उनके साथ जोड़ दी गई है, ताकि अधिकारियों को दिखे कि कितने लोग परेशान हैं।`;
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

