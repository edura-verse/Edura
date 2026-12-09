'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';
import { todayPk } from '../../../../../lib/format';
import { DateInput } from '../../../../date-input';
import { type Template, TemplateGrid } from '../../template-grid';
import { KINDS } from '../shared';

export interface Design {
  id: string;
  name: string;
}
interface Student {
  userId: string;
  name: string;
}

const PLACES = ['1st Position', '2nd Position', '3rd Position'];

export function IssueForm({
  classes,
  templates,
  designs,
  defaultTemplate,
  classId: firstClass,
  top3,
}: {
  classes: { id: string; name: string }[];
  templates: Template[];
  designs: Design[];
  defaultTemplate: string;
  classId?: string;
  top3?: string[];
}) {
  const router = useRouter();
  const ranked = top3?.length && firstClass ? top3 : null;
  const [kind, setKind] = useState(ranked ? 'position' : 'merit');
  const [title, setTitle] = useState(KINDS[ranked ? 'position' : 'merit']?.title ?? '');
  const [useDesign, setUseDesign] = useState(false);
  const [templateKey, setTemplateKey] = useState(defaultTemplate);
  const [designId, setDesignId] = useState(designs[0]?.id ?? '');
  const [classId, setClassId] = useState(
    classes.some((c) => c.id === firstClass) ? (firstClass ?? '') : '',
  );
  const [roster, setRoster] = useState<Student[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Leaderboard prefill: one title per student, in rank order.
  const [places, setPlaces] = useState<{ id: string; title: string }[] | null>(
    ranked?.map((id, i) => ({ id, title: PLACES[i] ?? '' })) ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setRoster(null);
    setPicked(new Set());
    if (!classId) return;
    let live = true;
    fetch(`/api/academics/classes/${classId}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { students: [] }))
      .then((d: { students?: (Student & { status: string; archived: boolean })[] }) => {
        if (live)
          setRoster((d.students ?? []).filter((s) => s.status === 'enrolled' && !s.archived));
      })
      .catch(() => live && setRoster([]));
    return () => {
      live = false;
    };
  }, [classId]);

  const nameOf = (id: string) => roster?.find((s) => s.userId === id)?.name ?? '…';
  const allPicked = !!roster?.length && picked.size === roster.length;

  function changeKind(k: string) {
    // Keep a title the person typed; replace one that was only the old default.
    if (title === (KINDS[kind]?.title ?? '')) setTitle(KINDS[k]?.title ?? '');
    setKind(k);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const items = places
      ? places.map((p) => ({ studentUserId: p.id, title: p.title.trim() }))
      : [...picked].map((id) => ({ studentUserId: id, title: title.trim() }));
    if (!items.length) return setErr('Tick at least one student.');
    setBusy(true);
    setErr(null);
    const res = await send('POST', '/certificates', {
      kind,
      ...(useDesign ? { designId } : { templateKey }),
      body: String(f.get('body') ?? '').trim() || null,
      issuedOn: String(f.get('issuedOn') ?? '') || undefined,
      classId: classId || undefined,
      items,
    });
    setBusy(false);
    if (!res.ok)
      return setErr(
        fieldProblems(res.data, { title: 'Title', body: 'Wording', issuedOn: 'Date' }) ??
          messageFor(res.data.code),
      );
    const ids = (res.data.ids as string[]) ?? [];
    // ponytail: ids ride in the URL so the list can offer them; past 100 they would make it too long.
    router.push(
      ids.length <= 100
        ? `/results/certificates?new=${ids.join(',')}`
        : `/results/certificates?classId=${classId}`,
    );
  }

  return (
    <form className="form card card-body" onSubmit={submit}>
      <label>
        Kind
        <select value={kind} onChange={(e) => changeKind(e.target.value)}>
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="choice">
        <legend>Look</legend>
        {designs.length > 0 && (
          <div className="row">
            <label className="check">
              <input
                type="radio"
                name="look"
                checked={!useDesign}
                onChange={() => setUseDesign(false)}
              />
              <span>Built-in template</span>
            </label>
            <label className="check">
              <input
                type="radio"
                name="look"
                checked={useDesign}
                onChange={() => setUseDesign(true)}
              />
              <span>The organization's own design</span>
            </label>
          </div>
        )}
        {useDesign ? (
          <label>
            Design
            <select value={designId} onChange={(e) => setDesignId(e.target.value)} required>
              {designs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <TemplateGrid templates={templates} value={templateKey} onChange={setTemplateKey} />
        )}
      </fieldset>

      <label>
        Class
        <select
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          disabled={!!places}
          required
        >
          <option value="">Choose…</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>

      {places ? (
        <fieldset className="choice">
          <legend>Positions</legend>
          {places.map((p, i) => (
            <label key={p.id}>
              {nameOf(p.id)}
              <input
                value={p.title}
                required
                minLength={2}
                maxLength={120}
                onChange={(e) =>
                  setPlaces(places.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))
                }
              />
            </label>
          ))}
          <button
            type="button"
            className="btn secondary small"
            onClick={() => {
              setPicked(new Set(places.map((p) => p.id)));
              setPlaces(null);
            }}
          >
            Pick students instead
          </button>
        </fieldset>
      ) : (
        <>
          {classId && (
            <fieldset className="choice">
              <legend>Students</legend>
              {roster === null ? (
                <p className="muted">Loading…</p>
              ) : roster.length === 0 ? (
                <p className="muted">Nobody is enrolled in this class.</p>
              ) : (
                <>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={allPicked}
                      onChange={() =>
                        setPicked(allPicked ? new Set() : new Set(roster.map((s) => s.userId)))
                      }
                    />
                    <span>
                      <strong>Select all</strong> ({picked.size} of {roster.length})
                    </span>
                  </label>
                  {roster.map((s) => (
                    <label key={s.userId} className="check">
                      <input
                        type="checkbox"
                        checked={picked.has(s.userId)}
                        onChange={() =>
                          setPicked((p) => {
                            const n = new Set(p);
                            n.has(s.userId) ? n.delete(s.userId) : n.add(s.userId);
                            return n;
                          })
                        }
                      />
                      <span>{s.name}</span>
                    </label>
                  ))}
                </>
              )}
            </fieldset>
          )}
          <label>
            Title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={2}
              maxLength={120}
            />
            <span className="hint">The same title goes on every certificate.</span>
          </label>
        </>
      )}

      <label>
        Wording<span className="hint"> (optional)</span>
        <textarea
          name="body"
          rows={3}
          maxLength={400}
          placeholder="For outstanding performance this term."
        />
      </label>
      <label>
        Date
        <DateInput name="issuedOn" defaultValue={todayPk()} required />
      </label>

      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || (useDesign && !designId)}>
          {busy ? 'Issuing…' : 'Issue certificates'}
        </button>
      </div>
    </form>
  );
}
