import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Comment Bank' };

export default async function Comments() {
  const s = await requirePermission('results:read');
  const rows =
    (await apiGet<{ id: string; category: string; text: string }[]>('/results/comments')) ?? [];
  const write = s.permissions.includes('results:enter');
  return (
    <div className="stack">
      <PageHead
        title="Comment Bank"
        sub="Reusable comments for report cards: positive, improvement, academic, behaviour and your own."
      />
      <div className={write ? 'page-split' : undefined}>
        <Table
          title="Comments"
          unit={['comment', 'comments']}
          rows={rows}
          id={(r) => r.id}
          empty="No comments yet."
          cols={[
            { h: 'Category', r: (r) => <Pill>{r.category}</Pill> },
            { h: 'Comment', r: (r) => r.text },
            ...(write
              ? [
                  {
                    h: '',
                    right: true,
                    r: (r: (typeof rows)[number]) => (
                      <ActionButton
                        label="Delete"
                        tone="danger"
                        method="DELETE"
                        endpoint={`/results/comments/${r.id}`}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
        {write && (
          <div className="side-stack">
            <SideCard icon="chat" title="Add a comment">
              <DataForm
                endpoint="/results/comments"
                campus="shared"
                submit="+ Add comment"
                fields={[
                  {
                    name: 'category',
                    label: 'Category',
                    type: 'select',
                    required: true,
                    options: ['positive', 'improvement', 'academic', 'behavior', 'custom'].map(
                      (c) => ({
                        value: c,
                        label: c,
                      }),
                    ),
                  },
                  {
                    name: 'text',
                    label: 'Comment',
                    type: 'textarea',
                    required: true,
                    maxLength: 500,
                  },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}
