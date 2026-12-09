import { expect, it } from 'vitest';
import { messageFor } from '../lib/client';

it('explains a plan-locked feature instead of "Something went wrong"', () => {
  expect(messageFor('PLAN_FEATURE_NOT_INCLUDED')).toMatch(/plan/i);
});

it('falls back on the Google canonical code for an error code it has no words for', () => {
  expect(messageFor({ code: 'SOME_NEW_CODE', canonicalCode: 'FAILED_PRECONDITION' })).toMatch(
    /current state/,
  );
  // Remembered from then on, so callers that pass only the code get it too.
  expect(messageFor('SOME_NEW_CODE')).toMatch(/current state/);
  expect(
    messageFor({ code: 'PLAN_FEATURE_NOT_INCLUDED', canonicalCode: 'PERMISSION_DENIED' }),
  ).toMatch(/plan/i);
  expect(messageFor('NEVER_SEEN')).toBe('Something went wrong. Please try again.');
});
