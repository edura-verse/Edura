import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { Card, opts, PageHead, Pill } from '../../ui';

export const metadata = { title: 'Academic Periods' };

interface Sess {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
  terms: { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean }[];
}

export default async function PeriodsPage() {
  const s = await requirePermission('academics:read');
  const manage = s.permissions.includes('academics:manage');
  const sessions = (await apiGet<Sess[]>('/academics/sessions')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Academic Periods"
        sub="Academic years (sessions) and their terms or semesters. Exactly one session and one term is current."
      />
      {sessions.length === 0 && (
        <p className="empty-state card">
          No academic session yet. Create one below to get started.
        </p>
      )}
      {sessions.map((x) => (
        <Card key={x.id} title={`${x.name} · ${fmtDate(x.startsOn)} to ${fmtDate(x.endsOn)}`}>
          <p>
            {x.isCurrent ? (
              <Pill tone="ok">Current session</Pill>
            ) : (
              manage && (
                <ActionButton
                  label="Make current"
                  endpoint={`/academics/sessions/${x.id}/current`}
                  confirm={`Make ${x.name} the current session?`}
                />
              )
            )}
          </p>
          {x.terms.length === 0 ? (
            <p className="empty">No terms yet.</p>
          ) : (
            <ul className="todo">
              {x.terms.map((t) => (
                <li key={t.id}>
                  <span>
                    <strong>{t.name}</strong> · {fmtDate(t.startsOn)} to {fmtDate(t.endsOn)}{' '}
                    {t.isCurrent ? (
                      <Pill tone="ok">Current</Pill>
                    ) : (
                      manage && (
                        <ActionButton
                          label="Make current"
                          endpoint={`/academics/terms/${t.id}/current`}
                        />
                      )
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      {manage && (
        <div className="grid-2">
          <div className="stack-sm">
            <h2>New academic session</h2>
            <DataForm
              endpoint="/academics/sessions"
              campus="shared"
              submit="Create session"
              fields={[
                { name: 'name', label: 'Name', required: true, placeholder: 'e.g. 2026-27' },
                { name: 'startsOn', label: 'Starts', type: 'date', required: true },
                { name: 'endsOn', label: 'Ends', type: 'date', required: true },
                { name: 'isCurrent', label: 'Make this the current session', type: 'checkbox' },
              ]}
            />
          </div>
          <div className="stack-sm">
            <h2>New term or semester</h2>
            <DataForm
              endpoint="/academics/terms"
              campus="shared"
              submit="Create term"
              fields={[
                {
                  name: 'sessionId',
                  label: 'Session',
                  type: 'select',
                  required: true,
                  options: opts(
                    sessions,
                    (x) => x.id,
                    (x) => x.name,
                  ),
                },
                {
                  name: 'name',
                  label: 'Name',
                  required: true,
                  placeholder: 'e.g. Term 1, Semester 2',
                },
                { name: 'startsOn', label: 'Starts', type: 'date', required: true },
                { name: 'endsOn', label: 'Ends', type: 'date', required: true },
                { name: 'isCurrent', label: 'Make this the current term', type: 'checkbox' },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
