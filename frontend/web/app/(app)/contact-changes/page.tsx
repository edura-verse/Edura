import { apiGet, forbiddenUnless, requireSession } from '../../../lib/session';
import { PageHead } from '../ui';
import { type ChangeRequest, Requests } from './requests';

export const metadata = { title: 'Contact changes' };

/** Wrong emails and numbers reported at first sign-in. The Super Admin's page (the API checks). */
export default async function ContactChanges() {
  const s = await requireSession();
  forbiddenUnless(s.roles.includes('owner'));
  const rows = await apiGet<ChangeRequest[]>('/people/contact-changes');
  return (
    <div className="stack">
      <PageHead
        title="Contact changes"
        sub="A person whose email or number was entered wrongly asks here. Approve, correct or decline. They confirm the new one with a code."
      />
      {rows === null ? (
        <p role="alert" className="alert">
          Could not load the requests. Try again in a moment.
        </p>
      ) : (
        <Requests rows={rows} />
      )}
    </div>
  );
}
