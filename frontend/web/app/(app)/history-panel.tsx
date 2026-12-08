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
  const rows = (await apiGet<Row[]>(`/audit/record/${type}/${id}`)) ?? [];
  return (
    <Card title="History">
      {rows.length ? (
        <ol className={s.list}>
          {rows.map((r) => (
            <li key={r.id}>
              <time dateTime={r.at}>
                {new Date(r.at).toLocaleString('en-GB', {
                  timeZone: 'Asia/Karachi',
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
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
