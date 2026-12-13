import { Injectable, Logger } from '@nestjs/common';

/** What OpenStreetMap knows about a point: shown to officials and used to fill the PIN and city. */
export interface PlaceAddress {
  road: string | null;
  area: string | null;
  /** Only where the map has wards, which many Indian cities don't. */
  ward: string | null;
  city: string | null;
  postcode: string | null;
}

const NOMINATIM = 'https://nominatim.openstreetmap.org';
// Nominatim's free service allows one request a second and asks apps to name themselves.
const GAP_MS = 1100;
const HEADERS = { 'User-Agent': 'Sunwai civic complaints (hackathon demo)', 'Accept-Language': 'en' };

/** Looks places up on OpenStreetMap. Best effort: a failure returns null and nothing else changes. */
@Injectable()
export class Geocoder {
  private readonly logger = new Logger(Geocoder.name);
  private next = 0;
  private readonly cache = new Map<string, unknown>();

  private async get<T>(path: string): Promise<T | null> {
    if (this.cache.has(path)) return this.cache.get(path) as T;
    const wait = Math.max(0, this.next - Date.now());
    this.next = Date.now() + wait + GAP_MS;
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const res = await fetch(`${NOMINATIM}${path}`, { headers: HEADERS, signal: AbortSignal.timeout(6_000) });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = (await res.json()) as T;
      this.cache.set(path, body);
      return body;
    } catch (err) {
      this.logger.warn(`Map lookup failed: ${(err as Error).message}`);
      return null;
    }
  }

  /** Where a spoken place is, to open the map there. */
  async search(query: string): Promise<{ lat: number; lng: number } | null> {
    const found = await this.get<{ lat: string; lon: string }[]>(
      `/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(query)}`,
    );
    const first = found?.[0];
    return first ? { lat: Number(first.lat), lng: Number(first.lon) } : null;
  }

  async reverse(lat: number, lng: number): Promise<PlaceAddress | null> {
    const found = await this.get<{ address?: Record<string, string> }>(
      `/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`,
    );
    const a = found?.address;
    if (!a) return null;
    const pick = (...keys: string[]) => keys.map((k) => a[k]).find(Boolean) ?? null;
    return {
      road: pick('road', 'pedestrian', 'footway'),
      area: pick('neighbourhood', 'suburb', 'quarter', 'residential', 'city_district'),
      ward: pick('ward'),
      // "Jaipur Municipal Corporation" -> "Jaipur"
      city: pick('city', 'town', 'village', 'state_district')?.replace(/\s+(municipal corporation|corporation|nagar nigam|municipality|city)$/i, '') ?? null,
      postcode: /^[1-9]\d{5}$/.test(a.postcode ?? '') ? a.postcode : null,
    };
  }
}
