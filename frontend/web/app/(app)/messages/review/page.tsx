import Link from 'next/link';
import { todayPk } from '../../../../lib/format';
import { when } from '../../../../lib/quiz';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { PageHead } from '../../ui';

export const metadata = { title: 'Review chats' };

const KEYS = ['q', 'person', 'roleId', 'campusId', 'from', 'to'] as const;
type F = Partial<Record<(typeof KEYS)[number], string>>;
interface Row {
  id: string;
  people: { id: string; name: string }[];
  messages: number;
  lastAt: string | null;
  snippet: string | null;
}

/** Super admin: every conversation in the organization. Each search is recorded in the audit log. */
export default async function ReviewChats({ searchParams }: { searchParams: Promise<F> }) {
  await requirePermission('settings:manage');
  const f = await searchParams;
  const qs = new URLSearchParams();
  for (const k of KEYS) if (f[k]) qs.set(k, f[k] as string);
  const [rows, opts] = await Promise.all([
    apiGet<Row[]>(`/messages/review?${qs}`),
    apiGet<{ roles: { id: string; name: string }[]; campuses: { id: string; name: string }[] }>(
      '/messages/broadcast/options',
    ),
  ]);
  return (
    <div className="stack">
      <Link className="back-link" href="/messages">
        ← Messages
      </Link>
      <PageHead
        title="Review chats"
        sub="Every conversation in your organization. Each search and each chat you open is recorded in the audit log."
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          Words in a message
          <input name="q" defaultValue={f.q} minLength={3} maxLength={100} />
        </label>
        <label>
          Person
          <input name="person" defaultValue={f.person} maxLength={60} placeholder="Name" />
        </label>
        <label>
          Role
          <select name="roleId" defaultValue={f.roleId ?? ''}>
            <option value="">Any role</option>
            {opts?.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        {(opts?.campuses.length ?? 0) > 1 && (
          <label>
            Campus
            <select name="campusId" defaultValue={f.campusId ?? ''}>
              <option value="">Any campus</option>
              {opts?.campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          From
          <DateInput name="from" defaultValue={f.from} max={todayPk()} />
        </label>
        <label>
          To
          <DateInput name="to" defaultValue={f.to} max={todayPk()} />
        </label>
        <button className="btn" type="submit">
          Search
        </button>
      </form>
      {rows === null ? (
        <p className="alert">Those filters are not valid. Check the dates and try again.</p>
      ) : rows.length === 0 ? (
        <p className="empty-state card">No conversations match.</p>
      ) : (
        <section className="card">
          <ul className="plain-list card-body stack-sm">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/messages/review/${r.id}`}>
                  <strong>{r.people.map((p) => p.name).join(' and ')}</strong>
                  <small className="block muted">
                    {r.messages} message{r.messages === 1 ? '' : 's'}
                    {r.lastAt ? `, last ${when(r.lastAt)}` : ''}
                  </small>
                  {r.snippet && <small className="block">“{r.snippet}”</small>}
                </Link>
              </li>
            ))}
          </ul>
          {rows.length === 200 && (
            <p className="hint card-body">
              Showing the newest 200. Narrow the filters to see more.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
