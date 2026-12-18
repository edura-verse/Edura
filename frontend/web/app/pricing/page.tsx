import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { pkr } from '../../lib/format';
import { apiGet } from '../../lib/session';
import { campuses, PLAN_LEDGER, type PlanView } from '../plan-cards';
import { Arrow, SectionLabel, Stamp } from '../register-bits';
import { SiteShell } from '../site-shell';

export const metadata = {
  title: 'Pricing',
  description:
    'Edura plans for schools, academies and colleges: pay per student, start with a 14-day free trial, move up when you need more.',
};

/** The plan with the RECOMMENDED stamp. */
const RECOMMENDED = 'standard';
/** The worked example in the margin: this many students on the recommended plan. */
const EXAMPLE_STUDENTS = 300;

const rupees = (minor: number) => (minor / 100).toLocaleString('en-PK');

// Figma "edura", frame "Pricing · Register direction": the plans as columns of a ledger.
export default async function Pricing() {
  const plans = (await apiGet<PlanView[]>('/billing/plans')) ?? [];
  const rec = plans.find((p) => p.key === RECOMMENDED);
  const recIndex = plans.findIndex((p) => p.key === RECOMMENDED);
  return (
    <SiteShell>
      <section className="rg-section" style={{ paddingTop: 88 }}>
        <div className="rg-wrap">
          <SectionLabel n="§ Pricing">Pay per student</SectionLabel>
          <div className="rg-pricing-head">
            <div>
              <h1 className="rg-display-l">
                Simple per-student pricing.
                <br />
                Teachers are always free.
              </h1>
              <p className="rg-body-l">
                Every plan starts with a 14-day free trial of that plan. Pay only for active
                students, and keep all your data when you change plan.
              </p>
            </div>
            {rec && (
              <p className="rg-sum">
                <span className="rg-hand">
                  a school of {EXAMPLE_STUDENTS} students
                  <br />
                  on {rec.name}:
                </span>
                <span className="rg-hand">
                  {EXAMPLE_STUDENTS} × PKR {rupees(rec.monthlyMinor)} = PKR{' '}
                  {rupees(EXAMPLE_STUDENTS * rec.monthlyMinor)}
                  <br />a month
                </span>
              </p>
            )}
          </div>

          {plans.length ? (
            <>
              <div className="rg-ledger-wrap">
                {recIndex >= 0 && (
                  <Stamp
                    className="rg-rec-stamp"
                    tilt={-6}
                    // Over the top-right of the recommended column (register.css places it).
                    vars={{ '--col': recIndex, '--cols': plans.length }}
                  >
                    Recommended
                  </Stamp>
                )}
                <div className="rg-scroll">
                  <table className="rg-ledger">
                    <caption className="sr-only">Plans and prices</caption>
                    <colgroup>
                      <col />
                      {plans.map((p) => (
                        <col key={p.key} />
                      ))}
                    </colgroup>
                    <thead>
                      <tr>
                        <td />
                        {plans.map((p) => (
                          <th
                            key={p.key}
                            scope="col"
                            className={p.key === RECOMMENDED ? 'rec' : undefined}
                          >
                            <strong>{p.name}</strong>
                            <span>{PLAN_LEDGER[p.key]?.tagline}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <Row label="Per student / month" className="price" plans={plans}>
                        {(p) => (
                          <span className="rg-price">
                            <span className="rg-mono">PKR</span>
                            <b>{rupees(p.monthlyMinor)}</b>
                          </span>
                        )}
                      </Row>
                      <Row label="Enrolment (once)" plans={plans}>
                        {(p) => `${pkr(p.enrollmentMinor)} per new student`}
                      </Row>
                      <Row label="First month" plans={plans}>
                        {(p) => pkr(p.enrollmentMinor + p.monthlyMinor)}
                      </Row>
                      <Row label="Campuses" plans={plans}>
                        {(p) => campuses(p.maxCampuses)}
                      </Row>
                      <Row label="Size" className="size" plans={plans}>
                        {(p) => (
                          <>
                            {p.maxStudents === null
                              ? 'Unlimited students'
                              : `Up to ${p.maxStudents} students`}
                            {p.maxTeachers !== null && (
                              <small>up to {p.maxTeachers} teachers</small>
                            )}
                          </>
                        )}
                      </Row>
                      <Row label="Ads" plans={plans}>
                        {(p) => PLAN_LEDGER[p.key]?.ads ?? ''}
                      </Row>
                    </tbody>
                    <tfoot>
                      <tr>
                        <td />
                        {plans.map((p) => (
                          <td key={p.key} className={p.key === RECOMMENDED ? 'rec' : undefined}>
                            <Link
                              className={p.key === RECOMMENDED ? 'rg-btn' : 'rg-btn secondary'}
                              href={`/signup?plan=${p.key}`}
                              aria-label={`Claim free trial of ${p.name}`}
                            >
                              Claim free trial
                              <Arrow />
                            </Link>
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              <h2 className="rg-display-m" style={{ marginTop: 80 }}>
                What each plan includes
              </h2>
              <div className="rg-includes">
                <span aria-hidden="true" />
                {plans.map((p) => {
                  const c = PLAN_LEDGER[p.key];
                  return (
                    <ul key={p.key} aria-label={`${p.name} includes`}>
                      {c?.lead && <li className="lead">{c.lead}</li>}
                      {c?.points.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="rg-body-l" style={{ marginTop: 48 }}>
              Prices could not be loaded. Please try again shortly.
            </p>
          )}

          <div className="rg-small-print">
            <p className="rg-body-s">
              Every plan includes sign-in with two-step verification, the dashboard, messages,
              notifications, the calendar, the Rahbar assistant, and the student and guardian
              portals. Teacher and staff accounts are free. Prices are in Pakistani rupees.
            </p>
            <span className="rg-hand">no card needed for the trial</span>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}

/** One ledger row: a mono label, then one cell per plan. */
function Row({
  label,
  className,
  plans,
  children,
}: {
  label: string;
  className?: string;
  plans: PlanView[];
  children: (p: PlanView) => ReactNode;
}) {
  return (
    <tr className={className}>
      <th scope="row">{label}</th>
      {plans.map((p) => (
        <Fragment key={p.key}>
          <td className={p.key === RECOMMENDED ? 'rec' : undefined}>{children(p)}</td>
        </Fragment>
      ))}
    </tr>
  );
}
