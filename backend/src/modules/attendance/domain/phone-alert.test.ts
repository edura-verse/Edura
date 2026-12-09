import { describe, expect, it } from 'vitest';
import { evidenceOf, PAGE_WAIT_MS, type SeenLocation, shouldAlert } from './phone-alert.js';

describe('phone alert rule', () => {
  // present / absent / unmarked x Wi-Fi / inside / outside / refused / none
  const registers = { present: true, absent: false, unmarked: false } as const;
  const places: { name: string; onWifi: boolean; location: SeenLocation; evidence: boolean }[] = [
    { name: 'wifi', onWifi: true, location: 'none', evidence: true },
    { name: 'inside', onWifi: false, location: 'inside', evidence: true },
    { name: 'outside', onWifi: false, location: 'outside', evidence: false },
    { name: 'refused', onWifi: false, location: 'denied', evidence: false },
    { name: 'none', onWifi: false, location: 'none', evidence: false },
  ];
  for (const [reg, markedPresent] of Object.entries(registers))
    for (const p of places)
      it(`${reg} x ${p.name}`, () => {
        const expected = markedPresent || p.evidence;
        expect(
          shouldAlert({
            onWifi: p.onWifi,
            location: p.location,
            markedPresent,
            pageSeen: true,
            firstSeenMsAgo: 0,
          }),
        ).toBe(expected);
      });

  it('a server-only sighting waits for the page before alerting', () => {
    const s = { onWifi: true, location: 'none' as const, markedPresent: false, pageSeen: false };
    expect(shouldAlert({ ...s, firstSeenMsAgo: PAGE_WAIT_MS - 1 })).toBe(false);
    expect(shouldAlert({ ...s, firstSeenMsAgo: PAGE_WAIT_MS })).toBe(true);
  });

  it('describes the evidence', () => {
    expect(evidenceOf({ onWifi: false, location: 'outside', markedPresent: true })[0]).toMatch(
      /fake location or left campus/,
    );
    expect(evidenceOf({ onWifi: true, location: 'inside', markedPresent: false })).toEqual([
      'On campus Wi-Fi',
      'Location inside campus',
    ]);
    expect(evidenceOf({ onWifi: false, location: 'denied', markedPresent: false })).toEqual([
      'Location refused',
    ]);
  });
});
