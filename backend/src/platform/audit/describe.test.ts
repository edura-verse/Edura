import { describe, expect, it } from 'vitest';
import { areaOf, changes, describeEntry } from './describe.js';

const e = (
  action: string,
  meta: Record<string, unknown> | null = null,
  actor: string | null = 'Ayesha Khan',
) => ({
  actor,
  action,
  entityType: null,
  entityId: null,
  meta,
});

describe('areaOf', () => {
  it('maps prefixes to areas', () => {
    expect(areaOf('fees.payment_recorded')).toBe('fees');
    expect(areaOf('finance.adjustment_added')).toBe('finance');
    expect(areaOf('results.marks_saved')).toBe('results');
    expect(areaOf('assessment.published')).toBe('results');
    expect(areaOf('people.student_added')).toBe('people');
    expect(areaOf('auth.session_started')).toBe('signin');
    expect(areaOf('billing.plan_changed')).toBe('settings');
    expect(areaOf('quiz.live')).toBe('learning');
    expect(areaOf('something.new')).toBe('other');
  });
});

describe('changes', () => {
  it('keeps only changed keys present in after, and hides secrets', () => {
    expect(
      changes(
        { a: 1, b: 'x', phone: '0300' },
        { a: 2, b: 'x', phone: '0311' },
        { secret: ['phone'] },
      ),
    ).toEqual({
      a: [1, 2],
      phone: ['•', '•'],
    });
  });
  it('treats null and undefined before as empty', () => {
    expect(changes({}, { admissionNo: 'A1' })).toEqual({ admissionNo: [null, 'A1'] });
  });
});

describe('describeEntry', () => {
  it('writes a known action as a sentence', () => {
    expect(
      describeEntry(e('fees.payment_recorded', { amountMinor: 250000, voucherNo: 100015 })),
    ).toBe('Ayesha Khan recorded a payment of PKR 2,500 on voucher 100015');
  });
  it('adds before → after for changes, formatting money and labels', () => {
    expect(
      describeEntry(
        e('finance.adjustment_added', { voucherNo: 100015, changes: { lateFeeMinor: [0, 20000] } }),
      ),
    ).toBe('Ayesha Khan adjusted voucher 100015: late fee from PKR 0 to PKR 200');
  });
  it('shows hidden values as changed without the value', () => {
    expect(
      describeEntry(
        e('people.student_profile_updated', { name: 'Ali', changes: { phone: ['•', '•'] } }),
      ),
    ).toBe("Ayesha Khan updated Ali's profile: phone changed");
  });
  it('falls back to readable words for unknown actions and null meta', () => {
    expect(describeEntry(e('widgets.colour_set', null, null))).toBe('System: widgets colour set');
  });
  it('never prints [object Object] for nested meta', () => {
    const s = describeEntry(e('people.relationship_set', { deep: { x: 1 } }));
    expect(s).not.toContain('[object Object]');
  });
});
