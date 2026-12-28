'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { messageFor, send } from '../../lib/client';
import { Icon } from '../icons';
import s from './rahbar.module.css';
import { type Mood, RahbarOwl } from './rahbar-owl';
import p from './rahbar-panel.module.css';
import { ReadAloud } from './read-aloud';

interface CardField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  value: string;
  options?: { value: string; label: string }[];
}
interface Card {
  name: string;
  title: string;
  fields: CardField[];
}
interface Reply {
  kind: 'answer' | 'guide' | 'denied' | 'unsure' | 'action';
  lang: 'en' | 'ru' | 'ur';
  title: string;
  lines: string[];
  link?: { href: string; label: string };
  suggestions?: string[];
  card?: Card;
}
type Msg = { id: number } & (
  | { from: 'me'; text: string }
  | { from: 'bot'; reply: Reply }
  | { from: 'error'; text: string }
);

const START: Reply = {
  kind: 'unsure',
  lang: 'en',
  title: 'Hi, I am Rahbar. Ask me how to do something in Edura, or about your data.',
  lines: ['English, Roman Urdu and اردو all work.'],
  suggestions: ['What can you do?', 'How do I change my password?'],
};

type Spot = { r: number; b: number };
/** Keep the button (68px, the owl's cap pokes 6px above) inside the window. */
const onScreen = ({ r, b }: Spot): Spot => ({
  r: Math.min(Math.max(r, 0), window.innerWidth - 72),
  b: Math.min(Math.max(b, 0), window.innerHeight - 78),
});

/** Rahbar ("guide"): the in-app assistant, named by the owner 2026-11-25. Everything it shows is decided by the backend for this session. */
export function Assistant() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([{ id: 0, from: 'bot', reply: START }]);
  const seq = useRef(1);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [mood, setMood] = useState<Mood>('idle');
  const [poke, setPoke] = useState(0);
  const [hello, setHello] = useState(false);
  // Drag Rahbar anywhere: offsets from the bottom-right corner, kept per browser.
  const [pos, setPos] = useState<Spot | null>(null);
  const drag = useRef<{ x: number; y: number; r: number; b: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const fab = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem('rahbar-pos') ?? 'null');
      if (p) setPos(onScreen(p));
    } catch {}
    const fit = () => setPos((p) => p && onScreen(p));
    // The sidebar's "stuck? ask Rahbar" note (topbar.tsx) opens the panel.
    const show = () => setOpen(true);
    window.addEventListener('resize', fit);
    window.addEventListener('rahbar:open', show);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('rahbar:open', show);
    };
  }, []);

  // Say hello once per visit, a moment after the page loads.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('rahbar-hello')) return;
      sessionStorage.setItem('rahbar-hello', '1');
    } catch {}
    const on = setTimeout(() => setHello(true), 1500);
    const off = setTimeout(() => setHello(false), 6500);
    return () => {
      clearTimeout(on);
      clearTimeout(off);
    };
  }, []);
  useEffect(() => {
    if (mood !== 'happy' && mood !== 'oops') return;
    const t = setTimeout(() => setMood('idle'), 1500);
    return () => clearTimeout(t);
  }, [mood]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when messages change
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup.
    end.current?.scrollIntoView({ block: 'end' });
  }, [msgs]);
  // Closing puts the keyboard back on the owl (not on first load).
  useEffect(() => {
    if (wasOpen.current && !open) fab.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const mine = seq.current++;
    // Only the person's own earlier questions go back (Rahbar's answers carry real names).
    const earlier = msgs.flatMap((m) => (m.from === 'me' ? [m.text] : [])).slice(-4);
    setMsgs((m) => [...m, { id: mine, from: 'me', text: question }]);
    setText('');
    setBusy(true);
    setMood('thinking');
    const res = await send('POST', '/assistant/ask', { text: question, earlier });
    setBusy(false);
    setMood(res.ok && (res.data as unknown as Reply).kind !== 'denied' ? 'happy' : 'oops');
    const id = seq.current++;
    setMsgs((m) => [
      ...m,
      res.ok
        ? { id, from: 'bot', reply: res.data as unknown as Reply }
        : { id, from: 'error', text: messageFor(res.data.code) },
    ]);
  }
  /** Confirm on a card: the action runs through its own route as this person. */
  async function confirm(card: Card, values: Record<string, string>): Promise<boolean> {
    setBusy(true);
    setMood('thinking');
    const res = await send('POST', '/assistant/act', { action: card.name, values });
    setBusy(false);
    setMood(res.ok ? 'happy' : 'oops');
    const id = seq.current++;
    const done = res.data as unknown as { title: string; lines: string[]; link?: string };
    setMsgs((m) => [
      ...m,
      res.ok
        ? {
            id,
            from: 'bot',
            reply: {
              kind: 'answer',
              lang: 'en',
              title: done.title,
              lines: done.lines,
              ...(done.link ? { link: { href: done.link, label: 'Open in Edura' } } : {}),
            },
          }
        : { id, from: 'error', text: messageFor(res.data.code) },
    ]);
    return res.ok;
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(text);
  };

  return (
    <>
      {open && (
        <section className={p.panel} role="dialog" aria-label="Rahbar">
          <header className={p.head}>
            <button
              type="button"
              className={p.avatar}
              aria-label="Poke Rahbar"
              onClick={() => setPoke((n) => n + 1)}
            >
              <RahbarOwl mood={mood} size={48} poke={poke} />
            </button>
            <div>
              <strong className={p.name}>Rahbar</strong>
              <span className={p.sub}>Your guide to Edura</span>
            </div>
            <button
              type="button"
              className={p.close}
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" size={18} />
            </button>
          </header>
          <div className={p.log} aria-live="polite">
            {msgs.map((m) =>
              m.from === 'me' ? (
                <div key={m.id} className={p.me}>
                  <span className={p.label}>You</span>
                  <p dir="auto">{m.text}</p>
                </div>
              ) : m.from === 'error' ? (
                <div key={m.id} className={p.error} role="alert">
                  <span className={p.label}>Not done</span>
                  <p>{m.text}</p>
                </div>
              ) : (
                <div
                  key={m.id}
                  className={p.reply}
                  dir={m.reply.lang === 'ur' ? 'rtl' : 'ltr'}
                  lang={m.reply.lang === 'ur' ? 'ur' : 'en'}
                >
                  <div className={m.reply.kind === 'denied' ? p.denied : p.block}>
                    <div className={p.labelRow}>
                      <span className={p.label}>Rahbar</span>
                      {!m.reply.card && (
                        <ReadAloud text={[m.reply.title, ...m.reply.lines].join('. ')} />
                      )}
                    </div>
                    <p>{m.reply.title}</p>
                    {m.reply.card && (
                      <ActionCard card={m.reply.card} busy={busy} onConfirm={confirm} />
                    )}
                    {m.reply.lines.length > 0 && (
                      <ul>
                        {m.reply.lines.map((l, j) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id
                          <li key={j}>{l}</li>
                        ))}
                      </ul>
                    )}
                    {m.reply.link && (
                      <Link
                        className="btn secondary"
                        href={m.reply.link.href}
                        onClick={() => setOpen(false)}
                      >
                        {m.reply.link.label}
                      </Link>
                    )}
                  </div>
                  {m.reply.suggestions && m.reply.suggestions.length > 0 && (
                    <div className={p.also}>
                      <span className={p.label}>You could also ask</span>
                      {m.reply.suggestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          className={p.chip}
                          onClick={() => void ask(q)}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ),
            )}
            {busy && (
              <div className={p.block} role="status" aria-label="Rahbar is thinking">
                <span className={p.label}>Rahbar</span>
                <span className={p.typing}>
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            )}
            <div ref={end} />
          </div>
          <form className={p.foot} onSubmit={submit}>
            <input
              ref={input}
              dir="auto"
              value={text}
              maxLength={500}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ask in English or Urdu…"
              aria-label="Your question"
            />
            <button type="submit" className="btn" disabled={busy || !text.trim()}>
              Ask
            </button>
          </form>
        </section>
      )}
      <button
        ref={fab}
        hidden={open}
        type="button"
        className={`${s.fab} ${pos && pos.r > window.innerWidth / 2 ? s.left : ''} no-print`}
        style={pos ? { right: pos.r, bottom: pos.b } : undefined}
        title="Drag to move"
        aria-label="Rahbar"
        aria-expanded={open}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            r: window.innerWidth - r.right,
            b: window.innerHeight - r.bottom,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 6) return; // a small wobble is still a click
          d.moved = true;
          setPos(onScreen({ r: d.r - dx, b: d.b - dy }));
        }}
        onPointerUp={() => {
          if (drag.current?.moved) {
            dragged.current = true;
            setPos((p) => {
              try {
                localStorage.setItem('rahbar-pos', JSON.stringify(p));
              } catch {}
              return p;
            });
          }
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClick={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          setOpen((o) => !o);
          setHello(false);
          setPoke((n) => n + 1);
        }}
      >
        <span className={`${s.hello} ${hello && !open ? s.show : ''}`} aria-hidden="true">
          Hi! Need help? Ask me.
        </span>
        <RahbarOwl mood={mood} size={68} poke={poke} />
      </button>
    </>
  );
}

const INPUT: Record<string, string> = {
  email: 'email',
  tel: 'tel',
  date: 'date',
  number: 'number',
  money: 'number',
};

/** Rahbar's proposed change: nothing happens until the person checks the values and confirms. */
/** Up to this many choices show as option buttons (a multiple-choice question); more stay a list. */
const BUTTONS = 6;
/** Lists longer than this get a search box. */
const SEARCH = 10;

/**
 * Rahbar's proposed change as one quiz card (owner 2026-12-15): everything still missing is asked
 * at once, short choices as option buttons, the rest as labelled boxes. Nothing happens until the
 * person presses Confirm.
 */
function ActionCard({
  card,
  busy,
  onConfirm,
}: {
  card: Card;
  busy: boolean;
  onConfirm: (card: Card, values: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(card.fields.map((f) => [f.key, f.value])),
  );
  const [find, setFind] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [state, setState] = useState<'open' | 'done' | 'cancelled'>('open');
  const uid = useId();
  const set = (k: string, v: string) => {
    setValues((x) => ({ ...x, [k]: v }));
    setMissing((m) => m.filter((x) => x !== k));
  };
  if (state !== 'open')
    return (
      <p className="muted">{state === 'done' ? 'Done.' : 'Cancelled. Nothing was changed.'}</p>
    );
  const blank = card.fields.filter((f) => f.required && !values[f.key]?.trim()).length;
  return (
    <form
      className={p.card}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const empty = card.fields.filter((f) => f.required && !values[f.key]?.trim());
        if (empty.length) {
          setMissing(empty.map((f) => f.key));
          return;
        }
        if (await onConfirm(card, values)) setState('done');
      }}
    >
      <p className={p.cardHint}>
        {blank
          ? `Fill in the ${blank === 1 ? 'blank' : `${blank} blanks`} marked *, check the rest, then press Confirm.`
          : 'Check the details, then press Confirm.'}
      </p>
      {card.fields.map((f) => {
        const id = `${uid}-${f.key}`;
        const bad = missing.includes(f.key);
        const title = (
          <span>
            {f.label}
            {f.required && ' *'}
          </span>
        );
        if (f.options && f.options.length <= BUTTONS)
          return (
            <fieldset key={f.key} className={`${p.choices} ${bad ? p.bad : ''}`}>
              <legend>{title}</legend>
              {f.options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={`${p.chip} ${p.choice}`}
                  aria-pressed={values[f.key] === o.value}
                  onClick={() =>
                    set(f.key, values[f.key] === o.value && !f.required ? '' : o.value)
                  }
                >
                  {o.label}
                </button>
              ))}
            </fieldset>
          );
        if (f.options) {
          const q = (find[f.key] ?? '').toLowerCase();
          const shown = f.options.filter(
            (o) => !q || o.value === values[f.key] || o.label.toLowerCase().includes(q),
          );
          return (
            <label key={f.key} htmlFor={id} className={bad ? p.bad : undefined}>
              {title}
              {f.options.length > SEARCH && (
                <input
                  type="search"
                  dir="auto"
                  placeholder="Search…"
                  aria-label={`Search ${f.label}`}
                  value={find[f.key] ?? ''}
                  onChange={(e) => setFind((x) => ({ ...x, [f.key]: e.target.value }))}
                />
              )}
              <select
                id={id}
                value={values[f.key] ?? ''}
                onChange={(e) => set(f.key, e.target.value)}
              >
                <option value="">{shown.length ? 'Choose…' : 'Nothing matches'}</option>
                {shown.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          );
        }
        return (
          <label key={f.key} htmlFor={id} className={bad ? p.bad : undefined}>
            {title}
            {f.type === 'textarea' ? (
              <textarea
                id={id}
                dir="auto"
                value={values[f.key] ?? ''}
                onChange={(e) => set(f.key, e.target.value)}
              />
            ) : (
              <input
                id={id}
                dir="auto"
                type={INPUT[f.type] ?? 'text'}
                step={f.type === 'money' ? '0.01' : undefined}
                value={values[f.key] ?? ''}
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}
          </label>
        );
      })}
      {missing.length > 0 && (
        <p className={p.badNote} role="alert">
          Still blank:{' '}
          {card.fields
            .filter((f) => missing.includes(f.key))
            .map((f) => f.label)
            .join(', ')}
          .
        </p>
      )}
      <div className={p.cardButtons}>
        <button type="submit" className="btn" disabled={busy}>
          Confirm
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={() => setState('cancelled')}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
