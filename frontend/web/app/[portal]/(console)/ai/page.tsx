import { redirect } from 'next/navigation';
import { PORTAL_PATH, portalGet } from '../../../../lib/portal';

export const metadata = { title: 'AI usage · Edura internal' };

interface Row {
  day: string;
  feature: string;
  model: string;
  requests: number;
  cacheHits: number;
  errors: number;
  blocked: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}
type Sum = Omit<Row, 'day' | 'feature' | 'model'>;

const sum = (rows: Row[]): Sum =>
  rows.reduce<Sum>(
    (t, r) => ({
      requests: t.requests + r.requests,
      cacheHits: t.cacheHits + r.cacheHits,
      errors: t.errors + r.errors,
      blocked: t.blocked + r.blocked,
      inputTokens: t.inputTokens + r.inputTokens,
      outputTokens: t.outputTokens + r.outputTokens,
      costUsd: t.costUsd + r.costUsd,
    }),
    {
      requests: 0,
      cacheHits: 0,
      errors: 0,
      blocked: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    },
  );
const by = (rows: Row[], key: 'day' | 'feature' | 'model'): [string, Sum][] =>
  [...new Set(rows.map((r) => r[key]))].map((k) => [k, sum(rows.filter((r) => r[key] === k))]);
const n = (v: number) => v.toLocaleString('en');
// Rahbar's calls cost thousandths of a cent each, so two decimals would show $0.00 all month.
const usd = (v: number) => `$${v.toFixed(4)}`;

function Usage({ title, first, rows }: { title: string; first: string; rows: [string, Sum][] }) {
  return (
    <section className="card">
      <div className="card-body">
        <h2>{title}</h2>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{first}</th>
              <th>Requests</th>
              <th>Input tokens</th>
              <th>Output tokens</th>
              <th>Estimated cost</th>
              <th>From cache</th>
              <th>Failed</th>
              <th>Held back</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, s]) => (
              <tr key={name}>
                <td>
                  <strong>{name}</strong>
                </td>
                <td>{n(s.requests)}</td>
                <td>{n(s.inputTokens)}</td>
                <td>{n(s.outputTokens)}</td>
                <td>{usd(s.costUsd)}</td>
                <td>{n(s.cacheHits)}</td>
                <td>{n(s.errors)}</td>
                <td>{n(s.blocked)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** What Edura's language models (Gemini) were asked, and what it is estimated to have cost. */
export default async function PortalAiUsage() {
  const rows = await portalGet<Row[]>('/ai-usage');
  if (!rows) redirect(`/${PORTAL_PATH}`);
  const today = new Date().toISOString().slice(0, 10);
  const month = rows.filter((r) => r.day.slice(0, 7) === today.slice(0, 7));
  const last = rows.filter((r) => r.day.slice(0, 7) !== today.slice(0, 7));
  return (
    <div className="stack">
      <div className="page-head">
        <h1>AI usage</h1>
        <p>
          Calls to the language models behind Rahbar, counted per day (UTC), by the model that
          answered: when one is full the next takes over. Cost is zero on the free tier. "Held back"
          are calls not made because a spending or per-minute limit was reached.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="empty-state card">
          No AI calls yet. AI is off until AI_PROVIDER=gemini and a Gemini API key are set on the
          server.
        </p>
      ) : (
        <>
          <Usage
            title="Totals"
            first="Period"
            rows={[
              ['Today', sum(month.filter((r) => r.day === today))],
              ['This month', sum(month)],
              ['Last month', sum(last)],
            ]}
          />
          <Usage title="This month by feature" first="Feature" rows={by(month, 'feature')} />
          <Usage title="This month by model" first="Model" rows={by(month, 'model')} />
          <Usage title="Day by day" first="Day" rows={by(rows, 'day')} />
        </>
      )}
    </div>
  );
}
