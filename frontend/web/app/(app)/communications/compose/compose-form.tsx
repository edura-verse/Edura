'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { zonedToIso } from '../../../../lib/format';
import { DateTimeInput } from '../../../date-time-input';
import { type PickStudent, StudentPicker } from '../../student-picker';
import { CHANNEL_LABEL } from '../hub-ui';

interface Preview {
  total: number;
  byKind: Record<string, number>;
  reach: Record<string, { reachable: number; optedOut: number; noContact: number }>;
}
interface Template {
  id: string;
  name: string;
  subject: string | null;
  body: string;
  purpose: string;
}
interface Builtin {
  key: string;
  name: string;
  subject: string;
  body: string;
  purpose: string;
  fee?: string;
}
type Fee = '' | 'overdue' | 'outstanding' | 'paid_up' | 'due_in' | 'overdue_by';

const STEPS = ['Audience', 'Message', 'Channels', 'When', 'Confirm'] as const;
const SENDER = ['event_name', 'event_date', 'event_time', 'venue', 'details'];
const ROLE = { staff: 'Staff', students: 'Students', guardians: 'Guardians' } as const;
const placeholdersIn = (t: string) => [
  ...new Set([...t.matchAll(/\{([^{}]*)\}/g)].map((m) => (m[1] ?? '').trim())),
];

/** The Compose wizard: audience, message, channels, schedule, confirm. Nothing is sent until the last step. */
export function ComposeForm({
  options,
  whatsappTemplates,
  templates,
  builtin,
  placeholders,
  classes,
  sections,
  campuses,
  staff,
  students,
  canFees,
  canEmergency,
  preset,
}: {
  options: { channel: string; ready: boolean; sandbox: boolean; problem?: string }[];
  whatsappTemplates: {
    id: string;
    name: string;
    language: string;
    body: string;
    variables: string[];
  }[];
  templates: Template[];
  builtin: Builtin[];
  placeholders: { name: string; help: string }[];
  classes: { id: string; name: string }[];
  sections: { id: string; name: string }[];
  campuses: { id: string; name: string }[];
  staff: { userId: string; name: string }[];
  students: PickStudent[];
  canFees: boolean;
  canEmergency: boolean;
  preset?: 'overdue-fees';
}) {
  const router = useRouter();
  // One key for this form: pressing Send twice (or a slow network retry) makes one campaign.
  const key = useRef(crypto.randomUUID());
  const [step, setStep] = useState(0);
  const [roles, setRoles] = useState<string[]>(preset ? ['guardians'] : ['guardians']);
  const [campusIds, setCampusIds] = useState<string[]>([]);
  const [classIds, setClassIds] = useState<string[]>([]);
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [fee, setFee] = useState<Fee>(preset ? 'overdue' : '');
  const [feeDays, setFeeDays] = useState('3');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pickedStaff, setPickedStaff] = useState<Set<string>>(new Set());
  const start = preset ? builtin.find((b) => b.key === 'fee_overdue') : undefined;
  const [kind, setKind] = useState(preset ? 'fee_reminder' : 'announcement');
  const [title, setTitle] = useState(start?.subject ?? '');
  const [body, setBody] = useState(start?.body ?? '');
  const [vars, setVars] = useState<Record<string, string>>({});
  const [channels, setChannels] = useState<string[]>([]);
  const [waId, setWaId] = useState('');
  const [mode, setMode] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const audience = useMemo(() => {
    const feeStatus =
      fee === '' || !canFees
        ? undefined
        : fee === 'due_in' || fee === 'overdue_by'
          ? { state: fee, days: Number(feeDays) || 0 }
          : { state: fee };
    return {
      roles,
      campusIds,
      classIds,
      sectionIds,
      userIds: [...picked, ...pickedStaff],
      ...(feeStatus && { feeStatus }),
    };
  }, [roles, campusIds, classIds, sectionIds, picked, pickedStaff, fee, feeDays, canFees]);
  const feeOk = roles.every((r) => r !== 'staff');

  // Recount whenever the audience changes (the count is what stops a wrong click reaching 500 homes).
  useEffect(() => {
    if (!roles.length && !audience.userIds.length) {
      setPreview(null);
      return;
    }
    const t = setTimeout(async () => {
      const r = await send(
        'POST',
        '/communications/audience/preview',
        feeOk ? audience : { ...audience, feeStatus: undefined },
      );
      if (r.ok) {
        setPreview(r.data as unknown as Preview);
        setPreviewErr(null);
      } else setPreviewErr(messageFor(r.data.code));
    }, 300);
    return () => clearTimeout(t);
  }, [audience, roles.length, feeOk]);

  const toggle = (list: string[], v: string, set: (x: string[]) => void) =>
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const wa = whatsappTemplates.find((t) => t.id === waId);
  const used = [
    ...new Set([
      ...placeholdersIn(title),
      ...placeholdersIn(body),
      ...(wa ? placeholdersIn(wa.body) : []),
    ]),
  ];
  const asks = used.filter((n) => SENDER.includes(n));
  const unknown = used.filter((n) => !placeholders.some((p) => p.name === n));
  const ready = options.filter((o) => o.ready);

  const applyTemplate = (t: { subject: string | null; body: string; fee?: string }) => {
    setTitle(t.subject ?? '');
    setBody(t.body);
    if (t.fee === 'overdue') setFee('overdue');
    if (t.fee === 'due_in') setFee('due_in');
  };

  const problem = (n: number): string | null => {
    if (n >= 0 && !audience.roles.length && !audience.userIds.length)
      return 'Choose who it goes to.';
    if (n >= 1) {
      if (title.trim().length < 2) return 'Add a title.';
      if (body.trim().length < 2) return 'Write the message.';
      if (unknown.length) return `Unknown placeholder: ${unknown.map((u) => `{${u}}`).join(', ')}`;
      for (const a of asks) if (!vars[a]?.trim()) return `Fill in ${a.replace('_', ' ')}.`;
    }
    if (n >= 2 && channels.includes('whatsapp') && !waId)
      return 'Choose an approved WhatsApp template.';
    if (n >= 3 && mode === 'later' && !at) return 'Choose when to send it.';
    return null;
  };

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await send('POST', '/communications/campaigns', {
      idempotencyKey: key.current,
      action: mode === 'later' ? 'schedule' : 'send',
      kind,
      title: title.trim(),
      body: body.trim(),
      audience: feeOk ? audience : { ...audience, feeStatus: undefined },
      channels,
      vars: Object.fromEntries(asks.map((a) => [a, vars[a] ?? ''])),
      whatsappTemplateId: channels.includes('whatsapp') ? waId : undefined,
      emergency,
      scheduledAt: mode === 'later' ? zonedToIso(at) : undefined,
    });
    setBusy(false);
    if (res.ok) router.push(`/communications/campaigns/${res.data.id}`);
    else
      setError(
        messageFor(res.data.code, {
          COMMS_NO_RECIPIENTS: 'Nobody is in that audience. Go back and change who it goes to.',
        }),
      );
  }

  const err = problem(step);
  const external = channels.filter((c) => c !== 'in_app');
  return (
    <div className="form card card-body">
      <ol className="steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === step ? 'step' : undefined}
            className={i === step ? 'current' : i < step ? 'done' : ''}
          >
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="stack">
          <fieldset className="choice">
            <legend>Who</legend>
            {(Object.keys(ROLE) as (keyof typeof ROLE)[]).map((r) => (
              <label key={r} className="check">
                <input
                  type="checkbox"
                  checked={roles.includes(r)}
                  onChange={() => toggle(roles, r, setRoles)}
                />
                <span>{ROLE[r]}</span>
              </label>
            ))}
          </fieldset>
          {campuses.length > 1 && (
            <fieldset className="choice">
              <legend>Campus (none ticked = all)</legend>
              {campuses.map((c) => (
                <label key={c.id} className="check">
                  <input
                    type="checkbox"
                    checked={campusIds.includes(c.id)}
                    onChange={() => toggle(campusIds, c.id, setCampusIds)}
                  />
                  <span>{c.name}</span>
                </label>
              ))}
            </fieldset>
          )}
          <fieldset className="choice">
            <legend>Classes (none ticked = all)</legend>
            {classes.map((c) => (
              <label key={c.id} className="check">
                <input
                  type="checkbox"
                  checked={classIds.includes(c.id)}
                  onChange={() => toggle(classIds, c.id, setClassIds)}
                />
                <span>{c.name}</span>
              </label>
            ))}
          </fieldset>
          {sections.length > 1 && (
            <fieldset className="choice">
              <legend>Sections (none ticked = all)</legend>
              {sections.map((c) => (
                <label key={c.id} className="check">
                  <input
                    type="checkbox"
                    checked={sectionIds.includes(c.id)}
                    onChange={() => toggle(sectionIds, c.id, setSectionIds)}
                  />
                  <span>{c.name}</span>
                </label>
              ))}
            </fieldset>
          )}
          {canFees && feeOk && (
            <label>
              Fee status <span className="hint">(optional)</span>
              <select value={fee} onChange={(e) => setFee(e.target.value as Fee)}>
                <option value="">Everyone</option>
                <option value="overdue">Has an overdue fee</option>
                <option value="outstanding">Has any unpaid fee</option>
                <option value="due_in">Fee due in a number of days</option>
                <option value="overdue_by">Fee overdue by a number of days</option>
                <option value="paid_up">Nothing unpaid</option>
              </select>
              <span className="hint">Narrows students and guardians to those matching.</span>
            </label>
          )}
          {(fee === 'due_in' || fee === 'overdue_by') && feeOk && (
            <label>
              Days
              <input
                type="number"
                min={fee === 'due_in' ? 0 : 1}
                max={fee === 'due_in' ? 60 : 365}
                value={feeDays}
                onChange={(e) => setFeeDays(e.target.value)}
              />
            </label>
          )}
          {staff.length > 0 && (
            <details>
              <summary>Add individual staff ({pickedStaff.size} chosen)</summary>
              <div className="choice">
                {staff.map((p) => (
                  <label key={p.userId} className="check">
                    <input
                      type="checkbox"
                      checked={pickedStaff.has(p.userId)}
                      onChange={() =>
                        setPickedStaff((s) => {
                          const n = new Set(s);
                          n.has(p.userId) ? n.delete(p.userId) : n.add(p.userId);
                          return n;
                        })
                      }
                    />
                    <span>{p.name}</span>
                  </label>
                ))}
              </div>
            </details>
          )}
          {students.length > 0 && (
            <details>
              <summary>Add individual students ({picked.size} chosen)</summary>
              <StudentPicker students={students} picked={picked} onPick={setPicked} />
            </details>
          )}
          <p role="status" className="notice">
            {previewErr ? (
              previewErr
            ) : preview ? (
              <>
                <strong>{preview.total}</strong> {preview.total === 1 ? 'person' : 'people'} will
                receive this
                {Object.entries(preview.byKind).filter(([, n]) => n).length > 0 &&
                  ` (${Object.entries(preview.byKind)
                    .filter(([, n]) => n)
                    .map(([k, n]) => `${n} ${k}`)
                    .join(', ')})`}
                .
              </>
            ) : (
              'Choose who it goes to to see how many people it reaches.'
            )}
          </p>
        </div>
      )}

      {step === 1 && (
        <div className="stack">
          <label>
            Type
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="announcement">Announcement</option>
              <option value="notice">Notice</option>
              <option value="class_message">Class message</option>
              <option value="event">Event</option>
              <option value="exam">Examination</option>
              <option value="fee_reminder">Fee reminder</option>
            </select>
          </label>
          <label>
            Start from a template <span className="hint">(optional)</span>
            <select
              value=""
              onChange={(e) => {
                const [src, id] = e.target.value.split(':');
                const t =
                  src === 'b'
                    ? builtin.find((x) => x.key === id)
                    : templates.find((x) => x.id === id);
                if (t) applyTemplate(t as never);
              }}
            >
              <option value="">— none —</option>
              {builtin.map((b) => (
                <option key={b.key} value={`b:${b.key}`}>
                  {b.name} (ready-made)
                </option>
              ))}
              {templates.map((t) => (
                <option key={t.id} value={`t:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Title <span className="hint">(also the email subject)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              required
            />
          </label>
          <label>
            Message
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={6}
              maxLength={2000}
              required
            />
            <span className="hint">
              Placeholders you can use:{' '}
              {placeholders
                .filter((p) => !SENDER.includes(p.name))
                .map((p) => `{${p.name}}`)
                .join(' ')}
              . Add {'{event_name}'}, {'{event_date}'}, {'{event_time}'}, {'{venue}'} or{' '}
              {'{details}'} and you will be asked to fill them in.
            </span>
          </label>
          {asks.map((a) => (
            <label key={a}>
              {a.replace('_', ' ')}
              <input
                value={vars[a] ?? ''}
                onChange={(e) => setVars({ ...vars, [a]: e.target.value })}
                maxLength={300}
                required
              />
            </label>
          ))}
          {unknown.length > 0 && (
            <p role="alert" className="alert">
              Unknown placeholder: {unknown.map((u) => `{${u}}`).join(', ')}
            </p>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="stack">
          <p>
            <strong>In-app</strong> always reaches everyone, even people who switched everything
            else off.
          </p>
          {options.map((o) => {
            const r = preview?.reach[o.channel];
            return (
              <label key={o.channel} className="check">
                <input
                  type="checkbox"
                  disabled={!o.ready}
                  checked={channels.includes(o.channel)}
                  onChange={() => toggle(channels, o.channel, setChannels)}
                />
                <span>
                  {CHANNEL_LABEL[o.channel]}
                  {o.sandbox && ' (test mode: nothing is really sent)'}
                  {!o.ready && ` — not set up${o.problem ? `: ${o.problem}` : ''}`}
                  {o.ready && r && channels.includes(o.channel) && (
                    <span className="hint">
                      {' '}
                      {r.reachable} reachable, {r.optedOut} opted out, {r.noContact} with no{' '}
                      {o.channel === 'email' ? 'email' : 'phone'} on file
                    </span>
                  )}
                </span>
              </label>
            );
          })}
          {channels.includes('whatsapp') && (
            <label>
              WhatsApp template{' '}
              <span className="hint">(only templates Meta approved can be sent)</span>
              <select value={waId} onChange={(e) => setWaId(e.target.value)} required>
                <option value="">Choose…</option>
                {whatsappTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.language})
                  </option>
                ))}
              </select>
              {wa && <span className="hint">{wa.body}</span>}
            </label>
          )}
          {ready.length === 0 && (
            <p className="muted">
              No outside channel is set up yet. The message will go in-app only.
            </p>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="stack">
          <fieldset className="choice">
            <legend>When</legend>
            <label className="check">
              <input
                type="radio"
                name="when"
                checked={mode === 'now'}
                onChange={() => setMode('now')}
              />
              <span>Send now</span>
            </label>
            <label className="check">
              <input
                type="radio"
                name="when"
                checked={mode === 'later'}
                onChange={() => setMode('later')}
              />
              <span>Send later</span>
            </label>
          </fieldset>
          {mode === 'later' && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control
            <label>
              Date and time (Pakistan time)
              <DateTimeInput value={at} onChange={setAt} required />
            </label>
          )}
        </div>
      )}

      {step === 4 && (
        <div className="stack">
          <dl className="kv">
            <dt>To</dt>
            <dd>{preview ? `${preview.total} people` : '—'}</dd>
            <dt>Title</dt>
            <dd>{title}</dd>
            <dt>Message</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>{body}</dd>
            <dt>Channels</dt>
            <dd>
              In-app{external.length ? `, ${external.map((c) => CHANNEL_LABEL[c]).join(', ')}` : ''}
            </dd>
            <dt>When</dt>
            <dd>{mode === 'now' ? 'Now' : new Date(at).toLocaleString('en-GB')}</dd>
          </dl>
          {canEmergency && (
            <label className="check">
              <input
                className="switch"
                type="checkbox"
                checked={emergency}
                onChange={(e) => setEmergency(e.target.checked)}
              />
              <span>
                <strong>Emergency notice.</strong> Sent on every channel chosen even to people who
                opted out. Use it only when people must know now. It is recorded in the audit log.
              </span>
            </label>
          )}
        </div>
      )}

      {err && step < 4 && <p className="hint">{err}</p>}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        {step > 0 && (
          <button type="button" className="btn secondary" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {step < 4 ? (
          <button
            type="button"
            className="btn"
            disabled={Boolean(err) || (step === 0 && !preview)}
            onClick={() => setStep(step + 1)}
          >
            Next
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={busy || Boolean(problem(4)) || !preview?.total}
            onClick={submit}
          >
            {busy
              ? 'Sending…'
              : mode === 'later'
                ? 'Schedule'
                : emergency
                  ? 'Send emergency notice'
                  : 'Send'}
          </button>
        )}
      </div>
    </div>
  );
}
