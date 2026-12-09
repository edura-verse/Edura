import { expect, it } from 'vitest';
import { messageFor } from '../lib/client';

it('explains a plan-locked feature instead of "Something went wrong"', () => {
  expect(messageFor('PLAN_FEATURE_NOT_INCLUDED')).toMatch(/plan/i);
});
