import { fmtDate, pkr, todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { DateInput } from '../../../../date-input';
import { FieldInput } from '../../../kit';
import { PageHead, Table } from '../../../ui';
import { metricText, NoAccess, OrgTabs } from '../head-office';

export const metadata = { title: 'Campus Comparison' };

interface Metric {
  key: string;
  label: string;
  type: string;
  higherIsBetter?: boolean | null;
}
interface Cmp {
  from: string;
  to: string;
  metrics: Required<Metric>[];
  campuses: {
    institutionId: string;
    institution: string;
    campusId: string;
    campus: string;
    values: Record<string, number | null>;
  }[];
}
const FIRST = ['students', 'student_attendance', 'fees_collected', 'collection_rate'];

/** os-s10: chosen measures side by side for every campus; the best value in each column is marked. */
export default async function Comparison({
  searchParams,
}: {
  searchParams: Promise<{ m?: string | string[]; from?: string; to?: string }>;
}) {
  await requirePermission('org:reports');
  const sp = await searchParams;
  const catalogue = (await apiGet<Metric[]>('/org/metrics')) ?? [];
  const chosen = ([] as string[])
    .concat(sp.m ?? FIRST)
    .filter((k) => catalogue.some((c) => c.key === k));
  const q = new URLSearchParams([
    ['metrics', chosen.join(',')],
    ...(['from', 'to'] as const).flatMap((k) => (sp[k] ? [[k, sp[k] as string]] : [])),
  ]);
  const d = catalogue.length && chosen.length ? await apiGet<Cmp>(`/org/comparison?${q}`) : null;
  const best = (key: string, better: boolean | null) => {
    const vals = (d?.campuses ?? [])
      .map((c) => c.values[key])
      .filter((v): v is number => v !== null && v !== undefined);
    if (better === null || vals.length < 2) return null;
    return better ? Math.max(...vals) : Math.min(...vals);
  };
  return (
    <div className="stack">
      <PageHead
        title="Campus Comparison"
        sub="Choose what to compare and the dates. The best figure in each column is marked with a star. These are totals per campus, never individual records."
      />
      <OrgTabs active="/admin/organization/comparison" />
      {!catalogue.length ? (
        <NoAccess />
      ) : (
        <>
          <form method="get" className="form card card-body">
            <FieldInput
              fd={{
                name: 'm',
                label: 'Compare',
                type: 'checks',
                defaultValue: chosen,
                options: catalogue.map((c) => ({ value: c.key, label: c.label })),
              }}
            />
            <div className="inline-form">
              <label>
                From
                <DateInput name="from" defaultValue={d?.from ?? sp.from} />
              </label>
              <label>
                To
                <DateInput name="to" defaultValue={d?.to ?? sp.to ?? todayPk()} />
              </label>
              <button className="btn" type="submit">
                Compare
              </button>
            </div>
          </form>
          {d && (
            <>
              <p className="hint">
                {fmtDate(d.from)} to {fmtDate(d.to)}. Money counts vouchers due in these dates;
                attendance and results count days and exams in them.
              </p>
              <Table
                rows={d.campuses}
                id={(r) => r.campusId}
                empty="No campuses to compare."
                cols={[
                  { h: 'Institute', r: (r) => r.institution },
                  { h: 'Campus', r: (r) => r.campus },
                  ...d.metrics.map((m) => ({
                    h: m.label,
                    right: true,
                    r: (r: Cmp['campuses'][number]) => {
                      const v = r.values[m.key] ?? null;
                      const text = metricText(m.type, v, pkr);
                      return v !== null && v === best(m.key, m.higherIsBetter) ? (
                        <strong>★ {text}</strong>
                      ) : (
                        text
                      );
                    },
                  })),
                ]}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
