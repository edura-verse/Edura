import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../../lib/format';
import { apiGet, requireSession } from '../../../../../lib/session';
import { PrintButton } from './print-button';

export const metadata = { title: 'Certificate' };

interface C {
  serial: string;
  student: string;
  pathway: string;
  grade: number | null;
  issuedAt: string;
  organization: string;
}

/** A certificate laid out to print. Anyone who may see it (the student, a guardian, staff) can print it. */
export default async function CertificatePage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();
  const c = await apiGet<C>(`/pathways/certificates/${(await params).id}`);
  if (!c) notFound();
  return (
    <div className="stack narrow-wide">
      <div className="row no-print">
        <PrintButton />
      </div>
      <article className="certificate">
        <p className="certificate-org">{c.organization}</p>
        <h1>Certificate of Completion</h1>
        <p>This certifies that</p>
        <p className="certificate-name">{c.student}</p>
        <p>has completed the pathway</p>
        <p className="certificate-pathway">{c.pathway}</p>
        {c.grade !== null && <p>with an average grade of {c.grade}%</p>}
        <p className="certificate-foot">
          Issued {fmtDate(c.issuedAt.slice(0, 10))} · Serial {c.serial}
        </p>
      </article>
    </div>
  );
}
