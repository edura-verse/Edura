export type SeenLocation = 'inside' | 'outside' | 'denied' | 'unavailable' | 'none';

/** Which reading wins when a day has several: the most telling one is kept. */
export const LOCATION_RANK: Record<SeenLocation, number> = {
  none: 0,
  unavailable: 1,
  denied: 2,
  outside: 3,
  inside: 4,
};

/** Server-only sightings wait this long for the page's device report (a school tablet must not alert first). */
export const PAGE_WAIT_MS = 2 * 60_000;

export interface SightingFacts {
  onWifi: boolean;
  location: SeenLocation;
  pageSeen: boolean;
  firstSeenMsAgo: number;
  /** Marked present or late today in the class register. */
  markedPresent: boolean;
}

/**
 * Spec part B: a phone or tablet used in school hours alerts when the student is marked present
 * or late, or there is inside-school evidence (school Wi-Fi, location inside the boundary).
 * Fake GPS does not help: a marked-present student is alerted whatever the location says.
 */
export function shouldAlert(s: SightingFacts): boolean {
  const evidence = s.markedPresent || s.onWifi || s.location === 'inside';
  return evidence && (s.pageSeen || s.firstSeenMsAgo >= PAGE_WAIT_MS);
}

/** What the alert says about where the phone was. */
export function evidenceOf(
  s: Pick<SightingFacts, 'onWifi' | 'location' | 'markedPresent'>,
): string[] {
  const out: string[] = [];
  if (s.onWifi) out.push('On school Wi-Fi');
  if (s.location === 'inside') out.push('Location inside school');
  if (s.location === 'outside')
    out.push(
      s.markedPresent
        ? 'Location outside school while marked present (fake location or left school)'
        : 'Location outside school',
    );
  if (s.location === 'denied') out.push('Location refused');
  if (s.location === 'none' || s.location === 'unavailable') out.push('No location');
  if (s.markedPresent) out.push('Marked present');
  return out;
}
