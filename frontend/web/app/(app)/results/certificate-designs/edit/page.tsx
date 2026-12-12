import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { type Design, DesignEditor } from '../designer';

export const metadata = { title: 'Certificate design' };

/** A new certificate design, or `?id=` an existing one. */
export default async function EditDesignPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  await requirePermission('results:manage');
  const { id } = await searchParams;
  const design = id
    ? ((await apiGet<Design[]>('/certificates/designs')) ?? []).find((d) => d.id === id)
    : null;
  if (design === undefined) notFound();
  return (
    <div className="stack">
      <Link className="back-link" href="/results/certificate-designs">
        ← Back to Certificate designs
      </Link>
      <PageHead
        title="Certificate design"
        sub="Upload the picture, then drag each piece of text into place."
      />
      <DesignEditor design={design} />
    </div>
  );
}
