import { addMonths } from './period.js';

export interface PlannedInstallment {
  seq: number;
  period: string;
  amountMinor: number;
}

/**
 * Equal installments, one per month from `startPeriod`. Whatever paisa do not divide evenly go on
 * the LAST installment, so the schedule always adds up to the principal exactly.
 */
export function buildSchedule(
  principalMinor: number,
  installments: number,
  startPeriod: string,
): PlannedInstallment[] {
  if (!Number.isInteger(installments) || installments < 1) throw new RangeError('installments');
  if (!Number.isSafeInteger(principalMinor) || principalMinor < installments)
    throw new RangeError('principal must cover at least 1 paisa per installment');
  const base = Math.floor(principalMinor / installments);
  const rest = principalMinor - base * installments;
  return Array.from({ length: installments }, (_, i) => ({
    seq: i + 1,
    period: addMonths(startPeriod, i),
    amountMinor: i === installments - 1 ? base + rest : base,
  }));
}
