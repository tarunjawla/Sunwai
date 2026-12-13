import type { DomainFields } from './domain.js';
import type { PlaceAddress } from '../geo/geocoder.service.js';
import { WORDING, type Lang } from './wording/index.js';

/**
 * Which department a complaint belongs to. Decided here, not by the AI: the AI
 * only says what the problem is and, for roads, what kind of road it is on.
 */

export const DEPARTMENT_KEYS = ['nhai', 'pwd', 'water', 'electricity', 'municipal', 'undecided'] as const;
export type DepartmentKey = (typeof DEPARTMENT_KEYS)[number];

interface Name {
  hi: string;
  en: string;
}

export interface Department extends Name {
  key: DepartmentKey;
}

/** A complaint's details once filed. `department` is missing on complaints filed before departments existed. */
/** Where the phone was when the caller shared it. */
export interface Geo {
  lat: number;
  lng: number;
  accuracy: number | null;
  /** 'gps' from the phone, 'map' when the caller placed the pin themselves. */
  source?: 'gps' | 'map';
  address?: PlaceAddress | null;
}

/** What the AI saw in the caller's photo. */
export interface PhotoCheck {
  /** Does the photo show the problem described? 'unclear' before anything was described. */
  matches: 'yes' | 'no' | 'unclear';
  shows: string;
  hazards: string[];
  danger: boolean;
  note_hi: string;
  note_en: string;
}

export type FiledFields = DomainFields & {
  department?: DepartmentKey;
  geo?: Geo;
  photo_check?: PhotoCheck;
  /** Reference of the first complaint about the same spot, on every later one. */
  groupOf?: string;
  /** When an official added a photo of the fix. */
  proofAt?: string;
  /** How often the citizen said it wasn't really fixed. */
  reopened?: number;
  /** Recorded with no connection and filed without a read-back: the caller's exact words, and when they spoke. */
  /**
   * Filed from a recording kept offline. `recordedAt` is null when the phone's clock
   * couldn't be believed. `phoneWasIn` is set when the phone was far from the city the
   * caller named, so its location was not used as the complaint's.
   */
  offline?: { heard: string; recordedAt: string | null; phoneWasIn?: string };
};

const NAMES: Record<DepartmentKey, Name> = {
  nhai: { hi: 'NHAI', en: 'NHAI' },
  pwd: { hi: 'PWD', en: 'PWD' },
  water: { hi: 'जल विभाग', en: 'Water department' },
  electricity: { hi: 'बिजली कंपनी', en: 'Electricity company' },
  municipal: { hi: 'नगर निगम', en: 'Nagar Nigam' },
  undecided: { hi: 'अभी तय नहीं', en: 'Not decided' },
};

/** What the same departments are called locally. Any other city uses the names above. */
const LOCAL_NAMES: { city: RegExp; names: Partial<Record<DepartmentKey, Name>> }[] = [
  {
    city: /jaipur|जयपुर/i,
    names: {
      water: { hi: 'जलदाय विभाग', en: 'PHED (water)' },
      electricity: { hi: 'जयपुर डिस्कॉम', en: 'JVVNL (electricity)' },
      municipal: { hi: 'जयपुर नगर निगम', en: 'Jaipur Nagar Nigam' },
    },
  },
  {
    city: /bengaluru|bangalore|बेंगलुरु|बेंगलुरू|बैंगलोर|बंगलौर|बेंगलूरु/i,
    names: {
      water: { hi: 'BWSSB', en: 'BWSSB (water)' },
      electricity: { hi: 'BESCOM', en: 'BESCOM (electricity)' },
      municipal: { hi: 'GBA', en: 'GBA (city corporation)' },
    },
  },
  {
    city: /delhi|दिल्ली/i,
    names: {
      water: { hi: 'दिल्ली जल बोर्ड', en: 'Delhi Jal Board' },
      municipal: { hi: 'MCD या NDMC', en: 'MCD or NDMC' },
    },
  },
];

const BY_ROAD: Record<NonNullable<DomainFields['road_type']>, DepartmentKey> = {
  highway: 'nhai',
  main: 'pwd',
  local: 'municipal',
  unknown: 'undecided',
};

const BY_CATEGORY: Record<Exclude<DomainFields['category'], 'roads' | null>, DepartmentKey> = {
  water: 'water',
  electricity: 'electricity',
  garbage: 'municipal',
  streetlight: 'municipal',
  drainage: 'municipal',
  other: 'undecided',
};

/** "undecided" goes to a person on the dashboard: better than sending it to the wrong office. */
export function chooseDepartment({ category, road_type }: Partial<DomainFields>): DepartmentKey {
  if (category === 'roads') return BY_ROAD[road_type ?? 'unknown'];
  return category ? BY_CATEGORY[category] : 'undecided';
}

/** The department set on a complaint, or the one it would get, under its local name. */
export function departmentOf(fields: Partial<FiledFields>): Department {
  const key = fields.department ?? chooseDepartment(fields);
  const local = LOCAL_NAMES.find(({ city }) => city.test(fields.city ?? ''))?.names[key];
  return { key, ...(local ?? NAMES[key]) };
}

/**
 * What to call a department when speaking. Local names (BESCOM, Delhi Jal Board)
 * exist in Hindi and English only; in other languages the English one is used,
 * which is what people there call those offices anyway.
 */
export function departmentName(department: Department, lang: Lang): string {
  if (lang === 'hi') return department.hi;
  const english = department.en.replace(/ \(.*\)/, '');
  if (lang === 'en' || department.en !== NAMES[department.key].en) return english;
  const names: Partial<Record<DepartmentKey, string>> = WORDING[lang].departments;
  return names[department.key] ?? english;
}
