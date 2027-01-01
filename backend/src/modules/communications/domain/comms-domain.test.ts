import { describe, expect, it } from 'vitest';
import { audienceSchema } from './audience.js';
import { BUILTIN_TEMPLATES } from './builtin-templates.js';
import { BACKOFF_MS, backoffMs, canMove, retryableStatus } from './delivery.js';
import { toInternational } from './phone.js';
import {
  checkBody,
  placeholdersOf,
  render,
  senderAsks,
  smsParts,
  unsupportedFor,
  whatsappShapeProblem,
} from './placeholders.js';

describe('placeholders', () => {
  it('lists names in order of first appearance, once', () => {
    expect(
      placeholdersOf('Hi {recipient_name}, {student_name} ... {recipient_name} { student_name }'),
    ).toEqual(['recipient_name', 'student_name']);
  });
  it('flags unknown names and stray braces', () => {
    expect(checkBody('Dear {recipient_name}, {nope} and {amount_due}').unknown).toEqual(['nope']);
    expect(checkBody('Dear {recipient_name').unbalanced).toBe(true);
    expect(checkBody('Dear } there').unbalanced).toBe(true);
    expect(checkBody('Dear {recipient_name}').unbalanced).toBe(false);
  });
  it('renders in one pass: a value that looks like a placeholder is not read again', () => {
    expect(render('A {x} B {y}', { x: '{y}', y: 'Z' })).toBe('A {y} B Z');
    expect(render('A {missing}', {})).toBe('A ');
  });
  it('every built-in template is valid and only uses known placeholders', () => {
    for (const t of BUILTIN_TEMPLATES) {
      expect(checkBody(t.body), t.key).toEqual({ unknown: [], unbalanced: false });
      expect(checkBody(t.subject), t.key).toEqual({ unknown: [], unbalanced: false });
    }
  });
  it('child and fee placeholders need the right audience', () => {
    const body = '{student_name} owes {amount_due}';
    expect(unsupportedFor(body, { roles: ['guardians'], hasFeeCondition: true })).toEqual([]);
    expect(unsupportedFor(body, { roles: ['guardians'], hasFeeCondition: false })).toEqual([
      'amount_due',
    ]);
    expect(unsupportedFor(body, { roles: ['staff'], hasFeeCondition: true })).toEqual([
      'student_name',
      'amount_due',
    ]);
  });
  it('the sender is asked only for the placeholders they type', () => {
    expect(senderAsks('{event_name} at {venue} for {student_name}')).toEqual([
      'event_name',
      'venue',
    ]);
  });
  it('WhatsApp shape rules (Meta refuses these)', () => {
    expect(whatsappShapeProblem('{recipient_name}, hello')).toMatch(/start/);
    expect(whatsappShapeProblem('Hello {recipient_name}')).toMatch(/end/);
    expect(whatsappShapeProblem('Hi {recipient_name} {student_name} ok')).toMatch(
      /next to each other/,
    );
    expect(
      whatsappShapeProblem('Hi {recipient_name}, fee of {amount_due} is due.'),
    ).toBeUndefined();
    expect(whatsappShapeProblem(`${'x'.repeat(1025)}`)).toMatch(/1024/);
  });
  it('SMS parts: 160 / 153 in GSM, 70 / 67 with Urdu', () => {
    expect(smsParts('a'.repeat(160))).toBe(1);
    expect(smsParts('a'.repeat(161))).toBe(2);
    expect(smsParts('a'.repeat(306))).toBe(2);
    expect(smsParts('a'.repeat(307))).toBe(3);
    expect(smsParts('ا'.repeat(70))).toBe(1);
    expect(smsParts('ا'.repeat(71))).toBe(2);
  });
});

describe('phone numbers', () => {
  it.each([
    ['0300 1234567', '923001234567'],
    ['+92 300 1234567', '923001234567'],
    ['0092-300-1234567', '923001234567'],
    ['300-1234567', '923001234567'],
    ['923001234567', '923001234567'],
    ['+44 7700 900123', '447700900123'],
  ])('%s -> %s', (raw, want) => expect(toInternational(raw)).toBe(want));
  it.each(['', 'abc', '12345', '0300123', '+92 200 1234567', '03001234567890123'])(
    'refuses %j',
    (raw) => expect(toInternational(raw)).toBeUndefined(),
  );
  it('null and undefined are no number', () => {
    expect(toInternational(null)).toBeUndefined();
    expect(toInternational(undefined)).toBeUndefined();
  });
});

describe('delivery state machine', () => {
  it('delivered is only reachable from sent or unknown (a receipt), never from queued', () => {
    expect(canMove('queued', 'delivered')).toBe(false);
    expect(canMove('sent', 'delivered')).toBe(true);
    expect(canMove('unknown', 'delivered')).toBe(true);
    expect(canMove('failed', 'delivered')).toBe(false);
    expect(canMove('delivered', 'failed')).toBe(false);
  });
  it('backoff is 30 s, 2 min, 10 min, 1 h, 6 h and then stays at 6 h', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(backoffMs)).toEqual([
      ...BACKOFF_MS,
      BACKOFF_MS[4],
      BACKOFF_MS[4],
    ]);
    expect(backoffMs(1)).toBe(30_000);
    expect(backoffMs(0)).toBe(30_000);
  });
  it('only timeouts, rate limits and server errors are worth retrying', () => {
    expect([408, 425, 429, 500, 502, 503].every(retryableStatus)).toBe(true);
    expect([400, 401, 403, 404, 422].some(retryableStatus)).toBe(false);
  });
});

describe('audience schema', () => {
  const id = '0190c1c0-0000-7000-8000-000000000001';
  it('needs somebody', () => {
    expect(audienceSchema.safeParse({ roles: [] }).success).toBe(false);
    expect(audienceSchema.safeParse({ roles: [], userIds: [id] }).success).toBe(true);
  });
  it('a fee condition cannot include staff', () => {
    expect(
      audienceSchema.safeParse({ roles: ['staff'], feeStatus: { state: 'overdue' } }).success,
    ).toBe(false);
    expect(
      audienceSchema.safeParse({ roles: ['guardians'], feeStatus: { state: 'due_in', days: 3 } })
        .success,
    ).toBe(true);
    expect(
      audienceSchema.safeParse({ roles: ['guardians'], feeStatus: { state: 'due_in', days: 99 } })
        .success,
    ).toBe(false);
  });
  it('ids must be uuids', () => {
    expect(audienceSchema.safeParse({ roles: ['guardians'], classIds: ['x'] }).success).toBe(false);
  });
});
