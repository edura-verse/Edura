import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { personChoices } from '../../person-choices';
import { Card, opts, PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Users & Roles' };

interface Member {
  userId: string;
  name: string;
  email: string | null;
  username: string | null;
  status: string;
  roles: { id: string; key: string; name: string }[];
}
interface Role {
  id: string;
  key: string;
  name: string;
}
interface Tpl {
  key: string;
  name: string;
  added: boolean;
  permissions: string[];
}

const permLabel = (p: string) => {
  const [area, action] = p.split(':');
  return `${(area ?? '').replace(/^./, (c) => c.toUpperCase())} – ${action}`;
};

export default async function UsersPage() {
  const s = await requirePermission('members:read');
  const manage = can(s, 'members:manage');
  const [members, roles, tpls, catalog] = await Promise.all([
    apiGet<Member[]>('/members'),
    apiGet<Role[]>('/roles'),
    can(s, 'roles:read') ? apiGet<Tpl[]>('/members/role-templates') : Promise.resolve(null),
    can(s, 'roles:manage') ? apiGet<string[]>('/roles/permissions') : Promise.resolve(null),
  ]);
  // Only offer permissions the signed-in person holds themselves (the server enforces this too).
  const grantable = (catalog ?? []).filter((p) => can(s, p) && !p.startsWith('comms:'));
  return (
    <div className="stack">
      <PageHead
        title="Users & Roles"
        sub="Everyone who can sign in: their roles and whether their account is active. New accounts are created from Students, Staff and Guardians."
      />
      <div className={manage || catalog ? 'page-split' : undefined}>
        <Table
          title="Accounts"
          unit={['account', 'accounts']}
          rows={members ?? []}
          id={(m) => m.userId}
          empty="No accounts."
          cols={[
            {
              h: 'Name',
              r: (m) => (
                <span className="cell-stack">
                  {m.name}
                  <small>{m.email ?? m.username ?? ''}</small>
                </span>
              ),
            },
            {
              h: 'Roles',
              r: (m) =>
                m.roles.map((r) => (
                  <span key={r.id}>
                    <Pill>{r.name}</Pill>
                    {manage && r.key !== 'owner' && (
                      <ActionButton
                        label="×"
                        tone="danger"
                        method="DELETE"
                        endpoint={`/members/${m.userId}/roles/${r.id}`}
                        confirm={`Remove the ${r.name} role from ${m.name}?`}
                      />
                    )}{' '}
                  </span>
                )),
            },
            {
              h: 'Status',
              r: (m) => (
                <Pill tone={m.status === 'active' ? 'ok' : 'warn'}>
                  {m.status === 'pending_payment' ? 'awaiting approval' : m.status}
                </Pill>
              ),
            },
            ...(manage
              ? [
                  {
                    h: '',
                    right: true,
                    // Owners cannot be switched off, and someone awaiting payment approval is
                    // released by that approval, not from here.
                    r: (m: Member) =>
                      m.roles.some((r) => r.key === 'owner') ||
                      m.status === 'pending_payment' ? null : (
                        <ActionButton
                          label={m.status === 'active' ? 'Deactivate' : 'Activate'}
                          method="PATCH"
                          endpoint={`/members/${m.userId}/status`}
                          body={{ status: m.status === 'active' ? 'suspended' : 'active' }}
                          confirm={
                            m.status === 'active'
                              ? `Deactivate ${m.name}? They are signed out immediately.`
                              : undefined
                          }
                        />
                      ),
                  },
                ]
              : []),
          ]}
        />
        {(manage || catalog) && (
          <div className="side-stack">
            {manage && (
              <SideCard icon="key" title="Give someone a role">
                <DataForm
                  inline
                  endpoint="/members/{userId}/roles"
                  submit="Assign role"
                  done="Role assigned."
                  fields={[
                    {
                      name: 'userId',
                      label: 'Person',
                      type: 'search',
                      required: true,
                      options: personChoices(
                        (members ?? []).filter((m) => !m.roles.some((r) => r.key === 'owner')),
                      ),
                    },
                    {
                      name: 'roleId',
                      label: 'Role',
                      type: 'select',
                      required: true,
                      options: opts(
                        (roles ?? []).filter((r) => r.key !== 'owner'),
                        (r) => r.id,
                        (r) => r.name,
                      ),
                    },
                  ]}
                />
                <p className="hint">You can only give roles whose permissions you hold yourself.</p>
              </SideCard>
            )}
            {catalog && (
              <SideCard icon="shield" title="Create a custom role">
                <DataForm
                  endpoint="/roles"
                  submit="Create role"
                  done="Role created. You can now assign it to people above or when adding staff."
                  fields={[
                    {
                      name: 'name',
                      label: 'Role name',
                      required: true,
                      maxLength: 80,
                      placeholder: 'e.g. Exam Controller',
                    },
                    {
                      name: 'permissions',
                      label: 'What can this role do?',
                      type: 'checks',
                      options: grantable.map((p) => ({ value: p, label: permLabel(p) })),
                      hint: 'You can only choose permissions you hold yourself.',
                    },
                  ]}
                />
              </SideCard>
            )}
          </div>
        )}
      </div>
      {tpls && (
        <Card title="Standard roles">
          <ul className="todo">
            {tpls.map((t) => (
              <li key={t.key}>
                <span>
                  <strong>{t.name}</strong>{' '}
                  <small className="muted">{t.permissions.length} permissions</small>{' '}
                  {t.added ? (
                    <Pill tone="ok">Added</Pill>
                  ) : (
                    can(s, 'roles:manage') && (
                      <ActionButton
                        label="Add this role"
                        endpoint={`/members/role-templates/${t.key}`}
                      />
                    )
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
