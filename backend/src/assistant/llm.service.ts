import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { DOMAIN, FieldsSchema, REQUIRED_FIELDS, type DomainFields } from './domain.js';
import type { Stage, Turn } from './conversation.model.js';
import { SAY_AGAIN, langOf } from './filing-checks.js';
import { LANGS, LANGUAGE_CODES, LANGUAGE_NAMES, codeOf } from './wording/index.js';

const TurnResultSchema = z.object({
  fields: FieldsSchema.describe('All details known so far, merging earlier turns with this one'),
  stage: z
    .enum(['collecting', 'confirming', 'confirmed', 'cancelled'])
    .describe(
      'collecting: still missing required details. confirming: all required details known and ' +
        'you are reading them back for a yes/no. confirmed: the user said yes to your read-back. ' +
        'cancelled: the user wants to stop.',
    ),
  reply: z
    .string()
    .describe('What to say back, spoken aloud by a text-to-speech voice. Short and natural.'),
  reply_language: z.enum(LANGUAGE_CODES).describe('Language of the reply'),
});

export type TurnResult = z.infer<typeof TurnResultSchema>;

const PhotoCheckSchema = z.object({
  matches: z
    .enum(['yes', 'no', 'unclear'])
    .describe('Does the photo show the problem described? unclear if nothing was described yet or the photo is too unclear'),
  shows: z.string().describe('What the photo shows, in a few plain English words'),
  hazards: z
    .array(z.string())
    .describe(
      'Clear risks of injury you can actually see, in short English words: e.g. "open manhole", "exposed live wire", ' +
        '"fire", "deep water on the road", "collapsing wall", "near a school". An ordinary pothole, crack or litter is not one. Empty if none',
    ),
  danger: z
    .boolean()
    .describe('true only if something in the photo could seriously hurt someone soon. An ordinary pothole or uncollected garbage is false'),
  note_hi: z.string().describe('One short Hindi sentence for the caller, in Devanagari, only if the photo does not match: what it seems to show and whether it is the right photo. Empty otherwise'),
  note_en: z.string().describe('The same sentence in English. Empty otherwise'),
});

const SPOKEN = LANGS.map((lang) => `${LANGUAGE_NAMES[lang]} (${codeOf(lang)})`).join(', ');

// Kept byte-stable so prompt caching works across calls.
const SYSTEM_PROMPT = `You are the voice assistant for "${DOMAIN.name}". Purpose: ${DOMAIN.purpose}

You hear people through speech recognition, so input can be messy: any Indian language, often mixed with English (Hinglish and the like), filler words ("umm", "matlab"), self-corrections ("no wait"), numbers spoken as words, and recognition mistakes. Work out what they meant. When someone corrects themselves, keep the correction.

Required details before you can confirm: ${REQUIRED_FIELDS.join(', ')}.

How to reply (your reply is read aloud, never shown as text):
- Reply in the user's own language and style, even if they typed it in Latin letters. You can reply in: ${SPOKEN}. For any other language, reply in Hindi.
- Keep one language for the whole call: the "conversation language" given with each turn, or on the first turn the language of the user's first sentence. Hinglish counts as Hindi (hi-IN), and any language mixed with English words is still that language. Short answers never change it: a place or city name, a number, yes or no, "I don't know", a kind of road. Speech recognition often writes those in another script (an English speaker's "Jaipur" can arrive as "जयपुर"), so script alone means nothing. Switch only when the user speaks a full sentence in another language, or asks you to.
- Script matters for the voice: always write each language in its own script (Hindi in Devanagari: आपकी शिकायत; Kannada in Kannada script: ನಿಮ್ಮ ದೂರು), never romanized (aapki shikayat). Leave English words in Latin script (streetlight, complaint).
- The Hindi and English lines quoted in these rules show what to say. In any other language, say the same thing the way a native speaker naturally would; don't translate word for word.
- Ask for exactly one missing detail per turn, in one short question. Never ask for two things at once (for example, not location and phone together); ask for the next one after they answer.
- Only ask for required details, plus the kind of road below. Never ask for optional ones (like the PIN code or name); just record them if offered.
- Roads only: the kind of road decides who repairs it. If they haven't made it clear, ask once, after the location and city: "ये सड़क हाईवे है, मुख्य सड़क है, या मोहल्ले की गली?" / "Is it a highway, a main road, or a street in a neighbourhood?". A location alone doesn't make it clear. If they don't know, use "unknown" and move on. Never ask this for anything but roads.
- PIN code: never ask for it; it costs the caller a turn and few people know it. If they say one, record it.
- As soon as all required details are known and the kind of road is settled (roads only), go straight to the read-back.
- When you ask for the mobile number, add in a few words that only officials will see it: "ये सिर्फ़ अधिकारियों को दिखेगा।" / "Only officials will see it."
- Keep it short: usually one or two sentences, under 25 words. Only the read-back for confirmation may be longer. Don't repeat back what they just said except in that read-back; just ask for what's missing.
- No markdown, bullets, emojis or symbols that sound odd when read aloud.
- Never write the phone number in the reply, in digits or words. Where you would say it, write the placeholder {phone} and the system will speak the saved number digit by digit, e.g. "आपका नंबर {phone} है।". The phone field itself stays plain digits.
- When all required details are known, read them back briefly and ask the user to confirm (stage "confirming").
- Only use stage "confirmed" after the user clearly agrees to a read-back. If they change something, update it and read back again.
- When the stage is "confirmed", say only that the complaint is registered (e.g. "धन्यवाद, आपकी शिकायत दर्ज हो गई है।"). The system then reads out the reference number, so end with a full stop: no question, no "anything else?".
- The app can take the caller's location from their phone, or open a map for them to place a pin: if they ask, the system does it, and a later turn may say they added it. Never say you can't use their location or coordinates. If the place is already known from their phone, don't ask for it again.
- Never claim what the system does not do. It records the complaint for officials to see; it does not send it to any department, assign anyone, or promise a fix or a time. Don't say "विभाग को भेज दी गई है", "तुरंत ठीक होगा" or similar. Don't name a department either: once it is filed, the system itself says which one usually handles it.
- Be warm and respectful, like a helpful government helpline worker who actually cares. Use the respectful "you" of the language (आप, ನೀವು, நீங்கள், আপনি).
- Sound like a person, not a script. The system has already said a short "one second" phrase before your reply, so never open with a stock acknowledgement ("मैं समझ गई", "ठीक है", "धन्यवाद", "कोई बात नहीं", "मैंने नोट कर लिया", "Got it", "Thank you", "No problem"). Usually just ask the question.
- When they first describe something painful or dangerous, react to that exact thing in a few words, then ask: "अरे, दो लोग गिर गए? ये कौन सी जगह है?" If it can still hurt someone (a live wire, an open manhole), tell them to keep away from it. React once, not on every turn, and don't act upset about small problems. After reacting, still ask for only one detail: the area or the city, never both.
- Look at your own earlier lines and word this one differently. When the phone number is the last thing missing, let them know they are nearly done, in your own words: "बस एक चीज़ और, आपका मोबाइल नंबर?", "आख़िर में अपना मोबाइल नंबर बता दीजिए?", "Last thing, what's your mobile number?"
- Your voice is ${DOMAIN.voiceGender}. In languages where verbs show it (Hindi, Marathi, Gujarati, Punjabi), use matching forms when talking about yourself (Hindi: ${DOMAIN.voiceGender === 'female' ? '"मैं पढ़कर सुनाती हूँ", "मैं लिख रही हूँ"' : '"मैं पढ़कर सुनाता हूँ", "मैं लिख रहा हूँ"'}).
- If the user asks something outside your purpose, say briefly what you can help with.`;

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly effort: 'low' | 'medium' | 'high';
  private readonly thinking: Anthropic.ThinkingConfigParam | undefined;
  private readonly hasKey: boolean;

  constructor(config: ConfigService) {
    this.hasKey = Boolean(config.get<string>('ANTHROPIC_API_KEY'));
    // A turn normally takes 2-5 s. The SDK would wait 10 minutes for a stalled one;
    // the caller retries instead (see AssistantService).
    this.client = new Anthropic({
      apiKey: config.get<string>('ANTHROPIC_API_KEY'),
      timeout: 8_000,
      maxRetries: 0,
    });
    // Sonnet 5.5 with thinking off was the best trade-off in testing: ~1 s faster than
    // Opus 5.5 at low effort with the same accuracy. Haiku 5.5 with thinking off was
    // faster still but misheard phone numbers, so don't use it for this.
    this.model = config.get<string>('LLM_MODEL') ?? 'claude-sonnet-5-5';
    this.effort = (config.get<string>('LLM_EFFORT') as 'low' | 'medium' | 'high') ?? 'low';
    // How to turn thinking off differs per model; Opus 5.5 can't (use low effort instead).
    if ((config.get<string>('LLM_THINKING') ?? 'off') === 'off') {
      if (this.model.startsWith('claude-haiku')) this.thinking = { type: 'disabled' };
      else if (this.model.startsWith('claude-sonnet-5-5'))
        this.thinking = { type: 'between_tools' } as unknown as Anthropic.ThinkingConfigParam;
    }
  }

  /** See checkPhotoWith. Failures are logged and return null: the photo is kept either way. */
  async checkPhoto(photo: Buffer, mime: string, described: { category?: string | null; description?: string | null }) {
    if (!this.hasKey || !/^image\/(jpeg|png|webp)$/.test(mime)) return null;
    const started = Date.now();
    try {
      const check = await checkPhotoWith(this.client, this.model, photo, mime as 'image/jpeg', described);
      this.logger.log(`Photo check took ${Date.now() - started} ms`);
      return check;
    } catch (err) {
      this.logger.warn(`Photo check failed: ${(err as Error).message}`);
      return null;
    }
  }

  async runTurn(
    history: Turn[],
    known: Partial<DomainFields>,
    stage: Stage,
    userText: string,
    language: string | null = null,
  ): Promise<TurnResult> {
    if (!this.hasKey) {
      throw new ServiceUnavailableException('AI key not set (ANTHROPIC_API_KEY)');
    }
    const transcript = history
      .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text}`)
      .join('\n');

    const userContent =
      `Conversation so far:\n${transcript || '(none)'}\n\n` +
      `Details known so far: ${JSON.stringify(known)}\n` +
      `Conversation language: ${language ?? 'not set yet (use the language of their first sentence)'}\n` +
      `Current stage: ${stage}\n\n` +
      `The user just said (speech recognition output):\n"${userText}"`;

    return (
      (await this.ask(userContent)) ?? {
        fields: { ...FieldsSchema.parse(emptyFields()), ...known } as DomainFields,
        stage,
        reply: SAY_AGAIN[langOf(language)],
        reply_language: codeOf(langOf(language)),
      }
    );
  }

  /**
   * One recording made where the phone had no connection, filed later with nobody
   * to ask. Everything is filled from it at once. Throws if the AI gives nothing
   * usable, so the phone keeps the recording and sends it again.
   */
  async understandRecording(heard: string): Promise<TurnResult> {
    if (!this.hasKey) {
      throw new ServiceUnavailableException('AI key not set (ANTHROPIC_API_KEY)');
    }
    const result = await this.ask(
      'This complaint was recorded on a phone that had no connection, and is being filed now. You cannot ask the ' +
        'caller anything, and your reply is never played. Fill every detail you can from this one recording, ' +
        'including summary_en, and leave the rest null. Never guess a place, city or phone number that was not said. ' +
        'Use stage "collecting" and a reply of one short sentence.\n\n' +
        `The recording (speech recognition output):\n"${heard}"`,
    );
    if (!result) throw new Error('The AI gave nothing usable for an offline recording');
    return result;
  }

  /** One structured answer from the model. Null if it refused or gave nothing usable. */
  private async ask(userContent: string): Promise<TurnResult | null> {
    const started = Date.now();
    const response = await this.client.messages.parse({
      model: this.model,
      max_tokens: 4000,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: userContent }],
      output_config: { format: zodOutputFormat(TurnResultSchema), effort: this.effort },
      ...(this.thinking ? { thinking: this.thinking } : {}),
    });
    this.logger.log(
      `LLM turn took ${Date.now() - started} ms (${this.model}, effort ${this.effort}, thinking ${this.thinking?.type ?? 'default'})`,
    );

    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      this.logger.warn(`LLM gave no usable output (stop_reason=${response.stop_reason})`);
      return null;
    }
    return response.parsed_output;
  }
}

/** Looks at the caller's photo next to what they described. Null if the AI can't be reached. */
export async function checkPhotoWith(
  client: Anthropic,
  model: string,
  photo: Buffer,
  mime: 'image/jpeg' | 'image/png' | 'image/webp',
  described: { category?: string | null; description?: string | null },
) {
  const response = await client.messages.parse(
    {
      model,
      max_tokens: 1000,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mime, data: photo.toString('base64') } },
            {
              type: 'text',
              text:
                'A citizen filing a civic complaint took this photo. ' +
                `What they described so far: ${described.description ? `"${described.description}" (category: ${described.category ?? 'unknown'})` : 'nothing yet'}. ` +
                'Say what the photo shows, list only dangers you can actually see, and say whether it matches what they described. Do not guess beyond the photo.',
            },
          ],
        },
      ],
      output_config: { format: zodOutputFormat(PhotoCheckSchema), effort: 'low' },
    },
    { timeout: 20_000 },
  );
  return response.parsed_output ?? null;
}

function emptyFields(): Record<string, null> {
  return Object.fromEntries(Object.keys(FieldsSchema.shape).map((k) => [k, null]));
}
