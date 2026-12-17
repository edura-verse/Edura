import { describe, expect, it } from 'vitest';
import { contactEmailGateOn } from '../src/platform/email/email.js';

describe('when students and parents are asked to confirm an email', () => {
  it('is on in development and tests unless turned off', () => {
    expect(contactEmailGateOn({ NODE_ENV: 'development', CONTACT_EMAIL_GATE: 'on' })).toBe(true);
    expect(contactEmailGateOn({ NODE_ENV: 'test', CONTACT_EMAIL_GATE: 'off' })).toBe(false);
  });
  it('is on in production only once a Resend key is set, so nobody is locked out before email works', () => {
    expect(contactEmailGateOn({ NODE_ENV: 'production', CONTACT_EMAIL_GATE: 'on' })).toBe(false);
    expect(
      contactEmailGateOn({
        NODE_ENV: 'production',
        CONTACT_EMAIL_GATE: 'on',
        RESEND_API_KEY: 're_0123456789abcdef',
      }),
    ).toBe(true);
  });
});
