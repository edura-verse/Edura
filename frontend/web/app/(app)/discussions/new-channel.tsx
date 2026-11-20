'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';

export function NewChannel({ courses }: { courses: { id: string; name: string }[] }) {
  const router = useRouter();
  const [courseId, setCourseId] = useState(courses[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="card quiz-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        const { ok, data } = await send('POST', `/discussions/courses/${courseId}/channels`, {
          title,
        });
        if (ok) {
          setTitle('');
          router.refresh();
        } else setErr(messageFor(data.code as string | undefined));
      }}
    >
      <div className="card-body stack-sm">
        <div className="grid-2">
          <label>
            Course
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            New channel name
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        </div>
        <div className="row">
          <button type="submit" className="btn secondary">
            Add a channel
          </button>
        </div>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </form>
  );
}
