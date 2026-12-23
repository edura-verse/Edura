import { apiGet, requireSession } from '../../../../lib/session';
import { PageHead } from '../../ui';

export const metadata = { title: 'Exam date sheet' };

interface Sheet {
  examId: string;
  name: string;
  className: string;
  studentUserId: string;
  studentName: string;
  announcedAt: string;
  holidays: { date: string; name: string }[];
  papers: {
    subject: string;
    date: string | null;
    startTime: string | null;
    endTime: string | null;
    format: string | null;
    maxMarks: number;
  }[];
}

const FORMAT: Record<string, string> = {
  written: 'Written',
  oral: 'Oral',
  practical: 'Practical',
  mcq: 'MCQ',
};
const TONES = ['pen', 'board', 'hl', 'ochre', 'violet', 'red', 'blue'];
const tone = (s: string) => TONES[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length];
const day = (d: string, o: Intl.DateTimeFormatOptions) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

/** A student's (or guardian's) announced exam date sheet: where the "dates announced" bell lands. */
export default async function ExamDates() {
  await requireSession();
  const sheets = (await apiGet<Sheet[]>('/me/exam-dates')) ?? [];
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="stack sx-page">
      <PageHead
        title="Exam date sheet"
        sub="Your papers, with the day, time and format of each. Dates appear here as soon as your school announces them."
      />
      {sheets.length === 0 && (
        <p className="empty-state card">No exam dates have been announced yet.</p>
      )}
      {sheets.map((s) => {
        const dated = s.papers.filter((p) => p.date);
        const first = dated[0]?.date;
        const left = first
          ? Math.round(
              (Date.parse(`${first}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
            )
          : null;
        const rows = [
          ...dated.map((p) => ({ date: p.date as string, paper: p })),
          ...s.holidays.map((h) => ({ date: h.date, holiday: h.name })),
        ].sort((a, b) => a.date.localeCompare(b.date));
        return (
          <div className="sx-body" key={`${s.examId}${s.studentUserId}`}>
            <section className="sx-sheet">
              <header>
                <span className="sx-label ink">
                  {s.name.toUpperCase()} · {s.className.toUpperCase()}
                  {s.studentName ? ` · ${s.studentName.toUpperCase()}` : ''}
                </span>
                {Date.now() - Date.parse(s.announcedAt) < 86_400_000 * 2 && (
                  <span className="sx-tag">ANNOUNCED RECENTLY</span>
                )}
              </header>
              {rows.map((r) =>
                'holiday' in r ? (
                  <div className="sx-hol student" key={`h${r.date}`}>
                    <span className="sx-label ochre">
                      {day(r.date, {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                      }).toUpperCase()}
                    </span>
                    <b>Holiday: {r.holiday}</b>
                  </div>
                ) : (
                  <div className="sx-line" key={`${r.date}${r.paper.subject}`}>
                    <span className="sx-date">
                      <span className="sx-label">
                        {day(r.date, { weekday: 'short' }).toUpperCase()}
                      </span>
                      <b>{day(r.date, { day: 'numeric', month: 'short' })}</b>
                    </span>
                    <span className={`sx-chip tone-${tone(r.paper.subject)}`}>
                      {r.paper.subject}
                    </span>
                    <span className="sx-time">
                      {r.paper.startTime
                        ? `${r.paper.startTime} – ${r.paper.endTime}`
                        : 'Time to be told'}
                    </span>
                    <span className="sx-fmt">
                      {FORMAT[r.paper.format ?? ''] ?? '—'}
                      <small className="sx-label">OUT OF {r.paper.maxMarks}</small>
                    </span>
                  </div>
                ),
              )}
            </section>
            <aside className="sx-slip">
              {left !== null && left >= 0 && (
                <>
                  <p className="sx-label red">STARTS IN</p>
                  <p className="sx-big">
                    <b>{left}</b> {left === 1 ? 'day' : 'days'}, on{' '}
                    {first && day(first, { weekday: 'short', day: 'numeric', month: 'short' })}
                  </p>
                  <hr className="sx-rule" />
                </>
              )}
              <p className="sx-label ink">BEFORE THE EXAM</p>
              <ul className="sx-checks">
                <li className="ok">
                  <span aria-hidden>✓</span>Check each paper’s time and format
                </li>
                <li className="ok">
                  <span aria-hidden>✓</span>Pack pencils, eraser and ruler
                </li>
                <li className="ok">
                  <span aria-hidden>✓</span>Oral papers: wait outside your class
                </li>
              </ul>
            </aside>
          </div>
        );
      })}
    </div>
  );
}
