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

// What each plan offers, in plain words. Every card lists everything its plan includes. The API (plans.features + PlanGuard) is
// what enforces it; ungated features (certificates, letters, messages...) belong in BASIC.
// ponytail: copy lives here; move it to the plans table if the owner wants to edit it without a release.
const BASIC = [
  'Students, guardians, staff and alumni',
  'Classes, subjects, timetables and the calendar',
  'Daily and subject attendance, and homework',
  'Courses, assignments and quizzes with marks',
  'Exam results, class leaderboard and certificates in your own designs',
  "Bank-challan fee vouchers, Collect Fee and each student's fee record",
  'Messages with voice messages and files, announcements and notifications',
  'Rahbar assistant, letters, custom fields and year-end promotion',
  'Staff leave: apply, balances and approval', // os-s3
];
const STANDARD = [
  'Finance: fee structures, discounts and adjustments, fee collectors',
  'Income and expenses, financial overview and fee reminders',
  'Gradebook, teacher remarks, aptitude ratings and comment bank',
  'Staff attendance with face and location check-in',
  'Phone alerts: phone use in class hours',
  'Custom roles and permissions',
  'Library, incidents and requisitions',
  'HR: employment records, exit and clearance, appraisals and HR letters', // os-s3
  'Admissions: enquiries, pipeline, follow-ups, public enquiry form and enrolment', // os-s5
  'Communication hub: templates, audiences, scheduled messages, email, SMS and WhatsApp with delivery reports', // os-s6
  'Timetable Generator: a clash-free timetable made for you, checked, approved and published', // os-s7
];
const ENTERPRISE = [
  'Organizations: several schools, academies or colleges under one Super Admin and one bill',
  'Learning platform: online quizzes, revision, pathways, leaderboard and learning analytics',
  'Live Meetings: online classes with a whiteboard, recordings and live subtitles',
  'Discussions and the guardian child-progress view',
  'Play & Learn games',
  'Integrations: API keys and webhooks for your own software',
  // os-s8
  'Inventory and assets: stock, purchase orders, asset tags with QR labels, and write-offs',
  // os-s9
  'AI teacher tools: lesson plans, worksheets, exam questions and an academic assistant',
  // os-s10
  'Head office: organization dashboard, campus comparison, shared library, reports hub with scheduled reports, and franchise billing',
];
const COPY: Record<string, { tagline: string; points: string[] }> = {
  basic: { tagline: 'Everything an organization needs to run day to day.', points: BASIC },
  standard: {
    tagline: 'For a growing organization with a second branch.',
    points: [...BASIC, ...STANDARD, '60% fewer ads than Basic'],
  },
  enterprise: {
    tagline: 'For groups of institutes and a full learning platform.',
    points: [...BASIC, ...STANDARD, ...ENTERPRISE, 'No ads for anyone in your organization'],
  },
};

/** The public pricing ledger (pricing/page.tsx): each plan's own additions, so a column reads
 * "Everything in Basic, plus: …" instead of repeating the plan below it. */
export const PLAN_LEDGER: Record<
  string,
  { tagline: string; lead?: string; points: string[]; ads: string }
> = {
  basic: { tagline: COPY.basic.tagline, points: BASIC, ads: 'With ads' },
  standard: {
    tagline: COPY.standard.tagline,
    lead: 'Everything in Basic, plus:',
    points: STANDARD,
    ads: '60% fewer ads',
  },
  enterprise: {
    tagline: COPY.enterprise.tagline,
    lead: 'Everything in Standard, plus:',
    points: ENTERPRISE,
    ads: 'No ads for anyone',
  },
};

export const campuses = (max: number | null) =>
  max === null
    ? 'Unlimited campuses'
    : max === 1
      ? 'Main campus'
      : `Main campus + ${max - 1} sub-campus${max > 2 ? 'es' : ''}`;

/** Room for `n` under a plan limit (null = unlimited). */
const fits = (max: number | null, n: number) => max === null || n <= max;

/** The cheapest plan with room for these numbers, or undefined when none has. */
export function recommendPlan(
  plans: PlanView[],
  need: { students: number; teachers: number; campuses: number },
) {
  return [...plans]
    .sort((a, b) => a.monthlyMinor - b.monthlyMinor)
    .find(
      (p) =>
        fits(p.maxStudents, need.students) &&
        fits(p.maxTeachers, need.teachers) &&
        fits(p.maxCampuses, need.campuses),
    );
}

export interface SizeRange {
  label: string;
  /** The number sent and checked against plan limits: the range's top, or just past the last limit. */
  value: number;
}

/**
 * Range cards cut at the plans' own limits, so each range fits a plan exactly:
 * limits 180 and 450 give "Up to 180", "181–450" and "More than 450".
 */
export function sizeRanges(limits: (number | null)[], min: number): SizeRange[] {
  const cuts = [...new Set(limits.filter((n): n is number => n !== null))].sort((a, b) => a - b);
  const out: SizeRange[] = [];
  let lo = min;
  for (const max of cuts) {
    if (max < lo) continue;
    out.push({
      label: lo === max ? `${max}` : lo === min ? `Up to ${max}` : `${lo}–${max}`,
      value: max,
    });
    lo = max + 1;
  }
  out.push({ label: `More than ${lo - 1}`, value: lo });
  return out;
}

/** The plan cards, shared by the public pricing page and the in-app plan screen. */
export function PlanCards({
  plans,
  current,
  recommended = 'standard',
  action,
}: {
  plans: PlanView[];
  current?: string;
  /** The plan that gets the Recommended badge ('' for none). */
  recommended?: string;
  action: (p: PlanView) => ReactNode;
}) {
  return (
    <ul className="plan-cards">
      {plans.map((p) => {
        const c = COPY[p.key];
        return (
          <li key={p.key} className={`plan-card${p.key === current ? ' current' : ''}`}>
            <h3>
              {p.name}
              {p.key === recommended && <span className="plan-badge">Recommended</span>}
            </h3>
            {c && <p className="muted">{c.tagline}</p>}
            <p className="plan-price">
              <strong>{pkr(p.monthlyMinor)}</strong> per student a month
            </p>
            <p className="muted">
              + {pkr(p.enrollmentMinor)} one-time enrolment per new student (first month{' '}
              {pkr(p.enrollmentMinor + p.monthlyMinor)})
            </p>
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
