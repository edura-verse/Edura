import { z } from 'zod';

const uuid = z.uuid();

/**
 * Who a campaign reaches: roles x campus x class/section x fee status, plus individuals.
 * The first four narrow each other (guardians of students in Class 5 at campus X with overdue fees);
 * `userIds` are added on top. Staff have no fee status or class children, so a fee condition
 * with the staff role is refused.
 */
export const feeStatus = z.discriminatedUnion('state', [
  z.object({ state: z.literal('overdue') }),
  z.object({ state: z.literal('outstanding') }),
  z.object({ state: z.literal('paid_up') }),
  z.object({ state: z.literal('due_in'), days: z.number().int().min(0).max(60) }),
  z.object({ state: z.literal('overdue_by'), days: z.number().int().min(1).max(365) }),
]);
export type FeeStatus = z.infer<typeof feeStatus>;

export const audienceSchema = z
  .object({
    roles: z
      .array(z.enum(['staff', 'students', 'guardians']))
      .max(3)
      .default([]),
    campusIds: z.array(uuid).max(50).default([]),
    classIds: z.array(uuid).max(100).default([]),
    sectionIds: z.array(uuid).max(100).default([]),
    feeStatus: feeStatus.optional(),
    userIds: z.array(uuid).max(500).default([]),
  })
  .superRefine((a, ctx) => {
    if (!a.roles.length && !a.userIds.length)
      ctx.addIssue({ code: 'custom', message: 'Choose who receives it', path: ['roles'] });
    if (a.feeStatus && a.roles.includes('staff'))
      ctx.addIssue({
        code: 'custom',
        message: 'A fee condition applies to students and guardians only',
        path: ['feeStatus'],
      });
  });
export type Audience = z.infer<typeof audienceSchema>;
