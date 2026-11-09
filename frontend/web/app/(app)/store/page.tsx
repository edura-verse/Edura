import { perStudentToday } from '../../../lib/pricing';
import { apiGet, requirePermission } from '../../../lib/session';
import { StoreForm } from './store-form';

export const metadata = { title: 'Student Store' };

/**
 * Buy student places: choose how many students, fill one enrolment form each, post a quote
 * (spec 2026-11-09). `?quote=<id>` adds students to a quote that is not yet approved.
 */
export default async function StorePage({
  searchParams,
}: {
  searchParams: Promise<{ quote?: string }>;
}) {
  const session = await requirePermission('people:manage');
  const { quote } = await searchParams;
  const existing = quote
    ? await apiGet<{ id: string; label: string; campus: string; status: string }>(
        `/quotes/${encodeURIComponent(quote)}`,
      )
    : null;
  // The class field: the current year's classes (the student is placed there once paid for).
  const classes =
    (await apiGet<{ id: string; name: string; sectionName: string }[]>('/academics/classes')) ?? [];
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{existing ? `Add students to ${existing.label}` : 'Student Store'}</h1>
        <p>
          Choose how many students you want to enrol, fill in a form for each, and post the quote.
          {session.roles.includes('owner')
            ? ' Your quotes go straight to Edura for payment.'
            : ' Your super admin approves it before it goes to Edura for payment.'}{' '}
          Students can sign in once the payment is approved.
        </p>
      </div>
      <StoreForm
        schoolCode={session.institutionSlug ?? ''}
        perStudentMinor={perStudentToday()}
        classes={classes.map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` }))}
        quote={existing ? { id: existing.id, label: existing.label } : null}
      />
    </div>
  );
}
