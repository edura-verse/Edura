import type { ComboOption } from '../../../combobox';

/** Every ISO 4217 currency, as "PKR — Pakistani Rupee". */
export function currencyOptions(): ComboOption[] {
  const names = new Intl.DisplayNames(['en'], { type: 'currency' });
  return Intl.supportedValuesOf('currency').map((code) => ({
    value: code,
    label: `${code} — ${names.of(code) ?? code}`,
  }));
}

// Current names that some runtimes still list only under the old spelling.
const ALSO = ['UTC', 'Asia/Kolkata', 'Asia/Kathmandu', 'Asia/Ho_Chi_Minh', 'Europe/Kyiv'];

const offset = (zone: string): string =>
  new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(new Date())
    .find((p) => p.type === 'timeZoneName')?.value ?? '';

/** Every IANA time zone with its offset today, as "Asia/Karachi (GMT+05:00)". */
export function timeZoneOptions(): ComboOption[] {
  return [...new Set([...Intl.supportedValuesOf('timeZone'), ...ALSO])].sort().map((zone) => ({
    value: zone,
    label: `${zone} (${offset(zone) || 'GMT'})`,
    search: zone.replace(/[/_]/g, ' '),
  }));
}
