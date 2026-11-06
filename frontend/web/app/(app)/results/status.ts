export const STATUS: Record<string, [string, 'ok' | 'warn' | undefined]> = {
  draft: ['Draft', undefined],
  under_review: ['Under review', 'warn'],
  approved: ['Approved', 'warn'],
  published: ['Published', 'ok'],
};
