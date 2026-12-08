import { fmtDateTime } from '../../lib/format';
import { apiGet } from '../../lib/session';
import s from './history-panel.module.css';
import { Card } from './ui';

interface Row {
  id: string;
  at: string;
  text: string;
}

/** Plain-English history of one record (spec 2026-12-08 §2), for people with audit:read. */
export async function HistoryPanel({
  type,
  id,
}: {
  type: 'user' | 'fee_voucher' | 'exam' | 'letter';
  id: string;
}) {
  // apiGet answers null when the request failed, which is not the same as "nothing happened yet".
  const rows = await apiGet<Row[]>(`/audit/record/${type}/${id}`);
  return (
    <Card title="History">
      {rows === null ? (
        <p className="muted">Could not load history. Try again in a moment.</p>
      ) : rows.length ? (
        <ol className={s.list}>
          {rows.map((r) => (
            <li key={r.id}>
              <time dateTime={r.at}>{fmtDateTime(r.at)}</time>
              <span>{r.text}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No changes recorded yet.</p>
      )}
    </Card>
  );
}
