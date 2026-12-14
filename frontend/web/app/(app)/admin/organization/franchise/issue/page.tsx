import { fmtDate, pkr } from '../../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import { ActionButton } from '../../../../kit';
import { bps } from '../../../../reports/format';
import { PageHead } from '../../../../ui';
import { NoAccess, OrgTabs } from '../../head-office';

export const metadata = { title: 'Issue a franchise invoice' };

interface Agreement {
  id: string;
  institute: string;
  active: boolean;
}
interface Preview {
  period: string;
  from: string;
  to: string;
  collectedMinor: number;
  activeStudents: number;
  royaltyBps: number;
  perStudentMinor: number;
  royaltyMinor: number;
  studentFeeMinor: number;
  totalMinor: number;
  dueOn: string;
}
/** The last finished months, newest first. */
function months(): string[] {
  const now = new Date(Date.now() + 5 * 3_600_000);
  return Array.from({ length: 12 }, (_, k) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - k, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

/** os-s10: choose an agreement and a finished month, read the working, then issue. A month is invoiced once. */
export default async function Issue({
  searchParams,
}: {
  searchParams: Promise<{ agreementId?: string; period?: string }>;
}) {
  await requirePermission('org:reports');
  const sp = await searchParams;
  const d = await apiGet<{ agreements: Agreement[] }>('/org/franchise/agreements');
  const list = (d?.agreements ?? []).filter((a) => a.active);
  const period = months().includes(sp.period ?? '')
    ? (sp.period as string)
    : (months()[0] as string);
  const chosen = list.find((a) => a.id === sp.agreementId);
  const p = chosen
    ? await apiGet<Preview>(`/org/franchise/preview?agreementId=${chosen.id}&period=${period}`)
    : null;
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Issue a franchise invoice"
        sub="Choose the institute and a finished month. Edura works out the amount from the fees that institute really collected in that month and the number of active students."
      />
      <OrgTabs active="/admin/organization/franchise" />
      {!d ? (
        <NoAccess />
      ) : (
        <>
          <form method="get" className="form card card-body">
            <label>
              Institute
              <select name="agreementId" defaultValue={chosen?.id ?? ''} required>
                <option value="" disabled>
                  Choose an institute
                </option>
                {list.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.institute}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Month
              <select name="period" defaultValue={period}>
                {months().map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <div className="row">
              <button className="btn" type="submit">
                Show the working
              </button>
            </div>
          </form>
          {chosen && !p && (
            <p className="alert">
              This could not be worked out. Check the agreement dates cover that month.
            </p>
          )}
          {chosen && p && (
            <section className="card card-body stack-sm">
              <h2>
                {chosen.institute}, {p.period}
              </h2>
              <dl className="kv">
                <dt>Fees collected</dt>
                <dd>
                  {pkr(p.collectedMinor)} ({fmtDate(p.from)} to {fmtDate(p.to)})
                </dd>
                <dt>Share ({bps(p.royaltyBps)})</dt>
                <dd>{pkr(p.royaltyMinor)}</dd>
                <dt>
                  Active students ({p.activeStudents}) at {pkr(p.perStudentMinor)}
                </dt>
                <dd>{pkr(p.studentFeeMinor)}</dd>
                <dt>
                  <strong>Invoice total</strong>
                </dt>
                <dd>
                  <strong>{pkr(p.totalMinor)}</strong>, due {fmtDate(p.dueOn)}
                </dd>
              </dl>
              <div className="row">
                <ActionButton
                  label="Issue invoice"
                  endpoint="/org/franchise/invoices"
                  body={{ agreementId: chosen.id, period: p.period }}
                  redirectTo="/admin/organization/franchise"
                  confirm={`Issue the ${p.period} invoice for ${chosen.institute}: ${pkr(p.totalMinor)}? A month is invoiced once.`}
                />
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
