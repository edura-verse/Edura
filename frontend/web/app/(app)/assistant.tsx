'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { messageFor, send } from '../../lib/client';
import { Icon } from '../icons';

interface Reply {
  kind: 'answer' | 'guide' | 'denied' | 'unsure';
  lang: 'en' | 'ru' | 'ur';
  title: string;
  lines: string[];
  link?: { href: string; label: string };
  suggestions?: string[];
}
type Msg = { id: number } & (
  | { from: 'me'; text: string }
  | { from: 'bot'; reply: Reply }
  | { from: 'error'; text: string }
);

const START: Reply = {
  kind: 'unsure',
  lang: 'en',
  title: 'Hi! I am Rahbar. Ask me how to do something in Edura, or about your data.',
  lines: ['English, Roman Urdu and اردو all work.'],
  suggestions: ['What can you do?', 'How do I change my password?'],
};

/** Rahbar ("guide"): the in-app assistant, named by the owner 2026-11-25. Everything it shows is decided by the backend for this session. */
export function Assistant() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([{ id: 0, from: 'bot', reply: START }]);
  const seq = useRef(1);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when messages change
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect may only return a cleanup.
    end.current?.scrollIntoView({ block: 'end' });
  }, [msgs]);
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
    setMsgs((m) => [...m, { id: mine, from: 'me', text: question }]);
    setText('');
    setBusy(true);
    const res = await send('POST', '/assistant/ask', { text: question });
    setBusy(false);
    const id = seq.current++;
    setMsgs((m) => [
      ...m,
      res.ok
        ? { id, from: 'bot', reply: res.data as unknown as Reply }
        : { id, from: 'error', text: messageFor(res.data.code) },
    ]);
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(text);
  };

  return (
    <>
      {open && (
        <section className="assistant" role="dialog" aria-label="Rahbar">
          <header>
            <strong>Rahbar</strong>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" size={18} />
            </button>
          </header>
          <div className="assistant-log" aria-live="polite">
            {msgs.map((m) =>
              m.from === 'me' ? (
                <p key={m.id} className="msg me" dir="auto">
                  {m.text}
                </p>
              ) : m.from === 'error' ? (
                <p key={m.id} className="msg error" role="alert">
                  {m.text}
                </p>
              ) : (
                <div
                  key={m.id}
                  className={`msg bot ${m.reply.kind}`}
                  dir={m.reply.lang === 'ur' ? 'rtl' : 'ltr'}
                  lang={m.reply.lang === 'ur' ? 'ur' : 'en'}
                >
                  <strong>{m.reply.title}</strong>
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
                      className="btn small"
                      href={m.reply.link.href}
                      onClick={() => setOpen(false)}
                    >
                      {m.reply.link.label}
                    </Link>
                  )}
                  {m.reply.suggestions && m.reply.suggestions.length > 0 && (
                    <div className="chips">
                      {m.reply.suggestions.map((s) => (
                        <button key={s} type="button" className="chip" onClick={() => void ask(s)}>
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ),
            )}
            {busy && <p className="msg bot muted">…</p>}
            <div ref={end} />
          </div>
          <form onSubmit={submit}>
            <input
              ref={input}
              dir="auto"
              value={text}
              maxLength={500}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ask a question…"
              aria-label="Your question"
            />
            <button type="submit" className="btn small" disabled={busy || !text.trim()}>
              Ask
            </button>
          </form>
        </section>
      )}
      <button
        type="button"
        className="assistant-fab"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={open ? 'close' : 'search'} size={18} />
        Ask Rahbar
      </button>
    </>
  );
}
