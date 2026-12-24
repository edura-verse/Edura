import { describe, expect, it } from 'vitest';
import { firstRunStep, stepPath } from '../lib/first-run';
import { schoolOrigin } from '../lib/school-host';

const owner = {
  roles: ['owner'],
  mfaRequired: true,
  mfaVerified: false,
  mustChangePassword: false,
  mustVerifyEmail: false,
  mustSetBranding: true,
};

describe('first sign-in of a new owner', () => {
  it('asks for two-step sign-in first, with no way round it', () => {
    expect(firstRunStep(owner)).toBe('two-step');
    expect(stepPath('two-step')).toBe('/security');
  });

  it('then asks for branding, once two-step sign-in is on', () => {
    expect(firstRunStep({ ...owner, mfaVerified: true })).toBe('branding');
    expect(stepPath('branding')).toBe('/admin/settings/branding');
  });

  it('opens the portal once both are done', () => {
    expect(firstRunStep({ ...owner, mfaVerified: true, mustSetBranding: false })).toBeNull();
  });

  it('leaves the password and email pages to go first', () => {
    expect(firstRunStep({ ...owner, mustChangePassword: true })).toBeNull();
    expect(firstRunStep({ ...owner, mustVerifyEmail: true })).toBeNull();
  });

  it('holds only the owner to the two-step step; another role keeps its pop-up with "Later"', () => {
    expect(
      firstRunStep({ ...owner, roles: ['institute_admin'], mustSetBranding: false }),
    ).toBeNull();
  });

  it('does not hold anyone who cannot set branding', () => {
    expect(
      firstRunStep({ ...owner, roles: ['teacher'], mfaRequired: false, mustSetBranding: false }),
    ).toBeNull();
  });

  it('asks for branding at once when the role needs no two-step sign-in', () => {
    expect(firstRunStep({ ...owner, mfaRequired: false })).toBe('branding');
  });
});

describe('the organization address shown on the Branding tab', () => {
  it('is <code>.<domain>, https on the real site', () => {
    expect(schoolOrigin('zenithofficial', 'edura.ai', 'edura.ai', true)).toBe(
      'https://zenithofficial.edura.ai',
    );
    expect(schoolOrigin('ZenithOfficial', 'edura.ai:443', 'edura.com', true)).toBe(
      'https://zenithofficial.edura.com',
    );
  });

  it('keeps http and the port while developing', () => {
    expect(schoolOrigin('zenithofficial', 'localhost:3000', 'localhost', false)).toBe(
      'http://zenithofficial.localhost:3000',
    );
  });

  it('is nothing while school addresses are off', () => {
    expect(schoolOrigin('zenithofficial', 'localhost:3000', undefined, false)).toBeNull();
    expect(schoolOrigin('', 'localhost:3000', 'localhost', false)).toBeNull();
  });
});
