/**
 * A phone number as WhatsApp and SMS providers want it: digits with the country code, no "+".
 * Pakistani numbers are accepted as 0300 1234567, 300-1234567, +92 300 1234567 or 0092 300 1234567.
 * Anything else with a plausible international length is kept as typed (digits only); the rest is refused.
 */
export function toInternational(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const hasPlus = raw.trim().startsWith('+');
  let d = raw.replace(/\D/g, '');
  if (!d) return undefined;
  if (d.startsWith('00')) d = d.slice(2);
  else if (!hasPlus) {
    if (d.startsWith('0') && d.length === 11) d = `92${d.slice(1)}`;
    else if (d.length === 10 && d.startsWith('3')) d = `92${d}`;
  }
  if (d.startsWith('92')) return d.length === 12 && d[2] === '3' ? d : undefined;
  return d.length >= 8 && d.length <= 15 ? d : undefined;
}
