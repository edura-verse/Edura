import Link from 'next/link';
import { fmtDate } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { PAPER_STATUS } from './paper-view';

export const metadata = { title: 'Exam Papers' };

interface P {
  examId: string;
  subjectId: string;
  exam: string;
  className: string;
  subject: string;
  setter: string | null;
  status: string;
  examDate: string | null;
}

export default async function PapersPage() {
  const s = await requirePermission('results:read');
  const reviewer = can(s, 'papers:review');
  const rows = (await apiGet<P[]>('/results/papers')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Exam Papers"
        sub={
          reviewer
            ? 'Papers teachers are writing in Edura. Assign a teacher from an exam’s page; review submitted papers here.'
            : 'Papers you have been asked to write. A submitted paper is locked until an administrator returns it.'
        }
      />
      <Table
        rows={rows}
        id={(r) => `${r.examId}-${r.subjectId}`}
        empty={
          reviewer
            ? 'No papers assigned yet. Open an exam under Results and choose a teacher for each subject.'
            : 'You have not been asked to write any exam papers.'
        }
        cols={[
          { h: 'Exam', r: (r) => `${r.exam} · ${r.className}` },
          { h: 'Subject', r: (r) => r.subject },
          ...(reviewer ? [{ h: 'Teacher', r: (r: P) => r.setter ?? '' }] : []),
          { h: 'Exam date', r: (r) => (r.examDate ? fmtDate(r.examDate) : '') },
          {
            h: 'Status',
            r: (r) => (
              <Pill tone={PAPER_STATUS[r.status]?.[1]}>
                {PAPER_STATUS[r.status]?.[0] ?? r.status}
              </Pill>
            ),
          },
          {
            h: '',
            right: true,
            r: (r) => (
              <Link
                className="btn small secondary"
                href={`/results/papers/${r.examId}/${r.subjectId}`}
              >
                Open
              </Link>
            ),
          },
        ]}
      />
    </div>
  );
}
