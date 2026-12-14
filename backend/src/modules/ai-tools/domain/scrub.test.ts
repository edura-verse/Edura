import { describe, expect, it } from 'vitest';
import { clean, redactNames, scrub } from './scrub.js';

describe('PII scrubber', () => {
  it('removes emails, CNICs and phone numbers in every common spelling', () => {
    const cases: [string, string][] = [
      ['mail me at Ayesha.Khan+school@Example.PK today', 'mail me at [email] today'],
      ['CNIC 35202-1234567-1 on file', 'CNIC [id number] on file'],
      ['CNIC 3520212345671 on file', 'CNIC [id number] on file'],
      ['call 0300 1234567 now', 'call [phone] now'],
      ['call 0300-1234567 now', 'call [phone] now'],
      ['call +92 300 1234567 now', 'call [phone] now'],
      ['call (042) 3576-1234 now', 'call [phone] now'],
      ['call 03001234567.', 'call [phone].'],
    ];
    for (const [input, want] of cases) expect(scrub(input).text, input).toBe(want);
  });

  it('leaves ordinary numbers, dates and marks alone', () => {
    const t = 'Chapter 4, 25 marks, on 2026-12-13, 12 13 2026, section 3.2, 1200 words';
    expect(scrub(t)).toEqual({ text: t, removed: 0 });
  });

  it('counts what it removed', () => {
    expect(scrub('a@b.co and 0300 1234567').removed).toBe(2);
  });
});

describe('name redaction', () => {
  const names = ['Ayesha Noor Khan', 'Bilal Raza', 'Single'];

  it('removes a full name wherever it appears, ignoring case and punctuation', () => {
    const r = redactNames("ayesha noor khan, and BILAL   RAZA's mother. Bilal Raza!", names);
    expect(r.text).toBe("[name], and [name]'s mother. [name]!");
    expect(r.removed).toBe(3);
  });

  it('does not touch a different name that shares a word, or a lone first name', () => {
    const t = 'Bilal Ahmed and Raza write about Ayesha and Single';
    expect(redactNames(t, names)).toEqual({ text: t, removed: 0 });
  });

  it('removes the longest matching name first', () => {
    const r = redactNames('Ayesha Noor Khan', ['Ayesha Noor', 'Ayesha Noor Khan']);
    expect(r.text).toBe('[name]');
  });

  it('works with Urdu names', () => {
    expect(redactNames('عائشہ نور نے کہا', ['عائشہ نور']).text).toBe('[name] نے کہا');
  });

  it('is a no-op without names, and clean() does both steps', () => {
    expect(redactNames('hello', []).text).toBe('hello');
    expect(clean('Bilal Raza 0300 1234567', names)).toEqual({ text: '[name] [phone]', removed: 2 });
  });
});
