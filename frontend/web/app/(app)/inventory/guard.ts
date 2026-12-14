import { forbiddenUnless, hasFeature, requirePermission, type Session } from '../../../lib/session';

/** Every inventory page: the Enterprise plan feature plus the read (or manage) permission. */
export async function inventoryPage(manage = false): Promise<Session & { canManage: boolean }> {
  const s = await requirePermission(manage ? 'inventory:manage' : 'inventory:read');
  forbiddenUnless(hasFeature(s, 'inventory'));
  return { ...s, canManage: s.permissions.includes('inventory:manage') };
}

export interface Paged<T> {
  total: number;
  rows: T[];
}
export const PAGE_SIZE = 25;
export const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
