'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { courseClass, courseLabel } from '../../../../lib/format';
import { type FileRef } from '../../media';
import { UploadField } from '../../upload-field';

export interface Detail {
  pathway: { id: string; title: string; description: string | null; status: 'draft' | 'published' };
  courses: { id: string; name: string }[];
  resources: { title: string; url: string | null; fileId: string | null }[];
  students: {
    userId: string;
    name: string;
    percent: number;
    done: number;
    total: number;
    grade: number | null;
    certificate: string | null;
  }[];
}
interface R {
  key: string;
  mode: 'link' | 'file';
  title: string;
  url: string;
  file: FileRef | null;
}
let n = 0;
const key = () => `r${Date.now().toString(36)}${n++}`;

export function PathwayManager({
  id,
  d,
  courses,
  classes,
  canManage,
}: {
  id: string;
  d: Detail;
  courses: { id: string; name: string; className: string | null; sectionName: string | null }[];
  classes: { id: string; name: string }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>(d.courses.map((c) => c.id));
  const [resources, setResources] = useState<R[]>(
    d.resources.map((r) => ({
      key: key(),
      mode: r.fileId ? ('file' as const) : ('link' as const),
      title: r.title,
      url: r.url ?? '',
      file: r.fileId ? { id: r.fileId, kind: null } : null,
    })),
  );
  const [classId, setClassId] = useState('');
  const [fromCourse, setFromCourse] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(p: Promise<{ ok: boolean; data: Record<string, unknown> }>, done: string) {
    setBusy(true);
    setMsg(null);
    const { ok, data } = await p;
    setBusy(false);
    setMsg(
      ok
        ? {
            ok: true,
            text:
              typeof data.assigned === 'number'
                ? `${data.assigned} assigned${data.skipped ? `, ${data.skipped} skipped (payment pending)` : ''}.`
                : done,
          }
        : { ok: false, text: messageFor(data.code as string | undefined) },
    );
    if (ok) router.refresh();
  }

  return (
    <div className="stack quiz-form">
      {canManage && (
        <section className="card">
          <header className="card-head">
            <h2>Courses, in order</h2>
          </header>
          <div className="card-body stack-sm">
            <div className="checklist">
              {courses.map((c) => (
                <label key={c.id} className="check">
                  <input
                    type="checkbox"
                    checked={chosen.includes(c.id)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id),
                      )
                    }
                  />
                  {c.name}
                  {courseClass(c) && <small className="muted"> · {courseClass(c)}</small>}
                  {chosen.includes(c.id) && (
                    <strong className="muted"> #{chosen.indexOf(c.id) + 1}</strong>
                  )}
                </label>
              ))}
            </div>
            <p className="hint">
              They run in the order you tick them. Students assigned to the pathway are enrolled in
              each course.
            </p>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(
                    send('PUT', `/pathways/${id}/courses`, { courseIds: chosen }),
                    'Courses saved.',
                  )
                }
              >
                Save courses
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() =>
                  run(
                    send('PATCH', `/pathways/${id}`, {
                      status: d.pathway.status === 'published' ? 'draft' : 'published',
                    }),
                    d.pathway.status === 'published'
                      ? 'Back to draft.'
                      : 'Published: assigned students can see it.',
                  )
                }
              >
                {d.pathway.status === 'published' ? 'Make draft' : 'Publish'}
              </button>
            </div>
          </div>
        </section>
      )}

      {canManage && (
        <section className="card">
          <header className="card-head">
            <h2>Assign to students</h2>
          </header>
          <div className="card-body stack-sm">
            <div className="grid-2">
              <label>
                A whole class
                <select value={classId} onChange={(e) => setClassId(e.target.value)}>
                  <option value="">Choose a class…</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {courseLabel(c)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Or everyone in a course
                <select value={fromCourse} onChange={(e) => setFromCourse(e.target.value)}>
                  <option value="">Choose a course…</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {courseLabel(c)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={busy || (!classId && !fromCourse)}
                onClick={async () => {
                  let studentIds: string[] | undefined;
                  if (fromCourse) {
                    const res = await fetch(`/api/courses/${fromCourse}`, {
                      credentials: 'same-origin',
                    });
                    studentIds = res.ok
                      ? ((await res.json()) as { students: { userId: string }[] }).students.map(
                          (s) => s.userId,
                        )
                      : [];
                  }
                  await run(
                    send('POST', `/pathways/${id}/assign`, {
                      classId: classId || undefined,
                      studentIds,
                    }),
                    'Assigned.',
                  );
                }}
              >
                Assign
              </button>
            </div>
          </div>
        </section>
      )}

      {canManage && (
        <section className="card">
          <header className="card-head">
            <h2>Resources</h2>
          </header>
          <div className="card-body stack-sm">
            {resources.map((r) => (
              <div key={r.key} className="qe-row">
                <input
                  type="text"
                  aria-label="Resource title"
                  placeholder="Title"
                  maxLength={160}
                  value={r.title}
                  onChange={(e) =>
                    setResources((all) =>
                      all.map((x) => (x.key === r.key ? { ...x, title: e.target.value } : x)),
                    )
                  }
                />
                {r.mode === 'file' ? (
                  <UploadField
                    value={r.file}
                    onChange={(file) =>
                      setResources((all) => all.map((x) => (x.key === r.key ? { ...x, file } : x)))
                    }
                  />
                ) : (
                  <input
                    type="url"
                    aria-label="Link"
                    placeholder="https://…"
                    value={r.url}
                    onChange={(e) =>
                      setResources((all) =>
                        all.map((x) => (x.key === r.key ? { ...x, url: e.target.value } : x)),
                      )
                    }
                  />
                )}
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => setResources((all) => all.filter((x) => x.key !== r.key))}
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="row">
              <button
                type="button"
                className="btn secondary small"
                onClick={() =>
                  setResources((all) => [
                    ...all,
                    { key: key(), mode: 'link', title: '', url: '', file: null },
                  ])
                }
              >
                Add a link
              </button>
              <button
                type="button"
                className="btn secondary small"
                onClick={() =>
                  setResources((all) => [
                    ...all,
                    { key: key(), mode: 'file', title: '', url: '', file: null },
                  ])
                }
              >
                Add a file
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(
                    send('PUT', `/pathways/${id}/resources`, {
                      resources: resources.map((r) => ({
                        title: r.title,
                        url: r.mode === 'file' ? null : r.url,
                        fileId: r.mode === 'file' ? (r.file?.id ?? null) : null,
                      })),
                    }),
                    'Resources saved.',
                  )
                }
              >
                Save resources
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="card">
        <header className="card-head">
          <h2>Students ({d.students.length})</h2>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Progress</th>
                <th>Grade</th>
                <th>Certificate</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.students.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    Nobody is assigned yet.
                  </td>
                </tr>
              )}
              {d.students.map((s) => (
                <tr key={s.userId}>
                  <td>{s.name}</td>
                  <td>
                    {s.done} of {s.total} lessons ({s.percent}%)
                  </td>
                  <td>{s.grade === null ? '—' : `${s.grade}%`}</td>
                  <td>{s.certificate ?? '—'}</td>
                  <td>
                    {canManage && (
                      <button
                        type="button"
                        className="btn small secondary"
                        disabled={busy}
                        onClick={() =>
                          run(send('DELETE', `/pathways/${id}/students/${s.userId}`), 'Removed.')
                        }
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'status ok' : 'alert'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
