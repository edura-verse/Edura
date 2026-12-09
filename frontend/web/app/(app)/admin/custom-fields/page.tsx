import { apiGet, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead } from '../../ui';
import { FieldList, type Row } from './field-list';

export const metadata = { title: 'Custom Fields' };

const AUDIENCES = [
  ['student', 'Student fields'],
  ['staff', 'Staff fields'],
] as const;

export default async function CustomFieldsPage() {
  await requirePermission('settings:manage');
  const lists = await Promise.all(
    AUDIENCES.map(([a]) => apiGet<Row[]>(`/custom-fields?audience=${a}&all=1`)),
  );
  return (
    <div className="stack">
      <PageHead
        title="Custom Fields"
        sub="Add your own fields to student and staff profiles, for example blood group or B-Form number. You can use them in letters as {{custom.key}}."
      />
      {AUDIENCES.map(([audience, title], i) => (
        <Card key={audience} title={title}>
          <FieldList rows={lists[i] ?? []} />
          <h3>Add a field</h3>
          <DataForm
            endpoint="/custom-fields"
            extra={{ audience }}
            submit="Add field"
            fields={[
              { name: 'label', label: 'Name', required: true, maxLength: 60 },
              {
                name: 'type',
                label: 'Type',
                type: 'select',
                required: true,
                options: [
                  { value: 'text', label: 'Text' },
                  { value: 'number', label: 'Number' },
                  { value: 'date', label: 'Date' },
                  { value: 'boolean', label: 'Yes / No' },
                  { value: 'choice', label: 'Choice from a list' },
                ],
              },
              {
                name: 'optionsText',
                label: 'Choices',
                type: 'textarea',
                maxLength: 3000,
                hint: 'Only for a choice: one per line, at least two.',
              },
              { name: 'required', label: 'Must be filled in', type: 'checkbox' },
            ]}
          />
        </Card>
      ))}
    </div>
  );
}
