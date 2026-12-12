import Link from 'next/link';
import { priceToday } from '../../../lib/pricing';
import { apiGet, requirePermission } from '../../../lib/session';
import type { Def } from '../custom-values';
import { StoreForm } from './store-form';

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
  const [classes, students, defs] = await Promise.all([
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
  ]);
  // Added before the Student Store and on no quote yet: they can join a quote as they are.
  const waiting = (students ?? []).filter(
    (s) =>
      s.status === 'pending_payment' && !s.quote && (!existing || s.campusId === existing.campusId),
  );
  const campusName = (id: string) =>
    session.campuses.length > 1 ? session.campuses.find((c) => c.id === id)?.name : undefined;
  const owner = session.roles.includes('owner');
  return (
    <div className="stack">
      {forms !== undefined && (
        <Link className="back-link" href="/store">
          ← Change how many students
        </Link>
      )}
      <div className="page-head">
        <h1>{existing ? `Add students to ${existing.label}` : 'Student Store'}</h1>
        <p>
          {existing
            ? `Tick students who are already added, or fill in new ones. ${existing.label} is re-priced${owner ? ' and stays with Edura' : ' and goes to your super admin again'}.`
            : `Choose how many students you want to enrol, fill in a form for each, and post the quote.${owner ? ' Your quotes go straight to Edura for payment.' : ' Your super admin approves it before it goes to Edura for payment.'}`}{' '}
          Students can sign in once the payment is approved.
        </p>
      </div>
      <StoreForm
        schoolCode={session.institutionSlug ?? ''}
        price={priceToday(session.plan ?? { enrollmentMinor: 2000, monthlyMinor: 3000 })}
        classes={(classes ?? []).map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` }))}
        customFields={defs ?? []}
        quote={existing ? { id: existing.id, label: existing.label } : null}
        forms={forms}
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
