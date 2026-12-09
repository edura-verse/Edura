'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { ActionButton } from '../../kit';
import type { LetterTemplate } from '../../letters-panel';

/** Edits one letter template, or (no `template`) adds a new one of the school's own. */
export function TemplateEditor({ template }: { template?: LetterTemplate }) {
  const router = useRouter();
  const [title, setTitle] = useState(template?.title ?? '');
  const [audience, setAudience] = useState<'student' | 'staff'>(template?.audience ?? 'student');
  const [body, setBody] = useState(template?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <div className="stack-sm quiz-form">
      <form
        className="stack-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          setSaved(false);
          const { ok, data } = template
            ? await send('PUT', `/letters/templates/${template.key}`, { title, body })
            : await send('POST', '/letters/templates', { title, audience, body });
          setBusy(false);
          if (ok) {
            setSaved(true);
            if (!template) {
              setTitle('');
              setBody('');
            }
            router.refresh();
          } else {
            // The server says which placeholder it did not know ("Unknown: nmae").
            const why = (data.detail as { message?: string }[] | undefined)?.[0]?.message;
            const base = messageFor(data.code as string | undefined);
            setErr(data.code === 'LETTER_TEMPLATE_INVALID' && why ? `${base} ${why}.` : base);
          }
        }}
      >
        <div className="grid-2">
          <label>
            Title
            <input
              required
              minLength={2}
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {template ? (
            <p className="muted">For {template.audience === 'staff' ? 'staff' : 'students'}</p>
          ) : (
            <label>
              For
              <select
                value={audience}
                onChange={(e) => setAudience(e.target.value as 'student' | 'staff')}
              >
                <option value="student">Students</option>
                <option value="staff">Staff</option>
              </select>
            </label>
          )}
        </div>
        <label>
          Letter text
          <textarea
            rows={10}
            required
            maxLength={6000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <div className="row">
          <button type="submit" className="btn small" disabled={busy}>
            {template ? 'Save' : 'Add template'}
          </button>
          {template?.edited && (
            <ActionButton
              label="Restore default"
              method="DELETE"
              endpoint={`/letters/templates/${template.key}`}
              confirm="Throw away your changes and go back to the original wording?"
            />
          )}
          {template && !template.builtIn && (
            <ActionButton
              label="Archive"
              tone="danger"
              method="DELETE"
              endpoint={`/letters/templates/${template.key}`}
              confirm="Archive this template? Letters already issued from it are not affected."
            />
          )}
          {saved && <span className="muted">Saved.</span>}
        </div>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </form>
    </div>
  );
}
