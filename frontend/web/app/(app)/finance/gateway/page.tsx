import { fmtDateTime, pkr } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Online Payments' };

interface Gateway {
  provider: string | null;
  enabled: boolean;
  available: boolean;
  webhookPath: string | null;
  providers: { key: string; label: string; sandbox: boolean; built: boolean }[];
}
interface Attempt {
  id: string;
  status: string;
  voucherNo: number;
  studentName: string;
  amountMinor: number;
  provider: string;
  sandbox: boolean;
  receiptNo: number | null;
  failureReason: string | null;
  createdAt: string;
}
const STATUS: Record<string, [string, 'ok' | 'warn' | undefined]> = {
  created: ['Started', undefined],
  pending: ['Waiting for the payer', 'warn'],
  succeeded: ['Paid', 'ok'],
  failed: ['Failed', undefined],
  expired: ['Expired', undefined],
  cancelled: ['Cancelled', undefined],
};

/** Which online payment provider this organization uses, and the payments families have tried. */
export default async function GatewayPage() {
  await requirePermission('settings:manage');
  const [g, attempts] = await Promise.all([
    apiGet<Gateway>('/fees/gateway'),
    apiGet<Attempt[]>('/fees/online-payments'),
  ]);
  if (!g) return <p className="empty-state">Online payment settings could not be loaded.</p>;
  const built = g.providers.filter((p) => p.built);
  const planned = g.providers.filter((p) => !p.built);
  const usingSandbox = g.providers.find((p) => p.key === g.provider)?.sandbox;
  return (
    <div className="stack">
      <PageHead
        title="Online Payments"
        sub="Let families pay a voucher online. Pay online is hidden from families until a provider is chosen and switched on here. Edura never holds the money: the provider pays it into your organization's bank account."
      />
      {usingSandbox && (
        <p role="note" className="alert">
          <strong>SANDBOX.</strong> The sandbox provider only pretends to take payments. No real
          money moves. Use it to try the flow, and switch it off before families use Edura.
        </p>
      )}
      <div className="grid-2">
        <Card title="Provider">
          {built.length === 0 ? (
            <p className="empty">No provider is available in this environment yet.</p>
          ) : (
            <DataForm
              endpoint="/fees/gateway"
              method="PUT"
              submit="Save"
              reset={false}
              fields={[
                {
                  name: 'provider',
                  label: 'Provider',
                  type: 'select',
                  defaultValue: g.provider ?? '',
                  options: built.map((p) => ({ value: p.key, label: p.label })),
                },
                {
                  name: 'enabled',
                  label: 'Show Pay online to families',
                  type: 'checkbox',
                  defaultValue: g.enabled,
                },
              ]}
            />
          )}
          <p className="muted">
            {g.available ? 'Pay online is on.' : 'Pay online is off: families cannot see it.'}
          </p>
          {g.webhookPath && (
            <p className="muted">
              Notification address for the provider: <code>{g.webhookPath}</code> (added to the
              address of this site).
            </p>
          )}
        </Card>
        <Card title="Not connected yet">
          <p className="muted">
            These need a merchant account with the provider before they can be built and switched
            on. They are not working yet.
          </p>
          <ul>
            {planned.map((p) => (
              <li key={p.key}>{p.label}</li>
            ))}
          </ul>
        </Card>
      </div>
      <Table
        title="Recent online payments"
        unit={['payment', 'payments']}
        rows={attempts ?? []}
        id={(a) => a.id}
        empty="No online payments have been tried yet."
        cols={[
          { h: 'When', r: (a) => fmtDateTime(a.createdAt) },
          { h: 'Student', r: (a) => a.studentName },
          { h: 'Voucher', r: (a) => a.voucherNo },
          { h: 'Amount', r: (a) => pkr(a.amountMinor) },
          { h: 'Provider', r: (a) => (a.sandbox ? `${a.provider} (SANDBOX)` : a.provider) },
          {
            h: 'Status',
            r: (a) => (
              <>
                <Pill tone={STATUS[a.status]?.[1]}>{STATUS[a.status]?.[0] ?? a.status}</Pill>
                {a.failureReason && <small className="block muted">{a.failureReason}</small>}
              </>
            ),
          },
          { h: 'Receipt', r: (a) => a.receiptNo ?? '—' },
        ]}
      />
    </div>
  );
}
