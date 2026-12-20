import Link from 'next/link';
import { priceToday } from '../../../lib/pricing';
import { apiGet, requirePermission } from '../../../lib/session';
import type { Def } from '../custom-values';
import type { Quote } from '../quotes/quote-types';
import { type OpenQuote, StoreForm } from './store-form';

/**
 * Buy student places: choose how many students (/store), fill one enrolment form each
 * (/store/forms, `forms`), post a quote (spec 2026-11-09). `?quote=<id>` adds students to a quote
 * that is not yet approved.
 */
export async function StoreView({ quote, forms }: { quote?: string; forms?: number }) {
  const session = await requirePermission('people:manage');
  const existing = quote
    ? await apiGet<{ id: string; label: string; campusId: string; status: string }>(
        `/quotes/${encodeURIComponent(quote)}`,
      )
    : null;
  const owner = session.roles.includes('owner');
  const campusName = (id: string) =>
    session.campuses.length > 1 ? session.campuses.find((c) => c.id === id)?.name : undefined;
  const [classes, students, defs, quotes] = await Promise.all([
    // The class field: the current year's classes (the student is placed there once paid for).
    apiGet<{ id: string; name: string; sectionName: string }[]>('/academics/classes'),
    apiGet<
      {
        userId: string;
        name: string;
        username: string | null;
        status: string;
        className: string | null;
        campusId: string;
        quote: unknown;
      }[]
    >('/people/students'),
    apiGet<Def[]>('/custom-fields?audience=student'),
    // Earlier quotes not approved yet: a new quote can be merged into one of them. A quote Edura
    // returned is left out, it has to be fixed on its own page first. Merging sends a quote back
    // for approval, so a campus administrator is only offered quotes still waiting for the super
    // admin: one already with Edura may be paid, and only the super admin sees how to pay.
    existing ? null : apiGet<(Quote & { campusId: string })[]>('/quotes'),
  ]);
  const open: OpenQuote[] = (quotes ?? []).flatMap((q) =>
    q.kind === 'students' && (q.status === 'awaiting_owner' || (owner && q.status === 'submitted'))
      ? [
          {
            id: q.id,
            label: q.label,
            campusId: q.campusId,
            campus: campusName(q.campusId) ?? '',
            students: q.students,
            totalMinor: q.totalMinor,
            status: q.status,
          },
        ]
      : [],
  );
  // Added before the Student Store and on no quote yet: they can join a quote as they are.
  const waiting = (students ?? []).filter(
    (s) =>
      s.status === 'pending_payment' && !s.quote && (!existing || s.campusId === existing.campusId),
  );
  const plan = session.plan ?? { enrollmentMinor: 2000, monthlyMinor: 3000 };
  const head = (
    <div className="page-head">
      <h1>{existing ? `Add students to ${existing.label}` : 'Student Store'}</h1>
      <p>
        {existing
          ? `Tick students who are already added, or fill in new ones. ${existing.label} is re-priced${owner ? ' and stays with Edura' : ' and goes to your super admin again'}.`
          : `Choose how many students you want to enrol, fill in a form for each, and post the quote.${owner ? ' Your quotes go straight to Edura for payment.' : ' Your super admin approves it before it goes to Edura for payment.'}`}{' '}
        Students can sign in once the payment is approved.
      </p>
    </div>
  );
  const header = existing ? (
    head
  ) : (
    <div className="page-head-row">
      {head}
      <div className="row">
        <Link className="btn ghost" href="/quotes">
          My quotes
        </Link>
      </div>
    </div>
  );
  return (
    <div className="stack">
      {forms !== undefined && (
        <Link className="back-link" href="/store">
          ← Change how many students
        </Link>
      )}
      {header}
      <StoreForm
        schoolCode={session.institutionSlug ?? ''}
        price={{
          ...priceToday(plan),
          monthlyMinor: plan.monthlyMinor,
        }}
        classes={(classes ?? []).map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` }))}
        customFields={defs ?? []}
        quote={existing ? { id: existing.id, label: existing.label } : null}
        forms={forms}
        open={open}
        waiting={waiting.map((s) => ({
          userId: s.userId,
          name: s.name,
          detail: [s.username && `@${s.username}`, s.className, campusName(s.campusId)]
            .filter(Boolean)
            .join(' · '),
        }))}
      />
    </div>
  );
}
