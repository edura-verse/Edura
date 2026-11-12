import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { Card, Mail, PageHead, Pill } from '../../ui';
import { AppointForm } from './appoint-form';

export const metadata = { title: 'Campuses' };

interface Campus {
  id: string;
  name: string;
  code: string;
  address: string | null;
  status: 'active' | 'archived';
  students: number;
  staff: number;
  administrators: { userId: string; name: string; email: string | null }[];
}

export default async function CampusesPage() {
  await requirePermission('campuses:manage');
  const campuses = (await apiGet<Campus[]>('/campuses')) ?? [];
  const candidates =
    (await apiGet<{ userId: string; name: string; email: string | null }[]>(
      '/campuses/candidates',
    )) ?? [];
  const active = campuses.filter((c) => c.status === 'active').length;
  return (
    <div className="stack">
      <PageHead
        title="Campuses"
        sub="Each campus has its own students, classes, timetable and fees. A vice administrator runs one campus and sees nothing outside it; you can work in any campus or step out to the whole organization."
      />
      {active === 1 && (
        <p className="notice">
          Add a second campus below. After that, the menu at the top lets you switch between
          campuses or choose the whole organization.
        </p>
      )}
      {campuses.map((c) => (
        <Card key={c.id} title={`${c.name} · ${c.code}`}>
          <p>
            {c.status === 'active' ? <Pill tone="ok">Active</Pill> : <Pill>Archived</Pill>}{' '}
            {c.students} student{c.students === 1 ? '' : 's'} · {c.staff} staff with a role here
            {c.address ? ` · ${c.address}` : ''}
          </p>
          <h3>Vice administrators</h3>
          {c.administrators.length === 0 ? (
            <p className="empty">None yet.</p>
          ) : (
            <ul className="todo">
              {c.administrators.map((a) => (
                <li key={a.userId}>
                  <span>
                    <strong>{a.name}</strong>
                    {a.email && (
                      <>
                        {' · '}
                        <Mail to={a.email} />
                      </>
                    )}
                  </span>
                  <ActionButton
                    label="Remove"
                    method="DELETE"
                    endpoint={`/campuses/${c.id}/administrators/${a.userId}`}
                    confirm={`Remove ${a.name} as vice administrator of ${c.name}? Their other roles stay.`}
                    tone="danger"
                  />
                </li>
              ))}
            </ul>
          )}
          {c.status === 'active' && (
            <AppointForm campusId={c.id} campusName={c.name} candidates={candidates} />
          )}
          <details>
            <summary>Rename or change address</summary>
            <DataForm
              method="PATCH"
              endpoint={`/campuses/${c.id}`}
              submit="Save"
              fields={[
                {
                  name: 'name',
                  label: 'Name',
                  required: true,
                  defaultValue: c.name,
                  maxLength: 80,
                },
                {
                  name: 'address',
                  label: 'Address',
                  defaultValue: c.address ?? '',
                  maxLength: 300,
                },
              ]}
            />
          </details>
          <p>
            {c.status === 'active' ? (
              active > 1 && (
                <ActionButton
                  label="Archive campus"
                  endpoint={`/campuses/${c.id}/archive`}
                  confirm={`Archive ${c.name}? Its records are kept, but nobody can work in it until you restore it.`}
                  tone="danger"
                />
              )
            ) : (
              <ActionButton label="Restore campus" endpoint={`/campuses/${c.id}/restore`} />
            )}
          </p>
        </Card>
      ))}
      <div className="stack-sm narrow-page">
        <h2>New campus</h2>
        <DataForm
          endpoint="/campuses"
          submit="Create campus"
          done="Campus created. Use the menu at the top to switch into it."
          fields={[
            {
              name: 'name',
              label: 'Name',
              required: true,
              placeholder: 'e.g. North Campus',
              maxLength: 80,
            },
            {
              name: 'code',
              label: 'Short code',
              required: true,
              placeholder: 'e.g. north',
              maxLength: 31,
              hint: 'Lowercase letters, digits and dashes. Used in reports; cannot be reused.',
            },
            { name: 'address', label: 'Address', maxLength: 300 },
          ]}
        />
      </div>
    </div>
  );
}
