import { randomUUID } from 'node:crypto';
import { todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { PageHead } from '../../../ui';
import { childDobRange, GENDERS, nextWorkingDay } from '../../ui';

export const metadata = { title: 'Add enquiry' };

export default async function NewEnquiryPage() {
  const session = await requirePermission('admissions:manage');
  const [settings, officers] = await Promise.all([
    apiGet<{ sources: string[] }>('/admissions/settings'),
    apiGet<{ userId: string; name: string }[]>('/admissions/officers'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Add enquiry"
        sub="A family asked about a place. You can add more detail, documents and follow-ups on the next page."
      />
      <DataForm
        endpoint="/admissions/enquiries"
        campus="one"
        submit="Save enquiry"
        goto="/admissions/enquiries/{id}"
        done="Enquiry saved."
        extra={{ idempotencyKey: randomUUID() }}
        fields={[
          { name: 'childName', label: "Child's full name", required: true, maxLength: 100 },
          { name: 'dateOfBirth', label: 'Date of birth', type: 'date', ...childDobRange() },
          { name: 'gender', label: 'Gender', type: 'select', options: GENDERS },
          {
            name: 'bForm',
            label: 'B-form number',
            maxLength: 20,
            placeholder: '12345-1234567-1',
            hint: 'Used to spot a family that has already enquired.',
          },
          { name: 'desiredClass', label: 'Class wanted', maxLength: 60, placeholder: 'Grade 3' },
          { name: 'guardianName', label: "Guardian's name", required: true, maxLength: 100 },
          {
            name: 'guardianPhone',
            label: "Guardian's mobile",
            type: 'tel',
            required: true,
            placeholder: '0300 1234567',
          },
          {
            name: 'guardianEmail',
            label: "Guardian's email",
            type: 'email',
            maxLength: 254,
            hint: 'Needed later to enrol the child; a guardian who already has an account sees the application status.',
          },
          {
            name: 'source',
            label: 'How did they hear about you?',
            type: 'select',
            required: true,
            options: (settings?.sources ?? []).map((s) => ({ value: s, label: s })),
          },
          {
            name: 'ownerUserId',
            label: 'Officer in charge',
            type: 'select',
            defaultValue: session.userId,
            options: (officers ?? []).map((o) => ({ value: o.userId, label: o.name })),
          },
          {
            name: 'nextFollowUpOn',
            label: 'Follow up on',
            type: 'date',
            defaultValue: nextWorkingDay(),
            minDate: todayPk(),
          },
          { name: 'note', label: 'First note', type: 'textarea', maxLength: 2000 },
        ]}
      />
    </div>
  );
}
