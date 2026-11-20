import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type Badge, BadgeAdmin } from './badge-admin';

export const metadata = { title: 'Badges' };

export default async function BadgesPage() {
  await requirePermission('settings:manage');
  const badges = (await apiGet<Badge[]>('/learning/badges')) ?? [];
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/learning">← Learning</Link>
        </p>
      </div>
      <PageHead
        title="Badges"
        sub="Students earn a badge automatically when the measure reaches the number. You can add your own, change the numbers, or switch one off."
      />
      <BadgeAdmin badges={badges} />
    </div>
  );
}
