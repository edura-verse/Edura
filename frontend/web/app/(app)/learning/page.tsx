import Link from 'next/link';
import { apiGet, can, requirePermission } from '../../../lib/session';
import { PageHead, Stat } from '../ui';
import { AwardForm } from './award-form';

export const metadata = { title: 'Learning' };

interface O {
  totals: {
    courses: number;
    enrollments: number;
    activeThisWeek: number;
    averageResult: number | null;
  };
  courses: {
    id: string;
    name: string;
    teacher: string | null;
    enrolled: number;
    activeThisWeek: number;
    lessonCompletion: number;
    averageResult: number | null;
  }[];
}

export default async function LearningOverviewPage() {
  const session = await requirePermission('assessments:read');
  const o = await apiGet<O>('/learning/analytics/overview');
  return (
    <div className="stack">
      <PageHead
        title="Learning"
        sub="How courses are going across your campus: lesson completion, activity and results."
        actions={
          can(session, 'settings:manage') ? (
            <Link className="btn secondary" href="/learning/badges">
              Badges
            </Link>
          ) : undefined
        }
      />
      {o && (
        <dl className="stats">
          <Stat label="Courses" value={o.totals.courses} icon="courses" />
          <Stat label="Enrolments" value={o.totals.enrollments} icon="students" hue="teal" />
          <Stat
            label="Active this week"
            value={o.totals.activeThisWeek}
            icon="attendance"
            hue="green"
          />
          <Stat
            label="Average result"
            value={o.totals.averageResult === null ? '—' : `${o.totals.averageResult}%`}
            icon="chart"
            hue="orange"
          />
        </dl>
      )}
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Course</th>
                <th>Teacher</th>
                <th>Learners</th>
                <th>Active this week</th>
                <th>Lessons finished</th>
                <th>Average result</th>
              </tr>
            </thead>
            <tbody>
              {(o?.courses ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No courses yet.
                  </td>
                </tr>
              )}
              {o?.courses.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/courses/${c.id}/analytics`}>{c.name}</Link>
                  </td>
                  <td>{c.teacher ?? '—'}</td>
                  <td>{c.enrolled}</td>
                  <td>{c.activeThisWeek}</td>
                  <td>{c.lessonCompletion}%</td>
                  <td>{c.averageResult === null ? '—' : `${c.averageResult}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {can(session, 'assessments:manage') && <AwardForm />}
    </div>
  );
}
