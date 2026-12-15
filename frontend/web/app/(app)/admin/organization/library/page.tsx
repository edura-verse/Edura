import Link from 'next/link';
import { fmtDay } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton } from '../../../kit';
import { ActionLink, PageHead, Pill, Table } from '../../../ui';
import { KIND, NoAccess, OrgTabs } from '../head-office';

export const metadata = { title: 'Shared Library' };

interface Item {
  id: string;
  kind: 'letter_template' | 'message_template' | 'policy' | 'course';
  title: string;
  preview: string;
  createdAt: string;
  copies: { institutionId: string; institution: string }[];
}
interface Lib {
  institutes: { id: string; name: string }[];
  items: Item[];
}

/** os-s10: things head office writes once and copies into institutes. A copy, so each institute stays separate. */
export default async function Library() {
  await requirePermission('org:reports');
  const d = await apiGet<Lib>('/org/library');
  return (
    <div className="stack">
      <PageHead
        title="Shared Library"
        sub="Letter templates, policies and courses written once at head office. Copying one into an institute gives that institute its own copy to use and edit; later changes here do not reach copies already made."
        actions={<ActionLink href="/admin/organization/library/new">Add to library</ActionLink>}
      />
      <OrgTabs active="/admin/organization/library" />
      {!d ? (
        <NoAccess />
      ) : (
        <Table
          rows={d.items}
          id={(r) => r.id}
          empty="Nothing in the library yet. Add a letter template, a policy or a course."
          cols={[
            {
              h: 'Title',
              r: (r) => <Link href={`/admin/organization/library/${r.id}`}>{r.title}</Link>,
            },
            { h: 'Kind', r: (r) => <Pill>{KIND[r.kind]}</Pill> },
            { h: 'Added', r: (r) => fmtDay(r.createdAt) },
            {
              h: 'Copied to',
              r: (r) =>
                r.copies.length
                  ? `${r.copies.length} of ${d.institutes.length}: ${r.copies.map((c) => c.institution).join(', ')}`
                  : 'Not copied yet',
            },
            {
              h: '',
              right: true,
              r: (r) => (
                <span className="row">
                  <ActionLink href={`/admin/organization/library/${r.id}`}>Open</ActionLink>
                  <ActionButton
                    label="Remove"
                    method="DELETE"
                    endpoint={`/org/library/${r.id}`}
                    confirm={`Remove "${r.title}" from the library? Copies already made stay where they are.`}
                    tone="danger"
                  />
                </span>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
