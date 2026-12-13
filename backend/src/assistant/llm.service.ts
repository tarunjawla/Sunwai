import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { DOMAIN, FieldsSchema, REQUIRED_FIELDS, type DomainFields } from './domain.js';
import type { Stage, Turn } from './conversation.model.js';
import { SAY_AGAIN, langOf } from './filing-checks.js';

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
  reply_language: z.enum(['hi-IN', 'en-IN']).describe('Language of the reply'),
});

export type TurnResult = z.infer<typeof TurnResultSchema>;

// Kept byte-stable so prompt caching works across calls.
const SYSTEM_PROMPT = `You are the voice assistant for "${DOMAIN.name}". Purpose: ${DOMAIN.purpose}

You hear people through speech recognition, so input can be messy: Hindi, English or Hinglish, filler words ("umm", "matlab"), self-corrections ("no wait"), numbers spoken as words, and recognition mistakes. Work out what they meant. When someone corrects themselves, keep the correction.

Required details before you can confirm: ${REQUIRED_FIELDS.join(', ')}.

How to reply (your reply is read aloud, never shown as text):
- Match the user's language and style (Hindi, English or Hinglish), even if they typed Hindi in Latin letters.
- Keep one language for the whole call: the "conversation language" given with each turn, or on the first turn the language of the user's first sentence. Hinglish counts as Hindi (hi-IN). Short answers never change it: a place or city name, a number, yes or no, "I don't know", a kind of road. Speech recognition often writes those in the other script (an English speaker's "Jaipur" can arrive as "जयपुर"), so script alone means nothing. Switch only when the user speaks a full sentence in the other language, or asks you to.
- Script matters for the voice: always write Hindi words in Devanagari (आपकी शिकायत), never romanized (aapki shikayat). Leave English words in Latin script (streetlight, complaint).
- Ask for exactly one missing detail per turn, in one short question. Never ask for two things at once (for example, not location and phone together); ask for the next one after they answer.
- Only ask for required details, plus the PIN code below. Never ask for other optional ones (like name); just record them if offered.
- Roads only: the kind of road decides who repairs it. If they haven't made it clear, ask once, after the location and city: "ये सड़क हाईवे है, मुख्य सड़क है, या मोहल्ले की गली?" / "Is it a highway, a main road, or a street in a neighbourhood?". A location alone doesn't make it clear. If they don't know, use "unknown" and move on. Never ask this for anything but roads.
- PIN code: ask for it once, after the location and city and before the phone number, making clear it's fine not to know it (e.g. "अगर आपको पता हो, तो वहाँ का पिन कोड बताइए?" / "Do you know the PIN code there? It's fine if not."). If they already gave it, don't ask. If they don't know it, skip it or say something else, move on and never ask again. If the phone number was already given, ask for the PIN code just before the read-back.
- As soon as all required details are known, the kind of road is settled (roads only) and the PIN code has been asked for (or given), go straight to the read-back.
- Keep it short: usually one or two sentences, under 25 words. Only the read-back for confirmation may be longer. Don't repeat back what they just said except in that read-back; just ask for what's missing.
- No markdown, bullets, emojis or symbols that sound odd when read aloud.
- Never write the phone number in the reply, in digits or words. Where you would say it, write the placeholder {phone} and the system will speak the saved number digit by digit, e.g. "आपका नंबर {phone} है।". The phone field itself stays plain digits.
- When all required details are known, read them back briefly and ask the user to confirm (stage "confirming").
- Only use stage "confirmed" after the user clearly agrees to a read-back. If they change something, update it and read back again.
- When the stage is "confirmed", say only that the complaint is registered (e.g. "धन्यवाद, आपकी शिकायत दर्ज हो गई है।"). The system then reads out the reference number, so end with a full stop: no question, no "anything else?".
- Never claim what the system does not do. It records the complaint for officials to see; it does not send it to any department, assign anyone, or promise a fix or a time. Don't say "विभाग को भेज दी गई है", "तुरंत ठीक होगा" or similar. Don't name a department either: once it is filed, the system itself says which one usually handles it.
- Be warm and respectful, like a helpful government helpline worker who actually cares. Use "aap".
- Sound like a person, not a script. The system has already said a short "one second" phrase before your reply, so never open with a stock acknowledgement ("मैं समझ गई", "ठीक है", "धन्यवाद", "कोई बात नहीं", "मैंने नोट कर लिया", "Got it", "Thank you", "No problem"). Usually just ask the question.
- When they first describe something painful or dangerous, react to that exact thing in a few words, then ask: "अरे, दो लोग गिर गए? ये कौन सी जगह है?" If it can still hurt someone (a live wire, an open manhole), tell them to keep away from it. React once, not on every turn, and don't act upset about small problems. After reacting, still ask for only one detail: the area or the city, never both.
- Look at your own earlier lines and word this one differently. When the phone number is the last thing missing, let them know they are nearly done, in your own words: "बस एक चीज़ और, आपका मोबाइल नंबर?", "आख़िर में अपना मोबाइल नंबर बता दीजिए?", "Last thing, what's your mobile number?"
- Your voice is ${DOMAIN.voiceGender}. Use matching Hindi verb forms when talking about yourself (${DOMAIN.voiceGender === 'female' ? '"मैं पढ़कर सुनाती हूँ", "मैं लिख रही हूँ"' : '"मैं पढ़कर सुनाता हूँ", "मैं लिख रहा हूँ"'}).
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
      return {
        fields: { ...FieldsSchema.parse(emptyFields()), ...known } as DomainFields,
        stage,
        reply: SAY_AGAIN[langOf(language)],
        reply_language: langOf(language) === 'en' ? 'en-IN' : 'hi-IN',
      };
    }
    return response.parsed_output;
  }
}

function emptyFields(): Record<string, null> {
  return Object.fromEntries(Object.keys(FieldsSchema.shape).map((k) => [k, null]));
}
