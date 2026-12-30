import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { personChoices } from '../../person-choices';
import { Card, Mail, PageHead, Pill } from '../../ui';
import { InstituteAdminForm } from './admin-form';
import { type PaymentDetail, type PaymentPlace, PaymentSection } from './payment';

export const metadata = { title: 'Organization' };

interface Person {
  userId: string;
  name: string;
  email: string | null;
}
interface Org {
  id: string;
  name: string;
  canAddInstitutes: boolean;
  institutes: (PaymentPlace & {
    id: string;
    name: string;
    slug: string;
    type: string;
    status: string;
    current: boolean;
    campuses: number;
    students: number;
    teachers: number;
    admins: Person[];
  })[];
  superAdmins: Person[];
  paymentDetails: PaymentDetail[];
}

const TYPES = [
  { value: 'school', label: 'School' },
  { value: 'college', label: 'College' },
  { value: 'academy', label: 'Academy' },
  { value: 'tuition_center', label: 'Tuition centre' },
  { value: 'institute', label: 'Institute' },
  { value: 'other', label: 'Other' },
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function People({ list, remove }: { list: Person[]; remove: (p: Person) => React.ReactNode }) {
  if (!list.length) return <p className="empty">None yet.</p>;
  return (
    <ul className="todo">
      {list.map((p) => (
        <li key={p.userId}>
          <span>
            <strong>{p.name}</strong>
            {p.email && (
              <>
                {' · '}
                <Mail to={p.email} />
              </>
            )}
          </span>
          {remove(p)}
        </li>
      ))}
    </ul>
  );
}

/** Organization -> Institutes -> Campuses. Super Admins only (billing:manage + organization_admins). */
export default async function OrganizationPage() {
  await requirePermission('billing:manage');
  const org = await apiGet<Org>('/org');
  if (!org)
    return (
      <p className="empty-state card">Only a Super Admin of the organization can open this page.</p>
    );
  const candidates = ((await apiGet<Person[]>('/campuses/candidates')) ?? []).filter(
    (c) => !org.superAdmins.some((s) => s.userId === c.userId),
  );
  return (
    <div className="stack">
      <PageHead
        title={org.name}
        sub="Your organization and its institutes. Each institute (a school, college or academy) has its own campuses, staff, students and settings, and its own administrator. As a Super Admin you are Owner of every institute and pay one bill for all of them."
      />

      {org.institutes.map((i) => (
        <Card key={i.id} title={`${i.name} · ${i.slug}`}>
          <p>
            {i.status === 'active' ? <Pill tone="ok">Active</Pill> : <Pill>{i.status}</Pill>}{' '}
            {i.current && <Pill>You are here</Pill>} {plural(i.campuses, 'campus', 'campuses')} ·{' '}
            {plural(i.students, 'active student')} · {plural(i.teachers, 'teacher')}
          </p>
          <h3>Institute administrators</h3>
          <People
            list={i.admins}
            remove={(p) => (
              <ActionButton
                label="Remove"
                method="DELETE"
                endpoint={`/org/institutes/${i.id}/admins/${p.userId}`}
                confirm={`Remove ${p.name} as administrator of ${i.name}? Their account stays.`}
                tone="danger"
              />
            )}
          />
          <InstituteAdminForm instituteId={i.id} instituteName={i.name} instituteCode={i.slug} />
        </Card>
      ))}

      <PaymentSection details={org.paymentDetails} institutes={org.institutes} />

      <div className="stack-sm narrow-page">
        <h2>Add an institute</h2>
        {org.canAddInstitutes ? (
          <DataForm
            endpoint="/org/institutes"
            submit="Add institute"
            done="Institute added. Pick it from the institute menu at the top to set it up."
            fields={[
              {
                name: 'name',
                label: 'Name',
                required: true,
                maxLength: 120,
                placeholder: 'e.g. City College',
              },
              { name: 'type', label: 'Type', type: 'select', options: TYPES, required: true },
              {
                name: 'code',
                label: 'Institute code',
                required: true,
                maxLength: 40,
                placeholder: 'e.g. city-college',
                hint: 'Lowercase letters, digits and dashes. People type it to sign in; it cannot be reused.',
              },
            ]}
          />
        ) : (
          <p className="notice">
            More than one institute in an organization is part of the Enterprise plan. See Finance,
            Upgrade Plan.
          </p>
        )}
      </div>

      <Card title="Super Admins">
        <p className="muted">
          Super Admins run the whole organization: every institute, the plan and payments. The
          organization always keeps at least one.
        </p>
        <People
          list={org.superAdmins}
          remove={(p) =>
            org.superAdmins.length > 1 && (
              <ActionButton
                label="Remove"
                method="DELETE"
                endpoint={`/org/super-admins/${p.userId}`}
                confirm={`Remove ${p.name} as Super Admin? They lose the Owner role in every institute; their other roles stay.`}
                tone="danger"
              />
            )
          }
        />
        {candidates.length > 0 && (
          <DataForm
            endpoint="/org/super-admins"
            submit="Make Super Admin"
            done="Done. They are now Owner of every institute."
            fields={[
              {
                name: 'userId',
                label: 'Staff member of this institute',
                type: 'search',
                required: true,
                options: personChoices(
                  candidates.map((c) => ({ userId: c.userId, name: c.name, username: c.email })),
                ),
              },
            ]}
          />
        )}
      </Card>

      <div className="stack-sm narrow-page">
        <h2>Organization name</h2>
        <DataForm
          method="PATCH"
          endpoint="/org"
          submit="Save"
          reset={false}
          fields={[
            { name: 'name', label: 'Name', required: true, defaultValue: org.name, maxLength: 120 },
          ]}
        />
      </div>
    </div>
  );
}
