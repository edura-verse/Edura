import Link from 'next/link';
import { apiGet, hasFeature, requirePermission } from '../../../../../../lib/session';
import { PageHead } from '../../../../ui';
import type { Period } from '../shared';
import {
  FixedForm,
  RequirementsForm,
  RoomsForm,
  type SetupClass,
  type SetupFixed,
  type SetupRoom,
  type SetupTeacher,
  TeachersForm,
} from './setup-forms';

export const metadata = { title: 'Scheduling setup' };

interface Setup {
  campusId: string;
  workingDays: number[];
  periods: Period[];
  classes: SetupClass[];
  rooms: SetupRoom[];
  teachers: SetupTeacher[];
  fixed: SetupFixed[];
}

export default async function SetupPage({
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
      Back to the generator
    </Link>
  );
  if (!hasFeature(s, 'timetable_generator'))
    return (
      <div className="stack">
        <PageHead title="Scheduling setup" actions={back} />
        <p className="empty-state card">
          The Timetable Generator is part of the Standard plan and above.
        </p>
      </div>
    );
  if (!campusId)
    return (
      <div className="stack">
        <PageHead title="Scheduling setup" sub="Choose the campus to set up." actions={back} />
        <ul className="card card-body plain">
          {s.campuses.map((c) => (
            <li key={c.id}>
              <Link href={`/academics/timetable/generator/setup?campusId=${c.id}`}>{c.name}</Link>
            </li>
          ))}
        </ul>
      </div>
    );
  const setup = await apiGet<Setup>(`/timetable/scheduling?campusId=${campusId}`);
  if (!setup)
    return (
      <div className="stack">
        <PageHead title="Scheduling setup" actions={back} />
        <p className="empty-state card">Scheduling setup could not be loaded.</p>
      </div>
    );
  const teachingPeriods = setup.periods.filter((p) => !p.isBreak).length;
  const slotsPerWeek = teachingPeriods * setup.workingDays.length;
  return (
    <div className="stack">
      <PageHead
        title="Scheduling setup"
        sub={`${s.campuses.find((c) => c.id === campusId)?.name ?? 'Campus'}: ${setup.workingDays.length} working days, ${teachingPeriods} teaching periods a day. Change the working days under Settings and the periods under Timetables.`}
        actions={back}
      />
      <h2>Periods each subject needs</h2>
      <RequirementsForm classes={setup.classes} slotsPerWeek={slotsPerWeek} />
      <h2>Teachers: limits and free hours</h2>
      <TeachersForm
        teachers={setup.teachers}
        periods={setup.periods}
        days={setup.workingDays}
        campusId={campusId}
      />
      <h2>Rooms</h2>
      <RoomsForm rooms={setup.rooms} />
      <h2>Fixed lessons</h2>
      <FixedForm
        fixed={setup.fixed}
        classes={setup.classes}
        periods={setup.periods}
        days={setup.workingDays}
        teachers={setup.teachers}
        rooms={setup.rooms}
        campusId={campusId}
      />
    </div>
  );
}
