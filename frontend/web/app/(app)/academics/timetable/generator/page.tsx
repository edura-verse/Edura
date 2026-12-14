import Link from 'next/link';
import { apiGet, hasFeature, requirePermission } from '../../../../../lib/session';
import { Card, PageHead, Pill, Table } from '../../../ui';
import { dateOf, stateOf, type VersionRow } from './shared';

export const metadata = { title: 'Timetable Generator' };

export default async function GeneratorPage() {
  const s = await requirePermission('academics:manage');
  if (!hasFeature(s, 'timetable_generator'))
    return (
      <div className="stack">
        <PageHead title="Timetable Generator" />
        <p className="empty-state card">
          The Timetable Generator is part of the Standard plan and above. The manual timetable
          editor stays available on every plan.{' '}
          <Link href="/academics/timetable">Open Timetables</Link>
        </p>
      </div>
    );
  const versions = (await apiGet<VersionRow[]>('/timetable/versions')) ?? [];
  const live = versions.filter((v) => v.status === 'published');
  const multi = s.campuses.length > 1;
  return (
    <div className="stack">
      <PageHead
        title="Timetable Generator"
        sub="Make a timetable for your classes automatically, check it, change it by hand if you like, and publish it after approval."
        actions={
          <>
            <Link className="btn secondary" href="/academics/timetable/generator/setup">
              Scheduling setup
            </Link>
            <Link className="btn" href="/academics/timetable/generator/new">
              Make a timetable
            </Link>
          </>
        }
      />
      <div className="grid-2">
        <Card title="1. Tell it what to schedule">
          <p>
            Set how many periods a week each subject needs, which room it needs, when teachers are
            free and any lesson that must stay fixed.
          </p>
          <Link href="/academics/timetable/generator/setup">Open Scheduling setup →</Link>
        </Card>
        <Card title="2. Make it, check it, publish it">
          <p>
            The generator finds a timetable that follows every rule and reports a quality score. A
            version goes live only after it is approved; the old one is kept.
          </p>
          {live.length > 0 && (
            <p>
              Live now: {live.map((v) => `${v.name}${multi ? ` (${v.campus})` : ''}`).join(', ')}
            </p>
          )}
        </Card>
      </div>
      <Card title="Versions">
        <Table
          rows={versions}
          id={(v) => v.id}
          empty="No timetable has been made yet. Start with Make a timetable."
          cols={[
            {
              h: 'Name',
              r: (v) => <Link href={`/academics/timetable/generator/${v.id}`}>{v.name}</Link>,
            },
            ...(multi ? [{ h: 'Campus', r: (v: VersionRow) => v.campus }] : []),
            {
              h: 'State',
              r: (v) => {
                const st = stateOf(v);
                return <Pill tone={st.tone}>{st.label}</Pill>;
              },
            },
            {
              h: 'Quality',
              r: (v) => (v.quality === null ? '—' : `${v.quality} / 100`),
              right: true,
            },
            { h: 'Lessons', r: (v) => v.lessons, right: true },
            { h: 'Not placed', r: (v) => v.unplaced, right: true },
            { h: 'Made by', r: (v) => v.createdBy ?? '—' },
            { h: 'Made on', r: (v) => dateOf(v.createdAt) },
          ]}
        />
      </Card>
    </div>
  );
}
