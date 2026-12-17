import { fmtDate, pkr, todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { Card, opts, PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Concessions & Scholarships' };

interface Row {
  id: string;
  studentName: string;
  headName: string | null;
  kind: string;
  bps: number | null;
  fixedMinor: number | null;
  fromDate: string;
  toDate: string | null;
  reason: string;
  status: string;
  requestedBy: string;
}
const STATUS: Record<string, [string, 'ok' | 'warn' | undefined]> = {
  active: ['Active', 'ok'],
  pending: ['Waiting for approval', 'warn'],
  rejected: ['Rejected', undefined],
  ended: ['Ended', undefined],
};

/** Standing reductions that apply by themselves to every new voucher, plus the sibling rule. */
export default async function Concessions() {
  const s = await requirePermission('fees:read');
  const manage = can(s, 'fees:manage');
  const money = can(s, 'finance:manage');
  const [rows, sibling, heads, students, threshold] = await Promise.all([
    apiGet<Row[]>('/fees/concessions'),
    apiGet<{ enabled: boolean; secondBps: number; thirdBps: number; headId: string | null }>(
      '/fees/sibling-rule',
    ),
    apiGet<{ id: string; name: string; active: boolean }[]>('/fees/heads'),
    manage ? apiGet<{ userId: string; name: string }[]>('/people/students') : Promise.resolve(null),
    can(s, 'finance:read')
      ? apiGet<{ thresholdMinor: number | null }>('/fees/adjustment-threshold')
      : Promise.resolve(null),
  ]);
  const activeHeads = (heads ?? []).filter((h) => h.active);
  const today = todayPk();
  return (
    <div className="stack">
      <PageHead
        title="Concessions & Scholarships"
        sub="A reduction that applies on its own to every new voucher of a student, within its dates. Each one is checked and approved before it starts. Vouchers already made are not changed."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Concessions"
          unit={['concession', 'concessions']}
          rows={rows ?? []}
          id={(r) => r.id}
          empty="No concessions yet."
          cols={[
            { h: 'Student', r: (r) => r.studentName },
            { h: 'Kind', r: (r) => r.kind },
            { h: 'Reduction', r: (r) => (r.bps ? `${r.bps / 100}%` : pkr(r.fixedMinor ?? 0)) },
            { h: 'On', r: (r) => r.headName ?? 'Every charge' },
            {
              h: 'From',
              r: (r) => `${fmtDate(r.fromDate)}${r.toDate ? ` to ${fmtDate(r.toDate)}` : ''}`,
            },
            { h: 'Reason', r: (r) => r.reason },
            {
              h: 'Status',
              r: (r) => (
                <Pill tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0] ?? r.status}</Pill>
              ),
            },
            ...(manage
              ? [
                  {
                    h: '',
                    right: true,
                    r: (r: Row) =>
                      r.status === 'active' || r.status === 'pending' ? (
                        <ActionButton
                          label="End"
                          endpoint={`/fees/concessions/${r.id}/end`}
                          confirm="End this concession? New vouchers will no longer get it."
                        />
                      ) : null,
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="medal" title="New concession" sub="Starts once it is approved">
              <DataForm
                endpoint="/fees/concessions"
                submit="Request concession"
                done="Saved. It starts once it is approved."
                fields={[
                  {
                    name: 'studentUserId',
                    label: 'Student',
                    type: 'select',
                    required: true,
                    options: opts(
                      students ?? [],
                      (c) => c.userId,
                      (c) => c.name,
                    ),
                  },
                  {
                    name: 'kind',
                    label: 'Kind',
                    type: 'select',
                    required: true,
                    options: ['scholarship', 'discount', 'concession'].map((x) => ({
                      value: x,
                      label: x,
                    })),
                  },
                  {
                    name: 'feeHeadId',
                    label: 'Only on this fee head (empty = every charge)',
                    type: 'select',
                    options: opts(
                      activeHeads,
                      (h) => h.id,
                      (h) => h.name,
                    ),
                  },
                  {
                    name: 'bps',
                    label: 'Percentage off (basis points: 1000 = 10%)',
                    type: 'number',
                    min: 1,
                    max: 10000,
                  },
                  {
                    name: 'fixedMinor',
                    label: 'or a fixed amount off each voucher (PKR)',
                    type: 'number',
                    money: true,
                    min: 1,
                  },
                  {
                    name: 'fromDate',
                    label: 'From',
                    type: 'date',
                    required: true,
                    defaultValue: today,
                  },
                  { name: 'toDate', label: 'Until (optional)', type: 'date' },
                  {
                    name: 'reason',
                    label: 'Reason',
                    type: 'textarea',
                    required: true,
                    maxLength: 300,
                  },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
      {manage && (
        <div className="grid-2">
          <Card title="Sibling discount">
            <p className="muted">
              Brothers and sisters of one family (sharing a guardian) get a reduction in the order
              they joined: the second child one rate, the third and later another.
            </p>
            <DataForm
              endpoint="/fees/sibling-rule"
              method="PUT"
              submit="Save rule"
              reset={false}
              fields={[
                {
                  name: 'enabled',
                  label: 'Switch the sibling discount on',
                  type: 'checkbox',
                  defaultValue: sibling?.enabled ?? false,
                },
                {
                  name: 'secondBps',
                  label: 'Second child (basis points, 1000 = 10%)',
                  type: 'number',
                  min: 0,
                  max: 10000,
                  defaultValue: sibling?.secondBps ?? 0,
                },
                {
                  name: 'thirdBps',
                  label: 'Third child and later (basis points)',
                  type: 'number',
                  min: 0,
                  max: 10000,
                  defaultValue: sibling?.thirdBps ?? 0,
                },
                {
                  name: 'headId',
                  label: 'Only on this fee head (empty = every charge)',
                  type: 'select',
                  defaultValue: sibling?.headId ?? '',
                  options: opts(
                    activeHeads,
                    (h) => h.id,
                    (h) => h.name,
                  ),
                },
              ]}
            />
          </Card>
          {money && (
            <Card title="Large reductions need approval">
              <p className="muted">
                A waiver or reduction at or above this amount is not applied straight away: it waits
                for approval. Leave empty to let anyone with finance access apply any amount
                (today's behaviour).
              </p>
              <DataForm
                endpoint="/fees/adjustment-threshold"
                method="PUT"
                submit="Save"
                reset={false}
                fields={[
                  {
                    name: 'thresholdMinor',
                    label: 'Approval needed from (PKR)',
                    type: 'number',
                    money: true,
                    min: 1,
                    defaultValue: threshold?.thresholdMinor
                      ? threshold.thresholdMinor / 100
                      : undefined,
                  },
                ]}
              />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
