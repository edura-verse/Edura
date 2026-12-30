import { z } from 'zod';

/** Which fee vouchers a message is about (the values of {amount_due} and friends). */
export const feeStatus = z.discriminatedUnion('state', [
  z.object({ state: z.literal('overdue') }),
  z.object({ state: z.literal('outstanding') }),
  z.object({ state: z.literal('paid_up') }),
  z.object({ state: z.literal('due_in'), days: z.number().int().min(0).max(60) }),
  z.object({ state: z.literal('overdue_by'), days: z.number().int().min(1).max(365) }),
]);
export type FeeStatus = z.infer<typeof feeStatus>;
