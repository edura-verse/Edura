import { SITE_DOMAIN } from '../../../../lib/school-host';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead, Tel } from '../../ui';
import { LogoUpload } from './logo-upload';

export const metadata = { title: 'Settings' };

interface Settings {
  legalName: string;
  slug: string;
  type: string;
  displayName: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  currency: string;
  locale: string;
  brandColor: string | null;
  passingPercent: number;
  workingDays: number[];
  hasLogo: boolean;
  bankName: string | null;
  bankAccountTitle: string | null;
  bankAccountNo: string | null;
  bankIban: string | null;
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
  return (
    <div className="stack">
      <PageHead title="Settings" sub={`${x.legalName} · school code ${x.slug}`} />
      {SITE_DOMAIN && (
        <p className="notice">
          Your school's web address:{' '}
          <a href={`https://${x.slug}.${SITE_DOMAIN}`}>
            https://{x.slug}.{SITE_DOMAIN}
          </a>
          . It opens your own sign-in page with your logo and name.
        </p>
      )}
      {!manage && <p className="notice">You can view these settings but not change them.</p>}
      {manage && (
        <DataForm
          method="PUT"
          endpoint="/settings"
          submit="Save settings"
          fields={[
            {
              name: 'displayName',
              label: 'Name shown in the app and on reports',
              defaultValue: x.displayName ?? '',
              placeholder: x.legalName,
              maxLength: 100,
            },
            {
              name: 'address',
              label: 'Address',
              type: 'textarea',
              defaultValue: x.address ?? '',
              maxLength: 500,
            },
            {
              name: 'phone',
              label: 'Phone (Pakistani mobile)',
              type: 'tel',
              defaultValue: x.phone ?? '',
              placeholder: '0300 1234567',
            },
            { name: 'email', label: 'Contact email', type: 'email', defaultValue: x.email ?? '' },
            {
              name: 'brandColor',
              label: 'School colour (sign-in page, menu bar, report cards, vouchers, letters)',
              type: 'color',
              defaultValue: x.brandColor ?? '#1f5fbf',
            },
            {
              name: 'timezone',
              label: 'Time zone',
              required: true,
              defaultValue: x.timezone,
              hint: 'e.g. Asia/Karachi',
            },
            {
              name: 'currency',
              label: 'Currency code',
              required: true,
              defaultValue: x.currency,
              maxLength: 3,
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
              label: 'School days',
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
              Printed on every fee voucher with the school name, address and phone above. Families
              who pay at the bank use these account details.
            </p>
          </div>
          <LogoUpload hasLogo={x.hasLogo} />
          <DataForm
            method="PUT"
            endpoint="/settings"
            submit="Save bank details"
            fields={[
              { name: 'bankName', label: 'Bank and branch', defaultValue: x.bankName ?? '' },
              {
                name: 'bankAccountTitle',
                label: 'Account title',
                defaultValue: x.bankAccountTitle ?? '',
              },
              {
                name: 'bankAccountNo',
                label: 'Account number',
                defaultValue: x.bankAccountNo ?? '',
              },
              {
                name: 'bankIban',
                label: 'IBAN (optional)',
                placeholder: 'PK36 SCBL 0000 0011 2345 6702',
                defaultValue: x.bankIban ?? '',
              },
            ]}
          />
        </section>
      )}
      {!manage && (
        <dl className="creds">
          <div>
            <dt>Address</dt>
            <dd>{x.address ?? '—'}</dd>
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
  );
}
