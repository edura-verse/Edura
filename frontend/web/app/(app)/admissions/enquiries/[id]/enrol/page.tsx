import { notFound, redirect } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import type { Def } from '../../../../custom-values';
import { PageHead } from '../../../../ui';
import { EnrolForm } from './enrol-form';

export const metadata = { title: 'Enrol as a student' };

interface Draft {
  enquiryId: string;
  campusId: string;
  stageKind: string;
  alreadyEnrolled: boolean;
  student: { name: string; username: string };
  guardian: { name: string; email: string; phone: string };
  desiredClass: string | null;
}

/** A new-student form filled in from the enquiry. Saving creates the student and links the enquiry. */
export default async function EnrolPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('admissions:manage');
  const { id } = await params;
  const draft = await apiGet<Draft>(`/admissions/enquiries/${encodeURIComponent(id)}/enrol-draft`);
  if (!draft) notFound();
  if (draft.alreadyEnrolled || draft.stageKind !== 'approved')
    redirect(`/admissions/enquiries/${id}`);
  const [classes, defs] = await Promise.all([
    apiGet<{ id: string; name: string; sectionName: string; campusId: string }[]>(
      '/academics/classes',
    ),
    apiGet<Def[]>('/custom-fields?audience=student'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Enrol as a student"
        sub="Check the details from the enquiry. Saving creates the student and the guardian (an existing guardian with the same email is reused). The student can sign in at once while your free trial has places; otherwise once the payment is approved in the Student Store."
      />
      <EnrolForm
        enquiryId={draft.enquiryId}
        schoolCode={session.institutionSlug ?? ''}
        draft={draft}
        classes={(classes ?? [])
          .filter((c) => c.campusId === draft.campusId)
          .map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` }))}
        customFields={defs ?? []}
      />
    </div>
  );
}
