import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm, type Field } from '../../kit';
import { ModalButton } from '../../modal-button';
import { PageHead, Pill } from '../../ui';

export const metadata = { title: 'Academic Periods' };

interface Term {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
}
interface Sess extends Term {
  terms: Term[];
}

const dates = (x: Term) => `${fmtDate(x.startsOn)} to ${fmtDate(x.endsOn)}`;

/** A term's form: its date pickers offer only days inside the session, and say which they are. */
function termFields(s: Sess, t?: Term): Field[] {
  const bounds = { type: 'date' as const, required: true, minDate: s.startsOn, maxDate: s.endsOn };
  return [
    {
      name: 'name',
      label: 'Name',
      required: true,
      placeholder: 'e.g. Term 1, Semester 2',
      defaultValue: t?.name,
    },
    {
      name: 'startsOn',
      label: 'Starts',
      ...bounds,
      defaultValue: t?.startsOn,
      hint: `Session runs ${dates(s)}.`,
    },
    { name: 'endsOn', label: 'Ends', ...bounds, defaultValue: t?.endsOn },
  ];
}

const termErrors = (s: Sess) => ({
  ACADEMICS_TERM_OUTSIDE_SESSION: `Term dates must fall within the session (${fmtDate(s.startsOn)} – ${fmtDate(s.endsOn)}).`,
});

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
        <section className="card" key={x.id}>
          <header className="card-head">
            <h2>
              {x.name} · {dates(x)}
            </h2>
            <div className="row">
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
              {manage && (
                <>
                  <ModalButton
                    label="Add term"
                    title={`Add a term to ${x.name}`}
                    className="btn small secondary"
                    icon={null}
                  >
                    <DataForm
                      endpoint="/academics/terms"
                      campus="shared"
                      submit="Create term"
                      extra={{ sessionId: x.id }}
                      errors={termErrors(x)}
                      fields={[
                        ...termFields(x),
                        {
                          name: 'isCurrent',
                          label: 'Make this the current term',
                          type: 'checkbox',
                        },
                      ]}
                    />
                  </ModalButton>
                  <ModalButton
                    label="Edit"
                    title={`Edit ${x.name}`}
                    className="btn small secondary"
                    icon={null}
                  >
                    <DataForm
                      method="PATCH"
                      endpoint={`/academics/sessions/${x.id}`}
                      submit="Save changes"
                      fields={[
                        { name: 'name', label: 'Name', required: true, defaultValue: x.name },
                        {
                          name: 'startsOn',
                          label: 'Starts',
                          type: 'date',
                          required: true,
                          defaultValue: x.startsOn,
                        },
                        {
                          name: 'endsOn',
                          label: 'Ends',
                          type: 'date',
                          required: true,
                          defaultValue: x.endsOn,
                        },
                      ]}
                    />
                  </ModalButton>
                  <ActionButton
                    label="Delete"
                    tone="danger"
                    method="DELETE"
                    endpoint={`/academics/sessions/${x.id}`}
                    confirm={`Delete ${x.name} and its terms? This cannot be undone.`}
                  />
                </>
              )}
            </div>
          </header>
          <div className="card-body">
            {x.terms.length === 0 ? (
              <p className="empty">No terms yet.</p>
            ) : (
              <ul className="todo">
                {x.terms.map((t) => (
                  <li key={t.id} className="term-row">
                    <span>
                      <strong>{t.name}</strong> · {dates(t)}
                    </span>
                    {t.isCurrent && <Pill tone="ok">Current</Pill>}
                    {(t.startsOn < x.startsOn || t.endsOn > x.endsOn) && (
                      <Pill tone="danger">Outside session dates</Pill>
                    )}
                    {manage && (
                      <span className="row">
                        {!t.isCurrent && (
                          <ActionButton
                            label="Make current"
                            endpoint={`/academics/terms/${t.id}/current`}
                          />
                        )}
                        <ModalButton
                          label="Edit"
                          title={`Edit ${t.name}`}
                          className="btn small secondary"
                          icon={null}
                        >
                          <DataForm
                            method="PATCH"
                            endpoint={`/academics/terms/${t.id}`}
                            submit="Save changes"
                            errors={termErrors(x)}
                            fields={termFields(x, t)}
                          />
                        </ModalButton>
                        <ActionButton
                          label="Delete"
                          tone="danger"
                          method="DELETE"
                          endpoint={`/academics/terms/${t.id}`}
                          confirm={`Delete ${t.name}? This cannot be undone.`}
                        />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ))}
      {manage && (
        <div className="stack-sm narrow-page">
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
      )}
    </div>
  );
}
