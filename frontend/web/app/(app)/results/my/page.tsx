import { apiGet, brandOf, requireSession } from '../../../../lib/session';
import { PrintButton } from '../../people-ui';
import { PageHead } from '../../ui';
import { type Card, ReportCard } from '../report-card';

export const metadata = { title: 'My results' };

export default async function MyResults() {
  const session = await requireSession();
  const cards = (await apiGet<(Card & { studentUserId: string })[]>('/me/exam-results')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Results and report cards"
        sub="Published results only."
        actions={<PrintButton />}
      />
      {cards.length === 0 && (
        <p className="empty-state card">No results have been published yet.</p>
      )}
      {cards.map((c) => (
        <ReportCard key={`${c.studentUserId}${c.exam.name}`} c={c} brand={brandOf(session)} />
      ))}
    </div>
  );
}
