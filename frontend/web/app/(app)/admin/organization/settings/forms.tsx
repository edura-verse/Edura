'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';

type Defaults = {
  passingPercent?: number;
  libraryFinePerDayMinor?: number;
  workingDays?: number[];
  brandColor?: string;
};
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const KEYS: [keyof Defaults, string][] = [
  ['passingPercent', 'Passing mark'],
  ['libraryFinePerDayMinor', 'Library fine per day'],
  ['workingDays', 'Working days'],
  ['brandColor', 'Colour'],
];

/** The defaults form and the "apply to institutes" form (a custom body, so not the generic DataForm). */
export function DefaultsForm({
  defaults,
  institutes,
}: {
  defaults: Defaults;
  institutes: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body: Defaults = {};
    const pass = String(f.get('passingPercent') ?? '').trim();
    const fine = String(f.get('fine') ?? '').trim();
    const colour = String(f.get('brandColor') ?? '').trim();
    const days = f.getAll('workingDays').map(Number);
    if (pass) body.passingPercent = Number(pass);
    if (fine) body.libraryFinePerDayMinor = Math.round(Number(fine) * 100);
    if (days.length) body.workingDays = days;
    if (colour && f.get('useColour')) body.brandColor = colour;
    setBusy(true);
    const res = await send('PUT', '/org/settings', body);
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: 'Saved. Now choose the institutes below to apply them.' });
      router.refresh();
    } else
      setMsg({
        ok: false,
        text:
          fieldProblems(res.data, { passingPercent: 'Passing mark', brandColor: 'Colour' }) ??
          messageFor(res.data.code),
      });
  }

  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const institutionIds = f.getAll('institutionIds').map(String);
    const keys = f.getAll('keys').map(String);
    if (!institutionIds.length || !keys.length)
      return setMsg({ ok: false, text: 'Choose at least one setting and one institute.' });
    if (
      !window.confirm(
        `Replace these settings in ${institutionIds.length} institute(s)? Their own values for them are overwritten.`,
      )
    )
      return;
    setBusy(true);
    const res = await send('POST', '/org/settings/push', { institutionIds, keys });
    setBusy(false);
    setMsg(
      res.ok
        ? { ok: true, text: 'Applied. Each institute now has its own copy of these values.' }
        : { ok: false, text: messageFor(res.data.code) },
    );
  }

  return (
    <>
      <form onSubmit={save} className="form card card-body">
        <h2>The defaults</h2>
        <label>
          Passing mark (%)
          <input
            name="passingPercent"
            type="number"
            min={1}
            max={100}
            defaultValue={defaults.passingPercent}
          />
        </label>
        <label>
          Library fine per overdue day (rupees)
          <input
            name="fine"
            type="number"
            min={0}
            step="0.01"
            defaultValue={
              defaults.libraryFinePerDayMinor !== undefined
                ? defaults.libraryFinePerDayMinor / 100
                : undefined
            }
          />
        </label>
        <fieldset className="choice">
          <legend>Working days</legend>
          {DAYS.map((d, i) => (
            <label key={d} className="check">
              <input
                type="checkbox"
                name="workingDays"
                value={i + 1}
                defaultChecked={defaults.workingDays?.includes(i + 1)}
              />
              <span>{d}</span>
            </label>
          ))}
        </fieldset>
        <label className="check">
          <input
            className="switch"
            type="checkbox"
            name="useColour"
            defaultChecked={Boolean(defaults.brandColor)}
          />
          <span>Use one colour for every institute</span>
        </label>
        <label>
          Colour
          <input name="brandColor" type="color" defaultValue={defaults.brandColor ?? '#2563eb'} />
        </label>
        <div className="row">
          <button className="btn" type="submit" disabled={busy}>
            Save defaults
          </button>
        </div>
      </form>
      <form onSubmit={apply} className="form card card-body">
        <h2>Apply to institutes</h2>
        <fieldset className="choice">
          <legend>Which settings</legend>
          {KEYS.filter(([k]) => defaults[k] !== undefined).map(([k, label]) => (
            <label key={k} className="check">
              <input type="checkbox" name="keys" value={k} />
              <span>{label}</span>
            </label>
          ))}
          {!KEYS.some(([k]) => defaults[k] !== undefined) && (
            <span className="hint">Save a default above first.</span>
          )}
        </fieldset>
        <fieldset className="choice">
          <legend>Which institutes</legend>
          {institutes.map((i) => (
            <label key={i.id} className="check">
              <input type="checkbox" name="institutionIds" value={i.id} />
              <span>{i.name}</span>
            </label>
          ))}
        </fieldset>
        <div className="row">
          <button className="btn" type="submit" disabled={busy}>
            Apply
          </button>
        </div>
      </form>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
    </>
  );
}
