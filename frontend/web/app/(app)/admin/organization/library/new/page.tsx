import Link from 'next/link';
import { courseLabel } from '../../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import { DataForm } from '../../../../kit';
import { PageHead } from '../../../../ui';
import { OrgTabs } from '../../head-office';

export const metadata = { title: 'Add to the shared library' };

const KINDS = [
  ['letter_template', 'Letter template'],
  ['policy', 'Policy'],
  ['course', 'Course'],
] as const;

/** os-s10: add one thing to the library. A new page because each kind asks for different details. */
export default async function NewItem({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  const s = await requirePermission('org:reports');
  const asked = (await searchParams).kind;
  const kind = KINDS.find(([k]) => k === asked)?.[0] ?? 'letter_template';
  const courses =
    kind === 'course'
      ? ((await apiGet<
          {
            id: string;
            name: string;
            code: string | null;
            className: string | null;
            sectionName: string | null;
          }[]
        >('/courses')) ?? [])
      : [];
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Add to the shared library"
        sub="Pick what you are adding. You can copy it into any institute afterwards."
      />
      <OrgTabs active="/admin/organization/library" />
      <nav className="row" aria-label="Kind">
        {KINDS.map(([k, label]) => (
          <Link
            key={k}
            href={`/admin/organization/library/new?kind=${k}`}
            className={k === kind ? 'btn small' : 'btn small secondary'}
          >
            {label}
          </Link>
        ))}
      </nav>
      {kind === 'letter_template' && (
        <DataForm
          endpoint="/org/library"
          submit="Add letter template"
          goto="/admin/organization/library"
          extra={{ kind }}
          fields={[
            { name: 'title', label: 'Title', required: true, maxLength: 120 },
            {
              name: 'audience',
              label: 'For',
              type: 'select',
              required: true,
              options: [
                { value: 'student', label: 'Students' },
                { value: 'staff', label: 'Staff' },
              ],
            },
            {
              name: 'body',
              label: 'Letter text',
              type: 'textarea',
              required: true,
              maxLength: 6000,
              hint: 'Use the same {{placeholders}} as the Letters page. A spelling mistake inside {{ }} is refused.',
            },
          ]}
        />
      )}
      {kind === 'policy' && (
        <DataForm
          endpoint="/org/library"
          submit="Add policy"
          goto="/admin/organization/library"
          extra={{ kind }}
          fields={[
            { name: 'title', label: 'Title', required: true, maxLength: 120 },
            {
              name: 'body',
              label: 'Policy text',
              type: 'textarea',
              required: true,
              maxLength: 20000,
            },
          ]}
        />
      )}
      {kind === 'course' && (
        <>
          <p className="notice">
            This takes a copy of the lessons (text and links) of a course in{' '}
            <strong>{s.institutionName}</strong>, the institute you are working in. Pictures, files
            and quizzes are not shared. To share a course from another institute, switch to it from
            the institute menu at the top first.
          </p>
          <DataForm
            endpoint="/org/library"
            submit="Add course"
            goto="/admin/organization/library"
            extra={{ kind, institutionId: s.institutionId }}
            fields={[
              {
                name: 'courseId',
                label: 'Course',
                type: 'select',
                required: true,
                options: courses.map((c) => ({
                  value: c.id,
                  label: c.code ? `${courseLabel(c)} (${c.code})` : courseLabel(c),
                })),
              },
              { name: 'title', label: 'Title in the library (optional)', maxLength: 120 },
            ]}
          />
        </>
      )}
    </div>
  );
}
