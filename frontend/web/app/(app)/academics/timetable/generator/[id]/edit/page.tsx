import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { apiGet, hasFeature, requirePermission } from '../../../../../../../lib/session';
import { PageHead } from '../../../../../ui';
import type { Period, VersionDetail } from '../../shared';
import { type DraftEntry, DraftGrid } from './draft-grid';

export const metadata = { title: 'Edit a timetable draft' };

interface Setup {
  classes: {
    id: string;
    name: string;
    subjects: { subjectId: string; subject: string; teacherUserId: string | null }[];
  }[];
  teachers: { userId: string; name: string }[];
  rooms: { id: string; name: string }[];
}

export default async function EditDraftPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ classId?: string }>;
}) {
  const s = await requirePermission('academics:manage');
  const { id } = await params;
  const { classId } = await searchParams;
  if (!hasFeature(s, 'timetable_generator')) notFound();
  const v = await apiGet<VersionDetail>(`/timetable/versions/${id}`);
  if (!v) notFound();
  // Only a draft can be changed; everything else is shown on the version page.
  if (v.status !== 'draft' || v.generationStatus === 'queued' || v.generationStatus === 'running')
    redirect(`/academics/timetable/generator/${id}`);
  const setup = await apiGet<Setup>(`/timetable/scheduling?campusId=${v.campusId}`);
  const classes = (setup?.classes ?? []).filter(
    (c) => !v.params.classIds || v.params.classIds.includes(c.id),
  );
  const cls = classes.find((c) => c.id === classId);
  const check = await apiGet<{ hard: string[]; missing: string[] }>(
    `/timetable/versions/${id}/check`,
  );
  const entries = cls
    ? ((await apiGet<DraftEntry[]>(`/timetable/versions/${id}/entries?classId=${cls.id}`)) ?? [])
    : [];
  return (
    <div className="stack">
      <PageHead
        title={`Edit: ${v.name}`}
        sub="Change lessons by hand. Every change is checked at once: double-bookings, closed days and rooms that are too small are refused."
        actions={
          <Link className="btn secondary" href={`/academics/timetable/generator/${id}`}>
            Back to the version
          </Link>
        }
      />
      <form className="inline-form form card card-body" method="get">
        <label>
          Class
          <select name="classId" defaultValue={classId ?? ''}>
            <option value="">—</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Edit this class
        </button>
      </form>
      {cls ? (
        <DraftGrid
          key={cls.id}
          versionId={id}
          classId={cls.id}
          days={v.days}
          periods={v.periods as Period[]}
          entries={entries}
          subjects={cls.subjects}
          teachers={(setup?.teachers ?? []).map((t) => ({ id: t.userId, name: t.name }))}
          rooms={setup?.rooms ?? []}
          check={check}
        />
      ) : (
        <p className="empty-state card">Choose a class to edit its lessons in this draft.</p>
      )}
    </div>
  );
}
