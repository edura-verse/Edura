import { apiGet, requirePermission } from '../../../../lib/session';
import { Card, PageHead } from '../../ui';
import { AddField } from './add-field';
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
          <AddField audience={audience} />
        </Card>
      ))}
    </div>
  );
}
