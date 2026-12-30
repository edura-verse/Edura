import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Roles & Permissions' };

interface Role {
  id: string;
  key: string;
  name: string;
  isSystem: boolean;
  permissions: string[];
}

const WHAT: Record<string, string> = {
  read: 'View',
  manage: 'Create, edit, delete',
  mark: 'Mark',
  enter: 'Enter marks',
  approve: 'Approve',
  publish: 'Publish',
};

export default async function RolesPage() {
  const s = await requirePermission('roles:read');
  const roles = (await apiGet<Role[]>('/roles')) ?? [];
  const all = s.permissions.filter((p) => !p.startsWith('comms:')).sort();
  const manage = can(s, 'roles:manage');
  return (
    <div className="stack">
      <PageHead
        title="Roles & Permissions"
        sub="Roles are made of permissions. They are enforced on the server for every request, not just hidden in the screens."
      />
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Roles"
          unit={['role', 'roles']}
          rows={roles}
          id={(r) => r.id}
          empty=""
          cols={[
            {
              h: 'Role',
              r: (r) => (
                <>
                  {r.name} {r.isSystem && <Pill>Standard</Pill>}
                </>
              ),
            },
            {
              h: 'Permissions',
              r: (r) =>
                r.permissions.length ? (
                  r.permissions.join(', ')
                ) : (
                  <span className="muted">Own profile only</span>
                ),
            },
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="key" title="Create a custom role">
              <DataForm
                endpoint="/roles"
                submit="Create role"
                fields={[
                  {
                    name: 'key',
                    label: 'Key',
                    required: true,
                    placeholder: 'e.g. exam_controller',
                    hint: 'Lowercase letters, numbers and underscores.',
                  },
                  { name: 'name', label: 'Name', required: true },
                  {
                    name: 'permissions',
                    label: 'Permissions (only ones you hold)',
                    type: 'checks',
                    options: all.map((p) => ({
                      value: p,
                      label: `${p} (${WHAT[p.split(':')[1] ?? ''] ?? p.split(':')[1]})`,
                    })),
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
