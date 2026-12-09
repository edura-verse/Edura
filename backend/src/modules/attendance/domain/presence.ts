import { ipKey } from '../../../platform/http/rate-limit.js';

/** A browser location reading. */
export interface Reading {
  lat: number;
  lng: number;
  accuracy: number;
}
export interface CampusPlace {
  id: string;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  wifiIps: string[];
}

/** Readings less precise than this are refused (spec: accuracy <= 100 m). */
export const MAX_ACCURACY_M = 100;

/** Great-circle distance in metres. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Inside = distance <= radius + accuracy (the reading's own error counts in the person's favour). */
export function insideCampus(r: Reading, c: CampusPlace): { inside: boolean; distanceM: number } {
  if (c.lat === null || c.lng === null)
    return { inside: false, distanceM: Number.POSITIVE_INFINITY };
  const d = distanceM(r, { lat: c.lat, lng: c.lng });
  return { inside: d <= c.radiusM + r.accuracy, distanceM: Math.round(d) };
}

/** The stored form of a network address: IPv4 exact, IPv6 as its /64. */
export const networkKey = (ip: string) => ipKey(ip);

/** The campus whose school network the caller is on, if any. */
export function campusOnNetwork(ip: string, campuses: CampusPlace[]): CampusPlace | undefined {
  const k = networkKey(ip);
  return campuses.find((c) => c.wifiIps.includes(k));
}

/** The nearest campus the reading is inside, with its distance. */
export function campusAround(
  r: Reading,
  campuses: CampusPlace[],
): { campus?: CampusPlace; distanceM: number } {
  let best: { campus?: CampusPlace; distanceM: number } = { distanceM: Number.POSITIVE_INFINITY };
  for (const c of campuses) {
    const m = insideCampus(r, c);
    if (m.distanceM < best.distanceM)
      best = { campus: m.inside ? c : undefined, distanceM: m.distanceM };
  }
  return best;
}

const secs = (t: string) => {
  const [h = 0, m = 0, s = 0] = t.split(':').map(Number);
  return h * 3600 + m * 60 + s;
};

/**
 * Late when the local time is after arrive-by + grace. Minutes late count from arrive-by itself
 * (the grace only decides whether it counts as late).
 */
export function lateness(localTime: string, arriveBy: string | null, graceMin: number) {
  if (!arriveBy) return { late: false, minutes: 0 };
  const over = secs(localTime) - secs(arriveBy);
  if (over <= graceMin * 60) return { late: false, minutes: 0 };
  return { late: true, minutes: Math.floor(over / 60) };
}

/** Phones and tablets by user agent. iPadOS "desktop" Safari is caught by the page's touch report. */
export function isPhoneUa(ua: string | undefined | null): boolean {
  return /Mobi|Android|iPhone|iPad|iPod|Tablet|Silk|Kindle|Opera Mini|IEMobile/i.test(ua ?? '');
}
