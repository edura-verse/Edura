'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { fmtDay } from '../../../../lib/format';
import { FileField } from '../../file-field';

export interface Role {
  key: string;
  name: string;
}
export interface Policy {
  id: string;
  title: string;
  body: string;
  roles: string[];
  version: number;
  fileName: string | null;
  createdAt: string;
}

const MB = 1024 * 1024;
const TYPES = '.pdf,.docx,.png,.jpg,.jpeg';
const PROBLEMS = {
  UNSUPPORTED_MEDIA_TYPE: 'Attach a PDF, a Word file (.docx) or a picture (PNG or JPEG).',
  PAYLOAD_TOO_LARGE: 'The file is too large. It can be up to 2 MB.',
};
const problem = (data: Record<string, unknown>) =>
  fieldProblems(data, { title: 'Title', body: 'Text', roles: 'Who can see it', name: 'File' }) ??
  messageFor(data.code as string | undefined, PROBLEMS);

/** Why this file cannot be attached, before anything is published. */
function refused(f: File): string | null {
  if (!/\.(pdf|docx|png|jpe?g)$/i.test(f.name)) return PROBLEMS.UNSUPPORTED_MEDIA_TYPE;
  if (f.size > 2 * MB) return PROBLEMS.PAYLOAD_TOO_LARGE;
  return null;
}

async function attach(id: string, f: File): Promise<string | null> {
  const res = await fetch(`/api/policies/${id}/file?name=${encodeURIComponent(f.name)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/octet-stream' },
    body: f,
  });
  if (res.ok) return null;
  return problem((await res.json().catch(() => ({}))) as Record<string, unknown>);
}

function RoleBoxes({ roles, ticked }: { roles: Role[]; ticked: string[] }) {
  return (
    <fieldset className="choice">
      <legend>Who can see it</legend>
      {roles.map((r) => (
        <label key={r.key} className="check">
          <input
            type="checkbox"
            name="roles"
            value={r.key}
            defaultChecked={ticked.includes(r.key)}
          />
          <span>{r.name}</span>
        </label>
      ))}
      <span className="hint">With nothing ticked, all staff see it.</span>
    </fieldset>
  );
}

/** A new policy, or the next version of one (`of`). */
export function PolicyForm({ roles, of }: { roles: Role[]; of?: Policy }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [round, setRound] = useState(0);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const picked = f.get('file');
    const file = picked instanceof File && picked.size > 0 ? picked : null;
    const bad = file && refused(file);
    if (bad) return setMsg({ ok: false, text: bad });
    setBusy(true);
    setMsg(null);
    const res = await send('POST', of ? `/policies/${of.id}/versions` : '/policies', {
      title: String(f.get('title') ?? ''),
      body: String(f.get('body') ?? ''),
      roles: f.getAll('roles').map(String),
      withFile: Boolean(file),
      keepFile: f.get('keepFile') === 'on',
    });
    if (!res.ok) {
      setBusy(false);
      return setMsg({ ok: false, text: problem(res.data) });
    }
    const id = String(res.data.id);
    const failed = file ? await attach(id, file) : null;
    if (failed) {
      // A new policy without its document is not what was asked for: take it back.
      if (!of) await send('DELETE', `/policies/${id}`);
      setBusy(false);
      if (of) router.refresh();
      return setMsg({
        ok: false,
        text: of
          ? `The new version was published without its file. ${failed}`
          : `Nothing was published. ${failed}`,
      });
    }
    setBusy(false);
    setMsg({ ok: true, text: of ? 'New version published.' : 'Published.' });
    if (!of) setRound((n) => n + 1);
    router.refresh();
  }

  return (
    <form className="form" onSubmit={onSubmit} key={round}>
      <label>
        Title
        <input name="title" required minLength={2} maxLength={150} defaultValue={of?.title} />
      </label>
      <label>
        Text <span className="hint">(optional with a file)</span>
        <textarea name="body" rows={6} maxLength={20000} defaultValue={of?.body} />
      </label>
      <label>
        File <span className="hint">(optional)</span>
        <FileField name="file" accept={TYPES} />
        <span className="hint">PDF, Word or a picture, up to 2 MB.</span>
      </label>
      {of?.fileName && (
        <label className="check">
          <input type="checkbox" className="switch" name="keepFile" defaultChecked />
          <span>Keep the current file ({of.fileName}) unless a new one is chosen</span>
        </label>
      )}
      <RoleBoxes roles={roles} ticked={of?.roles ?? []} />
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Publishing…' : of ? 'Publish new version' : 'Publish'}
        </button>
      </div>
    </form>
  );
}

/** The buttons under a policy, for whoever manages them. */
export function PolicyActions({ policy, roles }: { policy: Policy; roles: Role[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<'version' | 'roles' | 'earlier' | null>(null);
  const [earlier, setEarlier] = useState<Policy[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const toggle = (next: typeof open) => {
    setOpen(open === next ? null : next);
    setErr(null);
    setSaved(false);
  };

  async function showEarlier() {
    toggle('earlier');
    const res = await fetch(`/api/policies/${policy.id}/versions`, { credentials: 'same-origin' });
    if (!res.ok) return setErr('The earlier versions could not be loaded.');
    setEarlier(((await res.json()) as Policy[]).filter((v) => v.id !== policy.id));
  }

  return (
    <div className="stack-sm">
      <div className="row wrap">
        <button type="button" className="btn small secondary" onClick={() => toggle('version')}>
          New version
        </button>
        <button type="button" className="btn small secondary" onClick={() => toggle('roles')}>
          Who sees it
        </button>
        {policy.version > 1 && (
          <button type="button" className="btn small secondary" onClick={() => void showEarlier()}>
            Earlier versions
          </button>
        )}
        <button
          type="button"
          className="btn small secondary danger-text"
          onClick={async () => {
            if (!window.confirm(`Delete “${policy.title}” with all its versions?`)) return;
            const res = await send('DELETE', `/policies/${policy.id}`);
            if (res.ok) router.refresh();
            else setErr(problem(res.data));
          }}
        >
          Delete
        </button>
      </div>
      {open === 'version' && <PolicyForm roles={roles} of={policy} />}
      {open === 'roles' && (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            setErr(null);
            setSaved(false);
            const ticked = new FormData(e.currentTarget).getAll('roles').map(String);
            const res = await send('PATCH', `/policies/${policy.id}`, { roles: ticked });
            if (!res.ok) return setErr(problem(res.data));
            setSaved(true);
            router.refresh();
          }}
        >
          <RoleBoxes roles={roles} ticked={policy.roles} />
          {saved && (
            <p role="status" className="notice-ok">
              Saved.
            </p>
          )}
          <div className="row">
            <button type="submit" className="btn small">
              Save
            </button>
          </div>
        </form>
      )}
      {open === 'earlier' && (
        <ul className="todo">
          {earlier?.map((v) => (
            <li key={v.id}>
              <details>
                <summary>
                  Version {v.version} · {fmtDay(v.createdAt)}
                </summary>
                <p className="policy-text">{v.body || 'No text.'}</p>
              </details>
              {v.fileName && (
                <a href={`/api/policies/${v.id}/file`} download>
                  Open file
                </a>
              )}
            </li>
          ))}
          {!earlier && <li>Loading…</li>}
        </ul>
      )}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
