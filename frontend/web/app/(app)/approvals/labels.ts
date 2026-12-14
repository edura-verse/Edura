// Shared words for the approvals pages (os-s1).

/** "finance:manage" -> "Finance – manage". Steps name a permission; this is how a person reads it. */
export const permLabel = (p: string) => {
  const [area, action] = p.split(':');
  return `${(area ?? '').replace(/^./, (c) => c.toUpperCase())} – ${action}`;
};

export const STATUS_WORD: Record<string, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Withdrawn',
};

export const STATUS_TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
};

export const ACTION_WORD: Record<string, string> = {
  request: 'asked for approval',
  approve: 'approved',
  reject: 'rejected',
  cancel: 'withdrew the request',
  comment: 'added a note',
  escalate: 'reminder sent: waiting too long',
};
