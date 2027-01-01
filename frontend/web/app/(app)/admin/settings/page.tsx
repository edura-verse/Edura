import Link from 'next/link';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead, Tel } from '../../ui';
import { currencyOptions, timeZoneOptions } from './locales';
import { SettingsShell } from './settings-shell';

export const metadata = { title: 'Settings' };

interface Settings {
  legalName: string;
  slug: string;
  type: string;
  displayName: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  currency: string;
  locale: string;
  brandColor: string | null;
  passingPercent: number;
  workingDays: number[];
  hasLogo: boolean;
  /** Fee or payroll amounts exist, so changing the currency would relabel them. */
  hasFinancialRecords: boolean;
}
const DAYS = [
  ['1', 'Monday'],
  ['2', 'Tuesday'],
  ['3', 'Wednesday'],
  ['4', 'Thursday'],
  ['5', 'Friday'],
  ['6', 'Saturday'],
  ['7', 'Sunday'],
];

export default async function SettingsPage() {
  const s = await requirePermission('settings:read');
  const x = await apiGet<Settings>('/settings');
  if (!x) return <p className="empty-state card">Settings are unavailable.</p>;
  const manage = can(s, 'settings:manage');
  const zones = manage ? timeZoneOptions() : [];
  const currencies = manage ? currencyOptions() : [];
  // A value saved before the lists existed ("ISB") is left unchosen, and said so.
  const saved = (list: { value: string }[], value: string) => list.some((o) => o.value === value);
  const changing =
    'This school already has fee or payroll records. Changing the currency does not convert them: the numbers stay the same.';
  return (
    <div className="stack">
      <PageHead title="Settings" sub={`${x.legalName} · organization code ${x.slug}`} />
      <SettingsShell active="school">
        <div className="stack">
          <p className="notice">
            The name, logo, colour and web address everyone sees are on the{' '}
            <Link href="/admin/settings/branding">Branding</Link> tab.
          </p>
          {!manage && <p className="notice">You can view these settings but not change them.</p>}
          {manage && (
            <DataForm
              method="PUT"
              endpoint="/settings"
              submit="Save settings"
              fields={[
                {
                  name: 'address',
                  label: 'Address',
                  type: 'textarea',
                  defaultValue: x.address ?? '',
                  maxLength: 500,
                },
                { name: 'city', label: 'City', defaultValue: x.city ?? '', maxLength: 100 },
                {
                  name: 'phone',
                  label: 'Phone (Pakistani mobile)',
                  type: 'tel',
                  defaultValue: x.phone ?? '',
                  placeholder: '0300 1234567',
                },
                {
                  name: 'email',
                  label: 'Contact email',
                  type: 'email',
                  defaultValue: x.email ?? '',
                },
                {
                  name: 'timezone',
                  label: 'Time zone',
                  type: 'search',
                  required: true,
                  options: zones,
                  defaultValue: x.timezone,
                  hint: saved(zones, x.timezone)
                    ? 'Type a city or a region.'
                    : `The saved value “${x.timezone}” is not a time zone. Choose one.`,
                },
                {
                  name: 'currency',
                  label: 'Currency',
                  type: 'search',
                  required: true,
                  options: currencies,
                  defaultValue: x.currency,
                  confirmChange: x.hasFinancialRecords ? `${changing} Change it?` : undefined,
                  hint: !saved(currencies, x.currency)
                    ? `The saved value “${x.currency}” is not a currency. Choose one.`
                    : x.hasFinancialRecords
                      ? changing
                      : 'Type a code or a name.',
                },
                {
                  name: 'locale',
                  label: 'Language',
                  type: 'select',
                  required: true,
                  defaultValue: x.locale,
                  options: [
                    { value: 'en', label: 'English' },
                    { value: 'ur', label: 'Urdu (partial)' },
                  ],
                },
                {
                  name: 'workingDays',
                  label: 'Working days',
                  type: 'checks',
                  defaultValue: x.workingDays.map(String),
                  options: DAYS.map(([value, label]) => ({
                    value: value as string,
                    label: label as string,
                  })),
                },
                {
                  name: 'passingPercent',
                  label: 'Passing percentage',
                  type: 'number',
                  required: true,
                  min: 1,
                  max: 100,
                  defaultValue: x.passingPercent,
                },
              ]}
            />
          )}
          {manage && (
            <section className="card card-body stack">
              <div>
                <h2>On fee vouchers</h2>
                <p className="muted">
                  The logo from the <Link href="/admin/settings/branding">Branding</Link> tab is
                  printed on every fee voucher next to the organization name, address and phone.{' '}
                  {can(s, 'billing:manage') ? (
                    <>
                      The bank account or payment note on vouchers is set in{' '}
                      <Link href="/admin/organization#payment">Admin, Organization</Link>.
                    </>
                  ) : (
                    'The bank account or payment note on vouchers is set by a Super Admin.'
                  )}
                </p>
              </div>
            </section>
          )}
          {!manage && (
            <dl className="creds">
              <div>
                <dt>Address</dt>
                <dd>{x.address ?? '—'}</dd>
              </div>
              <div>
                <dt>City</dt>
                <dd>{x.city ?? '—'}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{x.phone ? <Tel n={x.phone} /> : '—'}</dd>
              </div>
              <div>
                <dt>Time zone</dt>
                <dd>{x.timezone}</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{x.currency}</dd>
              </div>
              <div>
                <dt>Working days</dt>
                <dd>{x.workingDays.map((d) => DAYS[d - 1]?.[1]).join(', ')}</dd>
              </div>
            </dl>
          )}
        </div>
      </SettingsShell>
    </div>
  );
}
