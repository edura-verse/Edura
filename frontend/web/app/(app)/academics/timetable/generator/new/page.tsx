import Link from 'next/link';
import { apiGet, hasFeature, requirePermission } from '../../../../../../lib/session';
import { PageHead } from '../../../../ui';
import { GenerateForm } from './generate-form';

export const metadata = { title: 'Make a timetable' };

export default async function NewTimetablePage({
  searchParams,
}: {
  searchParams: Promise<{ campusId?: string }>;
}) {
  const s = await requirePermission('academics:manage');
  const sp = await searchParams;
  const campusId =
    sp.campusId || s.campus?.id || (s.campuses.length === 1 ? s.campuses[0]?.id : undefined);
  const back = (
    <Link className="btn secondary" href="/academics/timetable/generator">
      Back
    </Link>
  );
  if (!hasFeature(s, 'timetable_generator'))
    return (
      <div className="stack">
        <PageHead title="Make a timetable" actions={back} />
        <p className="empty-state card">
          The Timetable Generator is part of the Standard plan and above.
        </p>
      </div>
    );
  if (!campusId)
    return (
      <div className="stack">
        <PageHead title="Make a timetable" sub="Choose the campus first." actions={back} />
        <ul className="card card-body plain">
          {s.campuses.map((c) => (
            <li key={c.id}>
              <Link href={`/academics/timetable/generator/new?campusId=${c.id}`}>{c.name}</Link>
            </li>
          ))}
        </ul>
      </div>
    );
  const setup = await apiGet<{
    classes: { id: string; name: string; subjects: { periodsPerWeek: number }[] }[];
  }>(`/timetable/scheduling?campusId=${campusId}`);
  const classes = (setup?.classes ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    periods: c.subjects.reduce((n, x) => n + x.periodsPerWeek, 0),
  }));
  return (
    <div className="stack">
      <PageHead
        title="Make a timetable"
        sub="Choose the classes. Set the periods each subject needs first under Scheduling setup."
        actions={
          <>
            <Link className="btn secondary" href="/academics/timetable/generator/setup">
              Scheduling setup
            </Link>
            {back}
          </>
        }
      />
      {classes.length === 0 ? (
        <p className="empty-state card">There are no classes in the current academic year yet.</p>
      ) : (
        <GenerateForm classes={classes} campusId={campusId} />
      )}
    </div>
  );
}
