import { fmtDate } from '../../../../lib/format';

/** GET /results/exams/:id/papers/:subjectId/print: the paper as students get it (+ key if asked). */
export interface PrintData {
  school: string;
  exam: string;
  className: string;
  subject: string;
  examDate: string | null;
  maxMarks: number;
  totalMarks: number;
  status: string | null;
  timeMinutes: number | null;
  instructions: string | null;
  sections: {
    id: string;
    heading: string;
    instructions: string | null;
    attemptAny: number | null;
    marks: number;
    questions: {
      id: string;
      type: string;
      prompt: string;
      marks: number;
      view: View;
      key?: string | null;
    }[];
  }[];
}
interface View {
  options?: { id: string; text: string }[];
  text?: string;
  unit?: string | null;
  lefts?: { id: string; text: string }[];
  rights?: { id: string; text: string }[];
  items?: { id: string; text: string }[];
  buckets?: { id: string; name: string }[];
  width?: number;
  height?: number;
}

export const PAPER_STATUS: Record<string, [string, 'ok' | 'warn' | 'danger' | undefined]> = {
  draft: ['Being written', undefined],
  submitted: ['Submitted for review', 'warn'],
  returned: ['Returned for changes', 'danger'],
  approved: ['Approved', 'ok'],
};

const letter = (i: number) => String.fromCharCode(97 + i);
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
function roman(n: number): string {
  if (n <= 10) return ROMAN[n - 1] as string;
  const tens = ['', 'x', 'xx', 'xxx', 'xl', 'l'][Math.floor(n / 10)] ?? `${n}`;
  return `${tens}${n % 10 ? ROMAN[(n % 10) - 1] : ''}`;
}
const marksText = (m: number) => `${m} mark${m === 1 ? '' : 's'}`;
const time = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;

function Body({ type, view }: { type: string; view: View }) {
  switch (type) {
    case 'mcq':
    case 'multi':
      return (
        <ol className="paper-options">
          {(view.options ?? []).map((o, i) => (
            <li key={o.id}>
              ({letter(i)}) {o.text}
            </li>
          ))}
        </ol>
      );
    case 'true_false':
      return <p className="muted">True / False</p>;
    case 'fill_blank':
      return <p>{(view.text ?? '').replace(/\{\{[A-Za-z0-9_]{1,20}\}\}/g, '____________')}</p>;
    case 'numeric':
      return view.unit ? <p className="muted">Answer in {view.unit}</p> : null;
    case 'matching':
      return (
        <table className="paper-match">
          <thead>
            <tr>
              <th>Column A</th>
              <th>Column B</th>
            </tr>
          </thead>
          <tbody>
            {(view.lefts ?? []).map((l, i) => (
              <tr key={l.id}>
                <td>
                  {i + 1}. {l.text}
                </td>
                <td>
                  ({letter(i)}) {view.rights?.[i]?.text}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'ordering':
      return (
        <ol className="paper-options">
          {(view.items ?? []).map((it, i) => (
            <li key={it.id}>
              ({letter(i)}) {it.text}
            </li>
          ))}
        </ol>
      );
    case 'categorize':
      return (
        <>
          <p>
            <strong>Groups:</strong> {(view.buckets ?? []).map((b) => b.name).join(' · ')}
          </p>
          <ol className="paper-options">
            {(view.items ?? []).map((it, i) => (
              <li key={it.id}>
                ({letter(i)}) {it.text}
              </li>
            ))}
          </ol>
        </>
      );
    case 'drawing':
      return (
        <div className="paper-box" style={{ height: Math.min(view.height ?? 300, 600) / 2 }} />
      );
    case 'passage':
      return <p className="paper-passage">{view.text}</p>;
    default:
      return null;
  }
}

/** The printed exam paper: header, then Q1, Q2... with their sub-questions (i), (ii)... */
export function PaperView({ p, showKey }: { p: PrintData; showKey?: boolean }) {
  return (
    <article className="paper">
      <header className="paper-head">
        <h2>{p.school}</h2>
        <p>
          <strong>{p.exam}</strong> · {p.className}
        </p>
        <p>
          <strong>{p.subject}</strong>
          {p.examDate ? ` · ${fmtDate(p.examDate)}` : ''}
        </p>
        <p className="paper-meta">
          {p.timeMinutes ? <span>Time allowed: {time(p.timeMinutes)}</span> : <span />}
          <span>Total marks: {p.maxMarks}</span>
        </p>
        {p.instructions && <p className="paper-instructions">{p.instructions}</p>}
      </header>
      {showKey && <p className="alert">Answer key: for teachers only. Do not give to students.</p>}
      {p.sections.map((s, si) => {
        let n = 0;
        return (
          <section key={s.id} className="paper-q">
            <h3>
              <span>
                Q{si + 1}. {s.heading}
              </span>
              <span>({marksText(s.marks)})</span>
            </h3>
            {(s.attemptAny || s.instructions) && (
              <p className="muted">
                {s.attemptAny ? `Attempt any ${s.attemptAny}. ` : ''}
                {s.instructions}
              </p>
            )}
            {s.questions.map((q) => {
              const passage = q.type === 'passage';
              if (!passage) n += 1;
              return (
                <div key={q.id} className="paper-sub">
                  <div className="paper-sub-head">
                    <span>
                      {!passage && <strong>({roman(n)}) </strong>}
                      {q.prompt}
                    </span>
                    {!passage && <span className="muted">[{q.marks}]</span>}
                  </div>
                  <Body type={q.type} view={q.view} />
                  {showKey && q.key && <p className="paper-key">Answer: {q.key}</p>}
                </div>
              );
            })}
          </section>
        );
      })}
    </article>
  );
}
