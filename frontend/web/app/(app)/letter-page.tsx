import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, forbiddenUnless, requirePermission } from '../../lib/session';
import { LetterForm, type LetterTemplate } from './letters-panel';
import { PageHead } from './ui';

/** Issue a letter to one student or staff member: the page their profile's "Issue a letter" opens. */
export async function LetterPage({
  userId,
  audience,
}: {
  userId: string;
  audience: 'student' | 'staff';
}) {
  const s = await requirePermission('people:read');
  forbiddenUnless(can(s, 'letters:issue'));
  const kind = audience === 'student' ? 'students' : 'staff';
  const [people, templates] = await Promise.all([
    apiGet<{ userId: string; name: string }[]>(`/people/${kind}`),
    apiGet<LetterTemplate[]>('/letters/templates'),
  ]);
  const person = (people ?? []).find((p) => p.userId === userId);
  if (!person) notFound();
  const back = `/${kind}/${userId}`;
  return (
    <div className="stack narrow-page">
      <Link className="back-link" href={back}>
        ← Back to {person.name}
      </Link>
      <PageHead
        title={`Issue a letter to ${person.name}`}
        sub="Pick the letter, fill in what it asks, then check the text before you issue it."
      />
      <section className="card card-body">
        <LetterForm userId={userId} audience={audience} templates={templates ?? []} back={back} />
      </section>
    </div>
  );
}
