import type { FiledFields } from '../assistant/departments.js';

/**
 * Two complaints are about the same spot when they are the same kind of problem
 * and either their map pins are within RADIUS_M, or (without pins) they name the
 * same city and mostly the same place. Strict on purpose: a missed match costs
 * a duplicate row, a wrong one hides somebody's complaint.
 */
export const RADIUS_M = 150;

const CITIES: [RegExp, string][] = [
  [/jaipur|जयपुर/i, 'jaipur'],
  [/bengaluru|bangalore|बेंगलुरु|बेंगलुरू|बैंगलोर|बंगलौर|बेंगलूरु/i, 'bengaluru'],
  [/delhi|दिल्ली/i, 'delhi'],
];
const cityKey = (city?: string | null) => {
  const c = (city ?? '').trim();
  return CITIES.find(([re]) => re.test(c))?.[1] ?? c.toLowerCase();
};

// Words that say nothing about which spot it is.
const FILLER = new Set(['के', 'की', 'का', 'पास', 'में', 'पर', 'से', 'और', 'near', 'the', 'in', 'on', 'at', 'of', 'opposite', 'सामने', 'road', 'सड़क']);
const words = (text?: string | null) =>
  new Set((text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !FILLER.has(w)));

export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

export function sameSpot(a: FiledFields, b: FiledFields): boolean {
  if (!a.category || a.category !== b.category || a.category === 'other') return false;
  if (a.geo && b.geo) return metresBetween(a.geo, b.geo) <= RADIUS_M;
  if (!a.city || cityKey(a.city) !== cityKey(b.city)) return false;
  const x = words(a.location);
  const y = words(b.location);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared >= 2 && shared / Math.min(x.size, y.size) >= 0.6;
}
