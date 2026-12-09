import type { ReactNode } from 'react';
import { pkr } from '../lib/format';

/** GET /v1/billing/plans: prices and limits come from the database, never from this file. */
export interface PlanView {
  key: string;
  name: string;
  features: string[];
  maxCampuses: number | null;
  maxStudents: number | null;
  maxTeachers: number | null;
  enrollmentMinor: number;
  monthlyMinor: number;
}

// Every feature of each plan, in plain words (each plan lists all it includes, not just what it
// adds). The API (plans.features + PlanGuard) is what enforces it.
// ponytail: copy lives here; move it to the plans table if the owner wants to edit it without a release.
const BASIC = [
  'Students, guardians and staff',
  'Classes, subjects, terms and timetables',
  'Student attendance and homework',
  'Courses, assignments and quizzes with marks',
  'Exam results and report cards',
  'Fee vouchers, receipts and balances',
  'Announcements and year-end promotion',
];
const STANDARD = [
  ...BASIC,
  'Finance: fee structures, adjustments, collectors, income and expenses, fee reminders',
  'Gradebook, teacher remarks, aptitude ratings and comment bank',
  'Staff attendance with face and location check-in',
  'Phone alerts: phone use in school hours',
  'Custom roles and permissions',
  'Library, incidents and requisitions',
];
const COPY: Record<string, { tagline: string; points: string[] }> = {
  free: { tagline: 'Free for small schools, up to 50 students.', points: BASIC },
  basic: { tagline: 'Everything a school needs to run day to day.', points: BASIC },
  standard: { tagline: 'For a growing school with a second branch.', points: STANDARD },
  enterprise: {
    tagline: 'For school groups and a full learning platform.',
    points: [
      ...STANDARD,
      'Organizations: several schools or colleges under one Super Admin and one bill',
      'Learning platform: online quizzes, revision, pathways, leaderboard and learning analytics',
      'Discussions and the guardian child-progress view',
      'Early Literacy',
      'Play & Learn games',
      'Live Meetings: online classes with a shared whiteboard',
    ],
  },
};

const campuses = (max: number | null) =>
  max === null
    ? 'Unlimited campuses'
    : max === 1
      ? 'Main campus'
      : `Main campus + ${max - 1} sub-campus${max > 2 ? 'es' : ''}`;

/** The plan cards, shared by the public pricing page and the in-app plan screen. */
export function PlanCards({
  plans,
  current,
  action,
}: {
  plans: PlanView[];
  current?: string;
  action: (p: PlanView) => ReactNode;
}) {
  return (
    <ul className="plan-cards">
      {plans.map((p) => {
        const c = COPY[p.key];
        return (
          <li key={p.key} className={`plan-card${p.key === current ? ' current' : ''}`}>
            <h3>{p.name}</h3>
            {c && <p className="muted">{c.tagline}</p>}
            {p.monthlyMinor === 0 && p.enrollmentMinor === 0 ? (
              <p className="plan-price">
                <strong>Free</strong>
              </p>
            ) : (
              <>
                <p className="plan-price">
                  <strong>{pkr(p.monthlyMinor)}</strong> per student a month
                </p>
                <p className="muted">
                  + {pkr(p.enrollmentMinor)} one-time enrolment per new student (first month{' '}
                  {pkr(p.enrollmentMinor + p.monthlyMinor)})
                </p>
              </>
            )}
            <div className="plan-action">{action(p)}</div>
            <ul className="plan-points">
              <li>{campuses(p.maxCampuses)}</li>
              <li>
                {p.maxStudents === null ? 'Unlimited students' : `Up to ${p.maxStudents} students`}
                {p.maxTeachers !== null && `, up to ${p.maxTeachers} teachers`}
              </li>
              {c?.points.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
