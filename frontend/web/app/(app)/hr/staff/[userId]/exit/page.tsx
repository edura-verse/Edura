import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, fmtDay, todayPk } from '../../../../../../lib/format';
import { apiGet } from '../../../../../../lib/session';
import { ActionButton, DataForm } from '../../../../kit';
import { Card, PageHead, Pill, Table } from '../../../../ui';
import { PromptButton } from '../../../client';
import { EmploymentPill, requireHr, UpgradeNotice } from '../../../hr-ui';

export const metadata = { title: 'Staff exit' };

interface Exit {
  status: string;
  kind: string | null;
  reason: string | null;
  noticeGivenOn: string | null;
  lastWorkingDay: string | null;
  exitedOn: string | null;
  finalSettlement: boolean;
  items: {
    key: string;
    label: string;
    kind: string;
    status: string;
    detail: string | null;
    resolvedBy: string | null;
    resolvedAt: string | null;
  }[];
}
const KIND: Record<string, string> = {
  resignation: 'Resignation',
  termination: 'Termination',
  retirement: 'Retirement',
  end_of_contract: 'End of contract',
};
const TONE: Record<string, 'ok' | 'warn' | undefined> = {
  cleared: 'ok',
  waived: 'ok',
  pending: 'warn',
};

export default async function ExitPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const s = await requireHr('hr:manage');
  if (!s) return <UpgradeNotice what="HR" />;
  const [profile, x] = await Promise.all([
    apiGet<{ name: string }>(`/hr/staff/${userId}`),
    apiGet<Exit>(`/hr/staff/${userId}/exit`),
  ]);
  if (!profile || !x) notFound();
  const base = `/hr/staff/${userId}`;
  const open = x.items.filter((i) => i.status === 'pending').length;
  const due = x.lastWorkingDay !== null && x.lastWorkingDay <= todayPk();

  return (
    <div className="stack">
      <PageHead
        title={`Exit: ${profile.name}`}
        sub="A resignation or termination, the notice period, a clearance checklist, then the person is archived and cannot sign in."
        actions={
          <Link className="btn secondary" href={base}>
            Back to HR record
          </Link>
        }
      />
      <p>
        <EmploymentPill status={x.status} />
      </p>
      {x.status === 'exited' && (
        <Card title="Left">
          <p>
            {KIND[x.kind ?? ''] ?? 'Exit'} completed on {fmtDate(x.exitedOn)}. Their account is
            archived and they cannot sign in.
            {x.finalSettlement && ' The final settlement is due in payroll.'}
          </p>
        </Card>
      )}
      {(x.status === 'active' || x.status === 'probation') && (
        <>
          <h2>Start the exit</h2>
          <DataForm
            endpoint={`${base}/exit`}
            submit="Start exit"
            goto={`${base}/exit`}
            fields={[
              {
                name: 'kind',
                label: 'Kind of exit',
                type: 'select',
                required: true,
                options: Object.entries(KIND).map(([value, label]) => ({ value, label })),
              },
              { name: 'reason', label: 'Reason', type: 'textarea', maxLength: 500 },
              {
                name: 'noticeGivenOn',
                label: 'Notice given on',
                type: 'date',
                hint: 'Leave empty for today.',
              },
              { name: 'lastWorkingDay', label: 'Last working day', type: 'date', required: true },
            ]}
          />
        </>
      )}
      {x.status === 'notice' && (
        <>
          <Card title="Notice period">
            <dl className="kv">
              <dt>Kind</dt>
              <dd>{KIND[x.kind ?? ''] ?? x.kind}</dd>
              <dt>Reason</dt>
              <dd>{x.reason ?? '—'}</dd>
              <dt>Notice given</dt>
              <dd>{fmtDate(x.noticeGivenOn)}</dd>
              <dt>Last working day</dt>
              <dd>{fmtDate(x.lastWorkingDay)}</dd>
            </dl>
          </Card>
          <h2>Clearance checklist</h2>
          <p className="hint">
            Automatic items are checked against the library, fees and assets. Fix what is
            outstanding and re-check, or waive an item with a written reason.
          </p>
          <Table
            rows={x.items}
            id={(i) => i.key}
            empty="No checklist items."
            cols={[
              { h: 'Item', r: (i) => i.label },
              {
                h: 'Status',
                r: (i) => (
                  <>
                    <Pill tone={TONE[i.status]}>{i.status}</Pill>
                    {i.detail && <small className="muted"> {i.detail}</small>}
                    {i.resolvedBy && (
                      <small className="muted">
                        {' '}
                        ({i.resolvedBy}
                        {i.resolvedAt && `, ${fmtDay(i.resolvedAt)}`})
                      </small>
                    )}
                  </>
                ),
              },
              {
                h: '',
                right: true,
                r: (i) =>
                  i.status === 'pending' ? (
                    <>
                      {i.kind === 'manual' && (
                        <ActionButton
                          label="Mark done"
                          endpoint={`${base}/exit/items/${i.key}`}
                          body={{ action: 'clear' }}
                        />
                      )}
                      <PromptButton
                        label="Waive"
                        question={`Why is "${i.label}" waived?`}
                        endpoint={`${base}/exit/items/${i.key}`}
                        body={{ action: 'waive' }}
                      />
                    </>
                  ) : (
                    <ActionButton
                      label="Reopen"
                      endpoint={`${base}/exit/items/${i.key}`}
                      body={{ action: 'reopen' }}
                    />
                  ),
              },
            ]}
          />
          <div className="row">
            <ActionButton label="Re-check automatic items" endpoint={`${base}/exit/recheck`} />
            <ActionButton
              label="Complete exit"
              endpoint={`${base}/exit/complete`}
              confirm={`Complete the exit of ${profile.name}? They will be signed out and cannot sign in again.`}
            />
            <ActionButton
              label="Cancel the exit"
              tone="danger"
              endpoint={`${base}/exit/cancel`}
              confirm="Cancel this exit and keep the person on staff?"
              redirectTo={base}
            />
          </div>
          {(open > 0 || !due) && (
            <p className="hint">
              {open > 0 && `${open} item${open === 1 ? ' is' : 's are'} still open. `}
              {!due && `The exit can be completed from ${fmtDate(x.lastWorkingDay)}.`}
            </p>
          )}
        </>
      )}
    </div>
  );
}
