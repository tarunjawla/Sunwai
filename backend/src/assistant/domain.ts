import { z } from 'zod';

/**
 * EVERYTHING PROBLEM-SPECIFIC LIVES HERE.
 *
 * When the hackathon problem statement drops, change this file: what the
 * assistant is for, which details it must collect, and how it talks. The
 * speech, LLM, storage and notification plumbing stays the same.
 *
 * The default below is the sample idea from the hackathon page: filing a
 * civic complaint by voice, in the caller's own language (see wording/).
 */

export const DOMAIN = {
  name: 'Sunwai',
  /** Short label used in SMS messages. */
  smsBrand: 'Sunwai',
  purpose:
    'Help citizens file a civic complaint (roads, water, garbage, electricity, ' +
    'streetlights, drainage, etc.) by voice, so officials can see and track it.',
  categories: ['roads', 'water', 'garbage', 'electricity', 'streetlight', 'drainage', 'other'] as const,
  /** Must match SARVAM_TTS_SPEAKER (default simran_enhi_customer is female) for correct Hindi grammar. */
  voiceGender: 'female' as 'female' | 'male',
  /**
   * Words speech recognition should expect (Saaras v4 "keyterms", max 50).
   *
   * Empty on purpose. On the 60 test clips (eval/results/summary.md, "+kt" rows)
   * these 8 words made accented Hindi worse (16% to 30% sound error), switched a
   * clip into Urdu script and slowed each clip from about 0.5 s to 1 to 3 s; and on
   * one "PIN code" clip the list itself came back instead of the words. Add some
   * back only if a test shows they help; speech/hint-leak.ts then guards the output.
   */
  keyterms: [] as string[],
};

/**
 * Details the assistant collects. Every field is nullable: null means "not
 * said yet". Keep descriptions concrete; the model reads them.
 */
export const FieldsSchema = z.object({
  category: z.enum(DOMAIN.categories).nullable().describe('Best-fit category of the problem'),
  description: z
    .string()
    .nullable()
    .describe('One or two sentence summary of the problem, in the user’s own language'),
  summary_en: z
    .string()
    .nullable()
    .describe(
      'The problem and place in one short plain English sentence, for officials who may not read the caller’s ' +
        'language, e.g. "Large pothole on the main road near Shiv temple, Malviya Nagar, Jaipur; two bikes fell". ' +
        'Write it even when the caller speaks English. Only fill it from the read-back on (stage confirming or ' +
        'confirmed); null before that, which keeps earlier replies faster.',
    ),
  location: z
    .string()
    .nullable()
    .describe('Where in the city the problem is: area, street, landmark. As specific as the user gave it'),
  city: z
    .string()
    .nullable()
    .describe(
      'City or town of the problem, e.g. "Jaipur". Area names like "Malviya Nagar", "Shastri Nagar" or ' +
        '"Sector 14" exist in many cities, so only fill this if the user said the city, or the place is ' +
        'unmistakably in one city (e.g. "Connaught Place" is Delhi). Otherwise leave it null and ask. Write it in ' +
        'Devanagari when the caller speaks Hindi; in every other language write it in Latin letters ("Bengaluru", ' +
        '"Chennai"), so officials can read it and complaints from one city are found together.',
    ),
  pincode: z
    .string()
    .nullable()
    .describe('6-digit PIN code as digits, converted from spoken words if needed. Null if the user doesn’t know it'),
  road_type: z
    .enum(['highway', 'main', 'local', 'unknown'])
    .nullable()
    .describe(
      'Only when category is roads, otherwise null. highway: a national highway (NH, toll road). main: a big or ' +
        'main city or state road. local: a street, lane or road inside a colony. Fill it from their words if they ' +
        'make it clear ("गली में", "हाईवे पर"). unknown: you asked and they do not know. null: not asked yet.',
    ),
  urgency: z
    .enum(['low', 'medium', 'high'])
    .nullable()
    .describe('high if there is danger to people (open manhole, live wire, flooding)'),
  name: z.string().nullable().describe('Caller’s name, if they gave it'),
  phone: z
    .string()
    .nullable()
    .describe('10-digit Indian mobile number as digits only, converted from spoken words if needed'),
});

/** Fields that must be filled before the assistant can ask for confirmation. */
export const REQUIRED_FIELDS: (keyof z.infer<typeof FieldsSchema>)[] = [
  'category',
  'description',
  'location',
  'city',
  'phone',
];

export type DomainFields = z.infer<typeof FieldsSchema>;
