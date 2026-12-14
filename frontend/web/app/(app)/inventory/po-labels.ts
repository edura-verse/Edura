export const PO_TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  approved: 'ok',
  ordered: 'ok',
  received: 'ok',
  partially_received: 'warn',
  pending_approval: 'warn',
  rejected: 'danger',
  cancelled: undefined,
  draft: undefined,
};
export const PO_LABEL: Record<string, string> = {
  draft: 'Draft',
  pending_approval: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Not approved',
  ordered: 'Ordered',
  partially_received: 'Partly received',
  received: 'Received',
  cancelled: 'Cancelled',
};

export const ASSET_TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  in_store: undefined,
  assigned: 'ok',
  under_maintenance: 'warn',
  disposed: 'danger',
};
export const ASSET_LABEL: Record<string, string> = {
  in_store: 'In store',
  assigned: 'Assigned',
  under_maintenance: 'Under maintenance',
  disposed: 'Disposed',
};
