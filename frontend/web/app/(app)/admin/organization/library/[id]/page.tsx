import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import { DataForm } from '../../../../kit';
import { PageHead, Pill } from '../../../../ui';
import { KIND, OrgTabs } from '../../head-office';

export const metadata = { title: 'Shared library item' };

interface Item {
  id: string;
  kind: string;
  title: string;
  payload: {
    body?: string;
    audience?: string;
    nodes?: { kind: string; title: string }[];
    skipped?: number;
  };
}
interface Lib {
  institutes: { id: string; name: string; campuses: { id: string; name: string }[] }[];
  items: { id: string; copies: { institutionId: string; institution: string }[] }[];
}

/** os-s10: read an item, then copy it into one institute (the copy is the institute's own). */
export default async function LibraryItem({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('org:reports');
  const { id } = await params;
  const [item, lib] = await Promise.all([
    apiGet<Item>(`/org/library/${id}`),
    apiGet<Lib>('/org/library'),
  ]);
  if (!item || !lib) notFound();
  const done = new Set(lib.items.find((i) => i.id === id)?.copies.map((c) => c.institutionId));
  const todo = lib.institutes.filter((i) => !done.has(i.id));
  const lessons = (item.payload.nodes ?? []).filter((n) => n.kind === 'lesson');
  return (
    <div className="stack narrow-page">
      <PageHead title={item.title} sub={KIND[item.kind]} />
      <OrgTabs active="/admin/organization/library" />
      <section className="card card-body stack-sm">
        {item.kind === 'course' ? (
          <>
            <p>
              {lessons.length} lesson{lessons.length === 1 ? '' : 's'}
              {item.payload.skipped
                ? `. ${item.payload.skipped} pictures, files or quizzes are not shared.`
                : '.'}
            </p>
            <ul>
              {lessons.map((l) => (
                <li key={l.title}>{l.title}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            {item.payload.audience && (
              <p>
                <Pill>{item.payload.audience === 'staff' ? 'For staff' : 'For students'}</Pill>
              </p>
            )}
            <pre className="plain-text">{item.payload.body}</pre>
          </>
        )}
      </section>
      <h2>Copy into an institute</h2>
      {todo.length === 0 ? (
        <p className="notice">Every institute already has a copy.</p>
      ) : (
        <DataForm
          endpoint={`/org/library/${id}/copy`}
          submit="Copy"
          done="Copied. The institute now has its own copy."
          fields={[
            {
              name: 'institutionId',
              label: 'Institute',
              type: 'select',
              required: true,
              options: todo.map((i) => ({ value: i.id, label: i.name })),
            },
            ...(item.kind === 'course' && todo.some((i) => i.campuses.length > 1)
              ? [
                  {
                    name: 'campusId',
                    label: 'Campus (only for an institute with several campuses)',
                    type: 'select' as const,
                    options: [
                      { value: '', label: 'The institute’s only campus' },
                      ...todo.flatMap((i) =>
                        i.campuses.length > 1
                          ? i.campuses.map((c) => ({ value: c.id, label: `${i.name}: ${c.name}` }))
                          : [],
                      ),
                    ],
                  },
                ]
              : []),
          ]}
        />
      )}
      {done.size > 0 && (
        <p className="hint">
          Already copied to{' '}
          {lib.institutes
            .filter((i) => done.has(i.id))
            .map((i) => i.name)
            .join(', ')}
          .
        </p>
      )}
    </div>
  );
}
