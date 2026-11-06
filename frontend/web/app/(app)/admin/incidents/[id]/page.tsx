import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { Card, opts, PageHead, Pill } from '../../../ui';

export const metadata = { title: 'Incident' };

interface D {
  id: string;
  category: string;
  severity: string;
  status: string;
  description: string;
  occurredAt: string;
  subject: string | null;
  reporter: string;
  reviewer: string | null;
  involved: string | null;
  evidenceRef: string | null;
  resolution: string | null;
  history: { action: string; by: string | null; at: string }[];
}

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePermission('incidents:report');
  const d = await apiGet<D>(`/incidents/${id}`);
  if (!d) notFound();
  const manage = can(s, 'incidents:manage');
  const staff = manage
    ? (
        (await apiGet<{ id: string; name: string; kind: string }[]>('/incidents/people')) ?? []
      ).filter((p) => p.kind === 'staff')
    : [];
  return (
    <div className="stack">
      <PageHead
        title={`${d.category.replace('_', ' ')} incident`}
        sub={`${new Date(d.occurredAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} · reported by ${d.reporter}`}
        actions={
          <Link className="btn secondary" href="/admin/incidents">
            Back
          </Link>
        }
      />
      <Card>
        <p>
          <Pill>{d.status}</Pill>{' '}
          <Pill tone={d.severity === 'low' ? undefined : 'warn'}>{d.severity}</Pill>{' '}
          {d.subject && (
            <>
              About <strong>{d.subject}</strong>
            </>
          )}{' '}
          · Reviewer: {d.reviewer ?? 'not assigned'}
        </p>
        <p>{d.description}</p>
        {d.involved && <p>Others involved: {d.involved}</p>}
        {d.evidenceRef && <p>Evidence: {d.evidenceRef}</p>}
        {d.resolution && (
          <p>
            <strong>Resolution:</strong> {d.resolution}
          </p>
        )}
      </Card>
      <div className="grid-2">
        {manage && (
          <Card title="Assign a reviewer">
            <DataForm
              inline
              endpoint={`/incidents/${d.id}/assign`}
              submit="Assign"
              reset={false}
              fields={[
                {
                  name: 'reviewerUserId',
                  label: 'Staff member',
                  type: 'select',
                  required: true,
                  options: opts(
                    staff,
                    (p) => p.id,
                    (p) => p.name,
                  ),
                },
              ]}
            />
          </Card>
        )}
        {(manage || d.reviewer) && (
          <Card title="Update the investigation">
            <DataForm
              method="PATCH"
              endpoint={`/incidents/${d.id}`}
              submit="Update"
              reset={false}
              fields={[
                {
                  name: 'status',
                  label: 'Status',
                  type: 'select',
                  required: true,
                  defaultValue: d.status,
                  options: ['open', 'investigating', 'resolved', 'closed'].map((x) => ({
                    value: x,
                    label: x,
                  })),
                },
                {
                  name: 'resolution',
                  label: 'Resolution (required to resolve or close)',
                  type: 'textarea',
                  defaultValue: d.resolution ?? '',
                  maxLength: 2000,
                },
              ]}
            />
          </Card>
        )}
      </div>
      <h2>History</h2>
      <ul className="todo">
        {d.history.map((h) => (
          <li key={h.at + h.action}>
            <span>
              {new Date(h.at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} ·{' '}
              {h.action.replace('incident.', '')} · {h.by ?? 'system'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
