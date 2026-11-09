import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { campusCol, PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Subjects' };

interface Subject {
  id: string;
  campusId?: string | null;
  name: string;
  code: string | null;
  category: string | null;
  description: string | null;
  active: boolean;
  classes: number;
}

export default async function SubjectsPage() {
  const s = await requirePermission('academics:read');
  const manage = s.permissions.includes('academics:manage');
  const subjects = (await apiGet<Subject[]>('/academics/subjects')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Subjects"
        sub="What is taught. A subject can be offered to several classes (assign it from the class page)."
      />
      <Table
        rows={subjects}
        id={(x) => x.id}
        empty="No subjects yet."
        cols={[
          ...campusCol<Subject>(s.campuses),
          {
            h: 'Subject',
            r: (x) => (
              <span className="cell-stack">
                {x.name}
                {x.description && <small>{x.description}</small>}
              </span>
            ),
          },
          { h: 'Code', r: (x) => x.code ?? '—' },
          { h: 'Category', r: (x) => x.category ?? '—' },
          { h: 'Classes', r: (x) => x.classes },
          {
            h: 'Status',
            r: (x) => (
              <Pill tone={x.active ? 'ok' : undefined}>{x.active ? 'Active' : 'Inactive'}</Pill>
            ),
          },
          ...(manage
            ? [
                {
                  h: '',
                  right: true,
                  r: (x: Subject) => (
                    <ActionButton
                      label={x.active ? 'Deactivate' : 'Activate'}
                      method="PATCH"
                      endpoint={`/academics/subjects/${x.id}`}
                      body={{ active: !x.active }}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {manage && (
        <DataForm
          endpoint="/academics/subjects"
          campus="shared"
          submit="Add subject"
          fields={[
            { name: 'name', label: 'Subject name', required: true, maxLength: 100 },
            { name: 'code', label: 'Code', maxLength: 20, placeholder: 'e.g. MATH' },
            {
              name: 'category',
              label: 'Category',
              maxLength: 50,
              placeholder: 'e.g. Science, Languages',
            },
            { name: 'description', label: 'Description', type: 'textarea', maxLength: 500 },
          ]}
        />
      )}
    </div>
  );
}
