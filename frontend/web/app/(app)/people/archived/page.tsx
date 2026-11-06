import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Table } from '../../ui';

export const metadata = { title: 'Archived Accounts' };

export default async function ArchivedPage() {
  await requirePermission('people:manage');
  const [students, staff] = await Promise.all([
    apiGet<{ userId: string; name: string; username: string | null }[]>(
      '/people/students?archived=true',
    ),
    apiGet<{ userId: string; name: string; email: string | null; role: string }[]>(
      '/people/staff?archived=true',
    ),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Archived Accounts"
        sub="Archived people cannot sign in, but all their academic and fee records are kept. Restore them at any time."
      />
      <h2>Students</h2>
      <Table
        rows={students ?? []}
        id={(x) => x.userId}
        empty="No archived students."
        cols={[
          { h: 'Name', r: (x) => x.name },
          { h: 'Username', r: (x) => x.username ?? '—' },
          {
            h: '',
            right: true,
            r: (x) => (
              <ActionButton label="Restore" endpoint={`/people/student/${x.userId}/restore`} />
            ),
          },
        ]}
      />
      <h2>Staff</h2>
      <Table
        rows={staff ?? []}
        id={(x) => x.userId}
        empty="No archived staff."
        cols={[
          { h: 'Name', r: (x) => x.name },
          { h: 'Role', r: (x) => x.role },
          {
            h: '',
            right: true,
            r: (x) => (
              <ActionButton label="Restore" endpoint={`/people/staff/${x.userId}/restore`} />
            ),
          },
        ]}
      />
    </div>
  );
}
