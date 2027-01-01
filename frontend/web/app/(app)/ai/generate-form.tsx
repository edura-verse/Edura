'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, Fragment, useRef, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../lib/client';
import { CampusChoice } from '../kit';
import { isQuestionKind } from './ai-bits';
import { type Source, SourceField } from './source-field';

// os-s9: one form for every kind of generation. Only curriculum inputs are asked for; the notes box
// is free text and is cleaned of phone numbers, CNICs and email addresses on the server.

export type Inputs = Record<string, unknown>;

const QUESTION_TYPES: [string, string][] = [
  ['mcq', 'Multiple choice'],
  ['true_false', 'True or false'],
  ['short_answer', 'Short answer'],
  ['long_answer', 'Long answer'],
  ['fill_blank', 'Fill in the blanks'],
  ['matching', 'Matching'],
];
interface Part {
  type: string;
  count: number;
  marks: number;
}
const DEFAULT_PARTS: Part[] = [
  { type: 'mcq', count: 5, marks: 1 },
  { type: 'short_answer', count: 3, marks: 2 },
];

const LABELS: Record<string, string> = {
  gradeLevel: 'Grade',
  subject: 'Subject',
  topic: 'Topic',
  objectives: 'Objectives',
  notes: 'Notes',
  parts: 'Question types',
  durationMinutes: 'Lesson length',
  days: 'Days',
  minutesPerDay: 'Minutes a day',
  count: 'How many',
  minutes: 'Minutes',
  activities: 'Activities',
  prompt: 'What the test should be',
  source: 'PDF',
};

const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown) => (Array.isArray(v) ? v.map(String).join('\n') : '');

function collect(
  kind: string,
  f: FormData,
  parts: Part[],
  paper?: unknown,
  source?: Source | null,
): Inputs {
  const s = (k: string) => String(f.get(k) ?? '').trim();
  const n = (k: string) => Number(f.get(k));
  const base = {
    gradeLevel: s('gradeLevel'),
    subject: s('subject'),
    topic: s('topic'),
    language: s('language') || 'en',
    objectives: lines(s('objectives')),
    notes: s('notes'),
  };
  switch (kind) {
    case 'lesson_plan':
      return { ...base, durationMinutes: n('durationMinutes') };
    case 'worksheet':
      return { ...base, parts, difficulty: s('difficulty') };
    case 'exam_questions':
      return { ...base, parts, difficulty: s('difficulty'), ...(paper ? { paper } : {}) };
    case 'quiz':
      return {
        ...base,
        prompt: s('prompt'),
        parts,
        difficulty: s('difficulty'),
        ...(source ? { source } : {}),
      };
    case 'explanation':
      return { ...base, depth: s('depth') };
    case 'revision_plan':
      return {
        ...base,
        days: n('days'),
        minutesPerDay: n('minutesPerDay'),
        weakAreas: s('weakAreas'),
      };
    case 'activities':
      return { ...base, count: n('count'), minutes: n('minutes'), materials: s('materials') };
    default:
      return { ...base, activities: lines(s('activities')) };
  }
}

export function GenerateForm({
  kind,
  initial = {},
  paper,
  submit = 'Generate',
}: {
  kind: string;
  /** Inputs to start from: a template, or the paper's subject and class. */
  initial?: Inputs;
  /** Exam builder: the paper these suggestions are for. */
  paper?: { examId: string; subjectId: string };
  submit?: string;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  // Made once when the form opens: a double click or a retry returns the first generation.
  const [key] = useState(() => crypto.randomUUID());
  const [parts, setParts] = useState<Part[]>(
    Array.isArray(initial.parts) && initial.parts.length
      ? (initial.parts as Part[])
      : DEFAULT_PARTS,
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [reading, setReading] = useState(false);
  const questions = isQuestionKind(kind);
  const quiz = kind === 'quiz';
  // Topic and language sit side by side on the test creator only.
  const Pair = quiz ? 'div' : Fragment;
  const total = parts.reduce((n, p) => n + p.count * p.marks, 0);
  const count = parts.reduce((n, p) => n + p.count, 0);
  const num = (k: string, fallback: number) => Number(initial[k] ?? fallback);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const campusId = f.get('campusId');
    const title = String(f.get('title') ?? '').trim();
    const res = await send('POST', '/ai-tools/generations', {
      kind,
      inputs: collect(kind, f, parts, paper, source),
      idempotencyKey: key,
      ...(title ? { title } : {}),
      ...(campusId ? { campusId } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setMsg({ ok: false, text: fieldProblems(res.data, LABELS) ?? messageFor(res.data) });
      return;
    }
    const removed = Number(res.data.redactions ?? 0);
    router.push(`/ai/generations/${String(res.data.id)}${removed ? `?removed=${removed}` : ''}`);
  }

  async function saveTemplate() {
    const f = form.current;
    if (!f) return;
    const data = new FormData(f);
    const name = String(data.get('templateName') ?? '').trim();
    if (!name) return setMsg({ ok: false, text: 'Give the template a name first.' });
    const res = await send('POST', '/ai-tools/templates', {
      kind,
      name,
      inputs: collect(kind, data, parts, undefined),
      shared: data.get('templateShared') === 'on',
    });
    setMsg(
      res.ok
        ? { ok: true, text: 'Saved to the Template Library.' }
        : { ok: false, text: fieldProblems(res.data, LABELS) ?? messageFor(res.data) },
    );
  }

  const setPart = (i: number, patch: Partial<Part>) =>
    setParts((ps) => ps.map((p, at) => (at === i ? { ...p, ...patch } : p)));
  const free = QUESTION_TYPES.filter(([t]) => !parts.some((p) => p.type === t));

  return (
    <form ref={form} onSubmit={onSubmit} className="form card card-body">
      <CampusChoice kind="one" />
      {quiz && (
        <>
          <SourceField source={source} onSource={setSource} onBusy={setReading} />
          <label>
            What should the test be?
            <textarea
              name="prompt"
              rows={3}
              maxLength={2000}
              required={!source}
              defaultValue={str(initial.prompt)}
              placeholder="e.g. A 20-minute test on photosynthesis. Keep the language simple."
            />
            <span className="hint">
              Needed if there is no PDF. Phone numbers, CNIC numbers, email addresses and the names
              of people in your organization are removed from this and from the PDF before anything
              is sent.
            </span>
          </label>
        </>
      )}
      <div className="grid-2">
        <label>
          Grade or class
          <input
            name="gradeLevel"
            required
            maxLength={40}
            defaultValue={str(initial.gradeLevel)}
            placeholder="e.g. Grade 7"
          />
        </label>
        <label>
          Subject
          <input
            name="subject"
            required
            maxLength={80}
            defaultValue={str(initial.subject)}
            placeholder="e.g. Science"
          />
        </label>
      </div>
      <Pair {...(quiz ? { className: 'grid-2' } : {})}>
        <label>
          {quiz ? 'Topic (optional)' : 'Topic'}
          <input
            name="topic"
            required={!quiz}
            maxLength={200}
            defaultValue={str(initial.topic)}
            placeholder="e.g. The water cycle"
          />
        </label>
        <label>
          Language
          <select name="language" defaultValue={str(initial.language) || 'en'}>
            <option value="en">English</option>
            <option value="ur">Urdu</option>
          </select>
        </label>
      </Pair>
      {!quiz && (
        <label>
          Learning objectives (one per line{kind === 'outcome_map' ? ', required' : ', optional'})
          <textarea
            name="objectives"
            rows={3}
            required={kind === 'outcome_map'}
            defaultValue={list(initial.objectives)}
          />
        </label>
      )}

      {kind === 'lesson_plan' && (
        <label>
          Lesson length (minutes)
          <input
            name="durationMinutes"
            type="number"
            min={10}
            max={180}
            required
            defaultValue={num('durationMinutes', 40)}
          />
        </label>
      )}

      {questions && (
        <fieldset className="stack-sm">
          <legend>Questions</legend>
          {parts.map((p, i) => (
            <div key={p.type} className={quiz ? 'row quiz-part' : 'row'}>
              <select
                aria-label="Question type"
                value={p.type}
                onChange={(e) => setPart(i, { type: e.target.value })}
              >
                {QUESTION_TYPES.filter(([t]) => t === p.type || free.some(([f]) => f === t)).map(
                  ([t, l]) => (
                    <option key={t} value={t}>
                      {l}
                    </option>
                  ),
                )}
              </select>
              <input
                aria-label="How many questions"
                type="number"
                min={1}
                max={15}
                value={p.count}
                onChange={(e) => setPart(i, { count: Number(e.target.value) })}
              />
              <span className="muted">questions of</span>
              <input
                aria-label="Marks for each question"
                type="number"
                min={quiz ? 1 : 0.5}
                max={20}
                step={quiz ? 1 : 0.5}
                value={p.marks}
                onChange={(e) => setPart(i, { marks: Number(e.target.value) })}
              />
              <span className="muted">marks each</span>
              {parts.length > 1 && (
                <button
                  type="button"
                  className="btn small secondary"
                  onClick={() => setParts((ps) => ps.filter((_, at) => at !== i))}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          <div className="row">
            {free[0] && parts.length < 6 && (
              <button
                type="button"
                className="btn small secondary"
                onClick={() =>
                  setParts((ps) => [...ps, { type: free[0]?.[0] ?? 'mcq', count: 3, marks: 1 }])
                }
              >
                Add a question type
              </button>
            )}
            <span className="muted">
              {count} questions, {total} marks in all
            </span>
          </div>
          <label>
            Difficulty
            <select name="difficulty" defaultValue={str(initial.difficulty) || 'mixed'}>
              <option value="mixed">A mix</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </label>
        </fieldset>
      )}

      {kind === 'explanation' && (
        <label>
          How much detail
          <select name="depth" defaultValue={str(initial.depth) || 'simple'}>
            <option value="simple">Simple</option>
            <option value="detailed">Detailed</option>
          </select>
        </label>
      )}

      {kind === 'revision_plan' && (
        <>
          <div className="grid-2">
            <label>
              Days to revise
              <input name="days" type="number" min={1} max={30} defaultValue={num('days', 7)} />
            </label>
            <label>
              Minutes a day
              <input
                name="minutesPerDay"
                type="number"
                min={15}
                max={240}
                defaultValue={num('minutesPerDay', 60)}
              />
            </label>
          </div>
          <label>
            Areas to spend more time on (optional)
            <textarea
              name="weakAreas"
              rows={2}
              maxLength={500}
              defaultValue={str(initial.weakAreas)}
            />
          </label>
        </>
      )}

      {kind === 'activities' && (
        <>
          <div className="grid-2">
            <label>
              How many ideas
              <input name="count" type="number" min={1} max={8} defaultValue={num('count', 3)} />
            </label>
            <label>
              Minutes each
              <input
                name="minutes"
                type="number"
                min={5}
                max={90}
                defaultValue={num('minutes', 20)}
              />
            </label>
          </div>
          <label>
            Materials you have (optional)
            <input name="materials" maxLength={300} defaultValue={str(initial.materials)} />
          </label>
        </>
      )}

      {kind === 'outcome_map' && (
        <label>
          Activities you plan (one per line)
          <textarea name="activities" rows={4} required defaultValue={list(initial.activities)} />
        </label>
      )}

      {!quiz && (
        <label>
          Notes for the AI (optional)
          <textarea name="notes" rows={2} maxLength={1000} defaultValue={str(initial.notes)} />
          <span className="hint">
            Do not type student names or contact details. Phone numbers, CNIC numbers, email
            addresses and the names of people in your organization are removed before anything is
            sent.
          </span>
        </label>
      )}
      <label>
        Name in Saved Generations (optional)
        <input name="title" maxLength={200} />
      </label>

      <details>
        <summary>Save these inputs as a template</summary>
        <div className="stack-sm">
          <label>
            Template name
            <input name="templateName" maxLength={100} />
          </label>
          <label className="check">
            <input className="switch" type="checkbox" name="templateShared" /> Share with everyone
            in the organization
          </label>
          <div className="row">
            <button type="button" className="btn small secondary" onClick={saveTemplate}>
              Save template
            </button>
          </div>
        </div>
      </details>

      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      {busy && (
        <p role="status" className="muted">
          Writing your draft. This can take up to a minute.
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || reading}>
          {busy ? 'Working…' : submit}
        </button>
      </div>
    </form>
  );
}
