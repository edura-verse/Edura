import { notFound } from 'next/navigation';
import { pkr, todayPk } from '../../../../../lib/format';
import { apiGet, can } from '../../../../../lib/session';
import { ActionLink, Card, PageHead, Table } from '../../../ui';
import { payrollPage } from '../../shared';
import { type Current, type FormComponent, type FormStructure, ProfileForm } from '../profile-form';

export const metadata = { title: 'Salary profile' };

interface History {
  id: string;
  campusId: string;
  structureId: string | null;
  basicMinor: number;
  overrides: Current['overrides'];
  bankName: string | null;
  ibanMasked: string | null;
  effectiveFrom: string;
  note: string | null;
  createdAt: string;
}

export default async function ProfileHistory({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const { session, blocked } = await payrollPage('payroll:read', 'Salary profile');
  if (blocked) return blocked;
  const manage = can(session, 'payroll:manage');
  const all = await apiGet<{
    profiles: { userId: string; name: string; campusId: string }[];
    withoutProfile: { userId: string; name: string; suggestedBasicMinor: number | null }[];
  }>('/payroll/profiles');
  const history = (await apiGet<History[]>(`/payroll/profiles/${userId}/history`)) ?? [];
  const known = all?.profiles.find((p) => p.userId === userId);
  const waiting = all?.withoutProfile.find((p) => p.userId === userId);
  const name = known?.name ?? waiting?.name;
  if (!name) notFound();
  const [structures, components] = await Promise.all([
    apiGet<(FormStructure & { active: boolean })[]>('/payroll/structures'),
    apiGet<FormComponent[]>('/payroll/components'),
  ]);
  const latest = history[0];
  const current: Current | null = latest
    ? {
        structureId: latest.structureId,
        basicMinor: latest.basicMinor,
        bankName: latest.bankName,
        overrides: latest.overrides ?? {},
      }
    : waiting?.suggestedBasicMinor
      ? {
          structureId: null,
          basicMinor: waiting.suggestedBasicMinor,
          bankName: null,
          overrides: {},
        }
      : null;
  const structureName = new Map((structures ?? []).map((s) => [s.id, s.name]));
  return (
    <div className="stack">
      <PageHead
        title={`Salary profile: ${name}`}
        sub={
          history.length
            ? undefined
            : 'No profile yet. The first one decides how this person is paid.'
        }
        actions={<ActionLink href="/payroll/profiles">All profiles</ActionLink>}
      />
      {manage && (
        <Card title={history.length ? 'Change pay or bank account' : 'Set up the salary profile'}>
          <ProfileForm
            userId={userId}
            campusId={known?.campusId ?? null}
            structures={(structures ?? []).filter((s) => s.active)}
            components={components ?? []}
            current={current}
            today={todayPk()}
          />
        </Card>
      )}
      <Table
        rows={history}
        id={(h) => h.id}
        empty="Nothing recorded yet."
        cols={[
          { h: 'From', r: (h) => h.effectiveFrom },
          { h: 'Basic pay', r: (h) => pkr(h.basicMinor) },
          {
            h: 'Structure',
            r: (h) => (h.structureId ? (structureName.get(h.structureId) ?? '-') : 'Basic only'),
          },
          { h: 'Own amounts', r: (h) => Object.keys(h.overrides ?? {}).length || '-' },
          {
            h: 'Bank account',
            r: (h) => [h.bankName, h.ibanMasked].filter(Boolean).join(' ') || '-',
          },
          { h: 'Note', r: (h) => h.note ?? '' },
        ]}
      />
    </div>
  );
}
