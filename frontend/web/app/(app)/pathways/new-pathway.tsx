'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';

export function NewPathway() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="card quiz-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        const { ok, data } = await send('POST', '/pathways', {
          title,
          description: description || null,
        });
        if (ok) router.push(`/pathways/${data.id}`);
        else setErr(messageFor(data.code as string | undefined));
      }}
    >
      <div className="card-body stack-sm">
        <div className="grid-2">
          <label>
            Title
            <input
              type="text"
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Description (optional)
            <input
              type="text"
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>
        <div className="row">
          <button type="submit" className="btn">
            Create pathway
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
