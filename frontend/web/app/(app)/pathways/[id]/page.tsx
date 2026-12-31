import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { type Detail, PathwayManager } from './pathway-manager';

export const metadata = { title: 'Pathway' };

export default async function PathwayPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('assessments:read');
  const id = (await params).id;
  const d = await apiGet<Detail>(`/pathways/${id}`);
  if (!d) notFound();
  const courses =
    (await apiGet<
      { id: string; name: string; className: string | null; sectionName: string | null }[]
    >('/courses')) ?? [];
  const classes = (await apiClasses()) ?? [];
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/pathways">← Pathways</Link>
        </p>
      </div>
      <PageHead title={d.pathway.title} sub={d.pathway.description ?? undefined} />
      <PathwayManager
        id={id}
        d={d}
        courses={courses}
        classes={classes}
        canManage={can(session, 'assessments:manage')}
      />
    </div>
  );
}
