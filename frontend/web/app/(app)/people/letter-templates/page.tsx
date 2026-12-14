import { apiGet, requirePermission } from '../../../../lib/session';
import type { LetterTemplate } from '../../letters-panel';
import { Card, PageHead, Pill } from '../../ui';
import { TemplateEditor } from './template-editor';

export const metadata = { title: 'Letter Templates' };

const PLACEHOLDERS: [string, string][] = [
  ['name, father_name', 'The person’s name; the father’s name (else the first guardian)'],
  ['admission_no, class, date_of_birth, gender', 'From the student record'],
  ['employee_id, designation, joined_on', 'From the staff profile'],
  [
    'department, reporting_manager, employment_status, contract_type, contract_start, contract_end, probation_end, contract_terms',
    'From the staff member’s HR employment record (HR)',
  ],
  [
    'leave_type, leave_from, leave_to, leave_days',
    'From the staff member’s most recent approved leave (HR)',
  ],
  ['fees_status', '“all fees are paid” or “PKR 1,500 is outstanding”'],
  [
    'school, campus, today, serial',
    'The organization, the campus, today’s date, the letter number',
  ],
  [
    'reason, conduct, leaving_date, note, new_designation, effective_date, new_contract_end',
    'Typed by the person issuing the letter',
  ],
];

interface Field {
  key: string;
  label: string;
}

export default async function LetterTemplatesPage() {
  await requirePermission('letters:manage');
  const [templates, students, staff] = await Promise.all([
    apiGet<LetterTemplate[]>('/letters/templates'),
    apiGet<Field[]>('/custom-fields?audience=student'),
    apiGet<Field[]>('/custom-fields?audience=staff'),
  ]);
  const custom = [
    ...(students ?? []).map((f) => ({ ...f, who: 'students' })),
    ...(staff ?? []).map((f) => ({ ...f, who: 'staff' })),
  ];
  return (
    <div className="stack">
      <PageHead
        title="Letter Templates"
        sub="The wording of Leaving, Character, Fee Clearance, Bonafide and Experience letters, and your own. Write a placeholder in double curly brackets and Edura fills it in for each person."
      />
      <Card title="Placeholders">
        <ul className="plain-list stack-sm">
          {PLACEHOLDERS.map(([names, what]) => (
            <li key={names}>
              <code>
                {names
                  .split(', ')
                  .map((n) => `{{${n}}}`)
                  .join(' ')}
              </code>
              <small className="block muted">{what}</small>
            </li>
          ))}
          {custom.map((f) => (
            <li key={`${f.who}-${f.key}`}>
              <code>{`{{custom.${f.key}}}`}</code>
              <small className="block muted">
                {f.label} (custom field, {f.who})
              </small>
            </li>
          ))}
        </ul>
        <p className="muted">
          A placeholder Edura does not know is refused when you save. The person issuing a letter
          sees the filled text and can change it before it is issued.
        </p>
      </Card>
      {(templates ?? []).map((t) => (
        <Card key={t.key} title={t.title}>
          <p>
            <Pill tone={t.builtIn ? undefined : 'ok'}>
              {t.builtIn ? (t.edited ? 'Built-in, edited' : 'Built-in') : 'Your template'}
            </Pill>
          </p>
          {/* Remounts when the saved text changes, so the boxes show what is stored. */}
          <TemplateEditor key={`${t.title}-${t.body}`} template={t} />
        </Card>
      ))}
      <Card title="Add a template">
        <TemplateEditor />
      </Card>
    </div>
  );
}
