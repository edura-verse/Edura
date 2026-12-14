import { apiGet } from '../../../lib/session';
import type { Paged } from './guard';

export interface Place {
  id: string;
  name: string;
  kind: string;
  campusId: string;
  archived: boolean;
  items: number;
  assets: number;
}
export interface Item {
  id: string;
  name: string;
  unit: string;
  kind: 'consumable' | 'asset';
  unitCostMinor: number;
  onHand: number;
}

export const places = async () => (await apiGet<Place[]>('/inventory/locations')) ?? [];

/**
 * Items for a dropdown. ponytail: the first 200 by name; a catalog bigger than that wants a search
 * picker (the Item Catalog page already searches).
 */
export async function pickItems(kind?: 'consumable' | 'asset') {
  const r = await apiGet<Paged<Item>>(
    `/inventory/items?pageSize=200${kind ? `&kind=${kind}` : ''}`,
  );
  return r?.rows ?? [];
}

export const suppliers = async () =>
  (await apiGet<{ id: string; name: string }[]>('/inventory/suppliers')) ?? [];
