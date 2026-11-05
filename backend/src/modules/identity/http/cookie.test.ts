import { describe, expect, it } from 'vitest';
import { sessionCookieOptions } from './auth.controller.js';

describe('session cookie options', () => {
  it('are HttpOnly, SameSite=Lax and Secure in production (required for __Host- cookies, set and clear)', () => {
    expect(sessionCookieOptions({ NODE_ENV: 'production' })).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
  });

  it('are not Secure in local development over plain http', () => {
    expect(sessionCookieOptions({ NODE_ENV: 'development' }).secure).toBe(false);
  });
});
