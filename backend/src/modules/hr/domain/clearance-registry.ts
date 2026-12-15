import type { Tx } from '../../../platform/db/db.js';

/** What one automatic clearance check found for a staff member. */
export interface ClearanceResult {
  /** true = nothing outstanding. */
  ok: boolean;
  /** Plain words for the checklist: "2 books not returned", "nothing outstanding". */
  detail: string;
}

/**
 * One line of the exit checklist that Edura can check on its own (library books, assets, fee dues).
 * Another module registers its own at start-up: `registerClearanceProvider({ key, label, check })`.
 * `check` runs inside the caller's tenant transaction and must only read.
 */
export interface ClearanceProvider {
  /** Stable machine key, lower-case letters, digits and underscores ('assets'). */
  key: string;
  /** The checklist line shown to HR ('Assets returned'). */
  label: string;
  check(tx: Tx, staffUserId: string): Promise<ClearanceResult>;
}

const providers = new Map<string, ClearanceProvider>();

export function registerClearanceProvider(p: ClearanceProvider): void {
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(p.key)) throw new Error(`bad clearance key: ${p.key}`);
  if (providers.has(p.key)) throw new Error(`clearance provider already registered: ${p.key}`);
  providers.set(p.key, p);
}

/** Registered providers in registration order. */
export const clearanceProviders = (): ClearanceProvider[] => [...providers.values()];

/** Tests only: forget a provider so a suite can register it again. */
export const unregisterClearanceProvider = (key: string): void => {
  providers.delete(key);
};
