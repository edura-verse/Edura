import { apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';
import { ScaleForm } from './scale-form';

export const metadata = { title: 'Report Settings' };

export default async function ReportSettings() {
  const s = await requirePermission('results:read');
  const [scale, settings] = await Promise.all([
    apiGet<{
      custom: boolean;
      bands: { minPercent: number; grade: string; remark: string | null }[];
    }>('/results/grading-scale'),
    apiGet<{ passingPercent: number }>('/settings').catch(() => null),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Report Settings"
        sub="Grading scale and grade boundaries used by every broadsheet and report card. Report card layout is the standard printable layout; organization name and address come from Settings."
      />
      <p>
        {scale?.custom
          ? 'Using your own grading scale.'
          : 'Using the built-in default scale. Save your own below to replace it.'}{' '}
        A subject is passed when the marks reach the passing marks set for that subject in the exam.
      </p>
      <Table
        rows={scale?.bands ?? []}
        id={(b) => b.grade}
        empty=""
        cols={[
          { h: 'From %', r: (b) => b.minPercent },
          { h: 'Grade', r: (b) => b.grade },
          { h: 'Remark', r: (b) => b.remark ?? '' },
        ]}
      />
      {can(s, 'results:manage') && <ScaleForm initial={scale?.bands ?? []} />}
      {settings && (
        <p className="muted">
          Institution-wide passing percentage: {settings.passingPercent}% (Admin, Settings).
        </p>
      )}
    </div>
  );
}
