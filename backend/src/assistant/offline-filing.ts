import { normalizeIndianMobile } from '../common/phone.js';
import type { PlaceAddress } from '../geo/geocoder.service.js';
import { metresBetween } from '../tickets/same-spot.js';
import type { FiledFields, Geo } from './departments.js';
import type { DomainFields } from './domain.js';

/**
 * A complaint recorded where the phone had no connection, and sent by the phone
 * once it had one. Nobody could be asked a question or hear a read-back, so it is
 * filed from one recording, the phone's location and a typed number, and marked
 * as offline so officials know its details were never confirmed.
 */
export interface OfflineReport {
  /** What speech recognition made of the recording. */
  heard: string;
  /** Typed on the phone, if the caller chose to. */
  phone?: string | null;
  geo?: Geo | null;
  /** The map's address for `geo`. */
  address?: PlaceAddress | null;
  /** Where the map puts the city the caller named, if they named one. */
  saidCityAt?: { lat: number; lng: number } | null;
  /** When the phone says it was recorded. */
  recordedAt?: string | null;
}

/** Older than this, or in the future, and the phone's clock isn't believed. */
const OLDEST_MS = 7 * 24 * 60 * 60_000;

/**
 * A phone this far from the city the caller named is somewhere else: they are
 * reporting a place they are not at. Wide enough that naming the big city from
 * one of its suburbs (Noida for Delhi, Thane for Mumbai) still counts as there.
 */
const ELSEWHERE_M = 50_000;

/**
 * Builds the complaint's details. Only what was said, typed or measured is used:
 * a missing place or number stays missing, and the dashboard says so.
 */
export function offlineFields(understood: Partial<DomainFields>, report: OfflineReport, now = Date.now()): FiledFields {
  // The phone's location is the complaint's only if it agrees with the city the caller
  // named. Otherwise the pin would be in the wrong city, and the complaint could be
  // grouped with one there.
  const elsewhere = Boolean(report.geo && report.saidCityAt && metresBetween(report.geo, report.saidCityAt) > ELSEWHERE_M);
  const geo = elsewhere ? null : report.geo;
  const address = elsewhere ? null : report.address;
  const category = understood.category ?? 'other';
  const pincode = [understood.pincode, address?.postcode].find((p) => /^[1-9]\d{5}$/.test(p ?? '')) ?? null;
  const recorded = Date.parse(report.recordedAt ?? '');
  const believable = recorded <= now && now - recorded < OLDEST_MS;

  return {
    category,
    // The caller's own words if the AI summarised nothing.
    description: understood.description?.trim() || report.heard,
    summary_en: understood.summary_en ?? null,
    location: understood.location?.trim() || [address?.road, address?.area].filter(Boolean).join(', ') || null,
    city: understood.city?.trim() || address?.city || null,
    pincode,
    // Nobody could be asked what kind of road it is, so an official chooses the department.
    road_type: category === 'roads' ? (understood.road_type ?? 'unknown') : null,
    urgency: understood.urgency ?? null,
    name: understood.name ?? null,
    // The typed number wins: typing is surer than speech recognition.
    phone: normalizeIndianMobile(report.phone ?? '') ?? normalizeIndianMobile(understood.phone ?? ''),
    ...(geo && { geo: { ...geo, address: address ?? null } }),
    offline: {
      heard: report.heard,
      // Unknown is said as unknown: the time of filing is not when it was recorded.
      recordedAt: believable ? new Date(recorded).toISOString() : null,
      ...(elsewhere && { phoneWasIn: report.address?.city ?? 'another city' }),
    },
  };
}
