import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { RuleForm } from './form';

export const metadata = { title: 'Edit approval rule' };

interface Rule {
  kind: string;
  title: string;
  default: { steps: { permission: string; minAmountMinor?: number }[] };
  policy: {
    steps: { permission: string; minAmountMinor?: number | null }[];
    escalateAfterDays: number | null;
    allowSameApprover: boolean;
    active: boolean;
    custom: boolean;
  };
}

export default async function EditRule({ params }: { params: Promise<{ kind: string }> }) {
  await requirePermission('approvals:manage');
  const { kind } = await params;
  const [rules, catalog] = await Promise.all([
    apiGet<Rule[]>('/approvals/rules'),
    apiGet<string[]>('/approvals/rules/permissions'),
  ]);
  const rule = rules?.find((r) => r.kind === kind);
  if (!rule) notFound();
  return (
    <div className="stack">
      <PageHead
        title={rule.title}
        sub="Choose who approves, in order. Each step needs a different person unless you allow otherwise."
        actions={
          <Link className="btn secondary" href="/admin/approval-rules">
            Back to Approval Rules
          </Link>
        }
      />
      <RuleForm kind={rule.kind} policy={rule.policy} permissions={catalog ?? []} />
    </div>
  );
}
