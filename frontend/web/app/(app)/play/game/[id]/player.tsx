'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { play as sound } from '../../../../../lib/sounds';
import { Icon, Reward, Stars } from '../../../../icons';
import { StartButton } from '../../topic/[id]/start-button';

type Opt = { id: string; text: string };
export type RoundView = (
  | { type: 'choice'; prompt: string; display: string | null; options: Opt[] }
  | { type: 'truefalse'; statement: string }
  | { type: 'match'; left: Opt[]; right: Opt[] }
  | { type: 'memory'; cards: { id: string; text: string; pair: string }[] }
  | { type: 'sort'; baskets: Opt[]; things: Opt[] }
  | { type: 'order'; name: string; steps: Opt[] }
  | { type: 'word'; hint: string | null; tiles: string[]; say: string | null }
) & {
  answered: boolean;
  retry?: boolean;
  earned?: number;
  possible?: number;
  solution?: unknown;
  answer?: unknown;
};
interface GameSummary {
  score: number;
  total: number;
  percent: number;
  stars?: number;
  cleared?: boolean;
  next?: { levelId: string; title: string } | null;
  quizOpen?: boolean;
  passed?: boolean;
  weak?: { levelId: string; title: string }[];
  points?: number;
  review?: RoundView[];
}
export interface PlayView {
  id: string;
  game: string;
  topicId: string;
  levelId: string | null;
  completed: boolean;
  rounds: RoundView[];
  summary?: GameSummary;
}
interface Feedback {
  earned: number;
  possible: number;
  solution: unknown;
  answer: unknown;
  again?: boolean;
}

/** Reads text aloud with the browser's own voice (free and offline; no outside service). */
export function speak(text: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/_{2,}/g, ' blank '));
  if (/[؀-ۿ]/.test(text)) u.lang = 'ur-PK';
  window.speechSynthesis.speak(u);
}
export function Speak({ text }: { text: string }) {
  return (
    <button
      type="button"
      className="speak"
      aria-label={`Read aloud: ${text}`}
      onClick={() => speak(text)}
    >
      <Icon name="volume" />
    </button>
  );
}

const QUIZ = 'quiz_final';

/**
 * Plays one game (or the topic quiz) round by round. Each answer goes to the server, which marks
 * it; in a game the right answer is shown at once, in the quiz only at the end. A game round
 * answered wrong comes back at the end, so a game ends only when every round has been right.
 */
export function Player({ play }: { play: PlayView }) {
  const quiz = play.game === QUIZ;
  const [rounds, setRounds] = useState(play.rounds);
  const firstOpen = rounds.findIndex((r) => !r.answered);
  const [at, setAt] = useState(firstOpen < 0 ? rounds.length : firstOpen);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [summary, setSummary] = useState<GameSummary | null>(play.summary ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [score, setScore] = useState(() =>
    play.rounds.reduce((n, r) => n + (r.retry ? 0 : (r.earned ?? 0)), 0),
  );
  const [pendingSummary, setPendingSummary] = useState<GameSummary | null>(null);

  if (summary) return <Summary play={play} s={summary} />;
  const round = rounds[at];
  if (!round) return <p className="muted">Loading…</p>;

  async function submit(answer: unknown) {
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('POST', `/games/play/plays/${play.id}/answers`, {
      round: at,
      answer,
    });
    setBusy(false);
    if (!ok) return setErr(messageFor(data.code as string | undefined));
    const done = data.finished as GameSummary | undefined;
    if (done?.cleared || done?.passed) sound('achievement');
    if (quiz) {
      if (done) setSummary(done);
      else setAt(at + 1);
      return;
    }
    const more = data.more as RoundView | undefined;
    if (more) setRounds((rs) => [...rs, more]);
    const f = {
      earned: data.earned as number,
      possible: data.possible as number,
      solution: data.solution,
      answer,
      again: more !== undefined,
    };
    if (!done?.cleared) sound(f.earned === f.possible ? 'success' : 'error');
    if (!round?.retry) setScore((s) => s + f.earned);
    if (round?.type === 'memory' && done) return setSummary(done);
    setFeedback(f);
    if (done) setPendingSummary(done);
  }
  function next() {
    setFeedback(null);
    if (pendingSummary) setSummary(pendingSummary);
    else setAt(at + 1);
  }

  return (
    <section className="card game" data-sounds="own">
      <div className="card-body stack">
        <div className="row game-progress">
          <span className="muted" role="status">
            {quiz ? 'Question' : 'Round'} {at + 1} of {rounds.length}
          </span>
          {!quiz && (
            <span className="level-title" role="img" aria-label={`${score} points`}>
              <Reward size={18} /> {score}
            </span>
          )}
        </div>
        {round.retry && !feedback && (
          <p className="status big" role="status">
            Let’s try this one again.
          </p>
        )}
        <RoundBody key={at} round={round} feedback={feedback} busy={busy} onAnswer={submit} />
        {feedback && (
          <div className="stack-sm">
            <p
              role="status"
              className={
                feedback.earned === feedback.possible ? 'status ok big' : 'status warn big'
              }
            >
              {feedback.earned === feedback.possible
                ? 'Well done'
                : `${
                    feedback.earned > 0
                      ? `${feedback.earned} of ${feedback.possible} right. The right answers are shown.`
                      : 'Not this time. The right answer is shown.'
                  }${feedback.again ? ' It will come back so you can try again.' : ''}`}
            </p>
            <button type="button" className="btn" onClick={next}>
              {pendingSummary ? 'See my score' : 'Next'}
            </button>
          </div>
        )}
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </section>
  );
}
function RoundBody({
  round,
  feedback,
  busy,
  onAnswer,
}: {
  round: RoundView;
  feedback: Feedback | null;
  busy: boolean;
  onAnswer: (a: unknown) => void;
}) {
  const locked = busy || feedback !== null;
  switch (round.type) {
    case 'choice':
      return <Choice r={round} feedback={feedback} locked={locked} onAnswer={onAnswer} />;
    case 'truefalse':
      return (
        <Choice
          r={{
            prompt: round.statement,
            display: null,
            options: [
              { id: 'true', text: 'True' },
              { id: 'false', text: 'False' },
            ],
          }}
          feedback={
            feedback && {
              ...feedback,
              solution: String(feedback.solution),
              answer: String(feedback.answer),
            }
          }
          locked={locked}
          onAnswer={(a) => onAnswer(a === 'true')}
        />
      );
    case 'match':
      return <Match r={round} feedback={feedback} locked={locked} onAnswer={onAnswer} />;
    case 'sort':
      return <Sort r={round} feedback={feedback} locked={locked} onAnswer={onAnswer} />;
    case 'order':
      return <Order r={round} feedback={feedback} locked={locked} onAnswer={onAnswer} />;
    case 'word':
      return <Word r={round} feedback={feedback} locked={locked} onAnswer={onAnswer} />;
    case 'memory':
      return <Memory r={round} locked={locked} onAnswer={onAnswer} />;
  }
}

type Props<T> = {
  r: T;
  feedback: Feedback | null;
  locked: boolean;
  onAnswer: (a: unknown) => void;
};

function Choice({
  r,
  feedback,
  locked,
  onAnswer,
}: Props<{ prompt: string; display: string | null; options: Opt[] }>) {
  return (
    <div className="stack">
      <p className="literacy-prompt">
        {r.prompt} <Speak text={`${r.prompt} ${r.display ?? ''}`} />
      </p>
      {r.display && <p className="game-sentence">{r.display}</p>}
      <div className="literacy-options">
        {r.options.map((o) => {
          const right = feedback && o.id === feedback.solution;
          const chosenWrong = feedback && o.id === feedback.answer && !right;
          return (
            <button
              key={o.id}
              type="button"
              className={`literacy-option${right ? ' right' : ''}${chosenWrong ? ' wrong' : ''}`}
              disabled={locked}
              onClick={() => onAnswer(o.id)}
            >
              {o.text}
            </button>
          );
        })}
      </div>
      <div className="row">
        {r.options.map((o) => (
          <Speak key={o.id} text={o.text} />
        ))}
      </div>
    </div>
  );
}

/** Tap a word, then tap its partner. Tapping a placed word again takes it back. */
function Match({ r, feedback, locked, onAnswer }: Props<{ left: Opt[]; right: Opt[] }>) {
  const [picked, setPicked] = useState<string | null>(null);
  const [pairs, setPairs] = useState<Record<string, string>>({});
  const solution = (feedback?.solution ?? {}) as Record<string, string>;
  const used = new Set(Object.values(pairs));
  const label = (id: string) => r.right.find((x) => x.id === id)?.text ?? '';
  return (
    <div className="stack">
      <p className="literacy-prompt">
        Match each one with its partner. <Speak text="Match each one with its partner." />
      </p>
      <div className="match-board">
        <ul className="plain-list stack-sm">
          {r.left.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                className={`tile${picked === l.id ? ' chosen' : ''}${feedback ? (pairs[l.id] === solution[l.id] ? ' right' : ' wrong') : ''}`}
                disabled={locked}
                onClick={() => {
                  if (pairs[l.id]) {
                    const { [l.id]: _, ...rest } = pairs;
                    setPairs(rest);
                  }
                  setPicked(l.id);
                  speak(l.text);
                }}
              >
                {l.text}
                {pairs[l.id] && (
                  <span className="tile-partner"> → {label(pairs[l.id] as string)}</span>
                )}
                {feedback && pairs[l.id] !== solution[l.id] && (
                  <span className="tile-partner"> (right: {label(solution[l.id] as string)})</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <ul className="plain-list stack-sm">
          {r.right.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                className={`tile${used.has(x.id) ? ' used' : ''}`}
                disabled={locked || picked === null || used.has(x.id)}
                onClick={() => {
                  if (!picked) return;
                  setPairs({ ...pairs, [picked]: x.id });
                  setPicked(null);
                  speak(x.text);
                }}
              >
                {x.text}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {!feedback && (
        <button
          type="button"
          className="btn"
          disabled={locked || Object.keys(pairs).length < r.left.length}
          onClick={() => onAnswer(pairs)}
        >
          Check
        </button>
      )}
    </div>
  );
}

/** Tap a thing, then tap its basket. */
function Sort({ r, feedback, locked, onAnswer }: Props<{ baskets: Opt[]; things: Opt[] }>) {
  const [picked, setPicked] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Record<string, string>>({});
  const solution = (feedback?.solution ?? {}) as Record<string, string>;
  const loose = r.things.filter((t) => !placed[t.id]);
  return (
    <div className="stack">
      <p className="literacy-prompt">
        Put each one in the right basket. <Speak text="Put each one in the right basket." />
      </p>
      {loose.length > 0 && (
        <div className="row wrap">
          {loose.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tile${picked === t.id ? ' chosen' : ''}`}
              disabled={locked}
              onClick={() => {
                setPicked(t.id);
                speak(t.text);
              }}
            >
              {t.text}
            </button>
          ))}
        </div>
      )}
      <div className="baskets">
        {r.baskets.map((b) => (
          <div key={b.id} className="basket">
            <button
              type="button"
              className="basket-name"
              disabled={locked || picked === null}
              onClick={() => {
                if (!picked) return;
                setPlaced({ ...placed, [picked]: b.id });
                setPicked(null);
              }}
            >
              {b.text}
            </button>
            <ul className="plain-list row wrap">
              {r.things
                .filter((t) => placed[t.id] === b.id)
                .map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      className={`tile small${feedback ? (solution[t.id] === b.id ? ' right' : ' wrong') : ''}`}
                      disabled={locked}
                      onClick={() => {
                        const { [t.id]: _, ...rest } = placed;
                        setPlaced(rest);
                      }}
                    >
                      {t.text}
                      {feedback && solution[t.id] !== b.id && (
                        <span className="tile-partner">
                          {' '}
                          → {r.baskets.find((x) => x.id === solution[t.id])?.text}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      {!feedback && (
        <button
          type="button"
          className="btn"
          disabled={locked || loose.length > 0}
          onClick={() => onAnswer(placed)}
        >
          Check
        </button>
      )}
    </div>
  );
}

/** Tap the steps in the order they happen. */
function Order({ r, feedback, locked, onAnswer }: Props<{ name: string; steps: Opt[] }>) {
  const [chosen, setChosen] = useState<string[]>([]);
  const solution = (feedback?.solution ?? []) as string[];
  const text = (id: string) => r.steps.find((s) => s.id === id)?.text ?? '';
  return (
    <div className="stack">
      <p className="literacy-prompt">
        {r.name}: tap the steps in the right order.{' '}
        <Speak text={`${r.name}. Tap the steps in the right order.`} />
      </p>
      <div className="row wrap">
        {r.steps
          .filter((s) => !chosen.includes(s.id))
          .map((s) => (
            <button
              key={s.id}
              type="button"
              className="tile"
              disabled={locked}
              onClick={() => {
                setChosen([...chosen, s.id]);
                speak(s.text);
              }}
            >
              {s.text}
            </button>
          ))}
      </div>
      <ol className="order-list">
        {chosen.map((id, i) => (
          <li key={id} className={feedback ? (solution[i] === id ? 'right' : 'wrong') : ''}>
            {text(id)}
            {feedback && solution[i] !== id && (
              <span className="tile-partner"> (right: {text(solution[i] as string)})</span>
            )}
          </li>
        ))}
      </ol>
      {!feedback && (
        <div className="row">
          <button
            type="button"
            className="btn secondary"
            disabled={locked || !chosen.length}
            onClick={() => setChosen(chosen.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn"
            disabled={locked || chosen.length < r.steps.length}
            onClick={() => onAnswer(chosen)}
          >
            Check
          </button>
        </div>
      )}
    </div>
  );
}

/** Tap the letters to build the word. */
function Word({
  r,
  feedback,
  locked,
  onAnswer,
}: Props<{ hint: string | null; tiles: string[]; say: string | null }>) {
  const [used, setUsed] = useState<number[]>([]);
  const built = used.map((i) => r.tiles[i]).join('');
  useEffect(() => {
    if (r.say) speak(r.say);
  }, [r.say]);
  return (
    <div className="stack">
      <p className="literacy-prompt">
        {r.hint ? `Build the word: ${r.hint}` : 'Listen, then build the word.'}{' '}
        <Speak text={r.say ?? `Build the word: ${r.hint}`} />
      </p>
      <p className="word-built" aria-live="polite">
        {built || '…'}
      </p>
      {feedback && feedback.earned === 0 && (
        <p className="muted">The word is: {String(feedback.solution)}</p>
      )}
      <div className="row wrap">
        {r.tiles.map((t, i) => (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: letters repeat; their place is their identity
            key={i}
            type="button"
            className="tile letter"
            disabled={locked || used.includes(i)}
            onClick={() => setUsed([...used, i])}
          >
            {t}
          </button>
        ))}
      </div>
      {!feedback && (
        <div className="row">
          <button
            type="button"
            className="btn secondary"
            disabled={locked || !used.length}
            onClick={() => setUsed(used.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn"
            disabled={locked || used.length < r.tiles.length}
            onClick={() => onAnswer(built)}
          >
            Check
          </button>
        </div>
      )}
    </div>
  );
}

/** Flip two cards; a pair stays face up. Every flip is sent at the end and checked on the server. */
function Memory({
  r,
  locked,
  onAnswer,
}: {
  r: { cards: { id: string; text: string; pair: string }[] };
  locked: boolean;
  onAnswer: (a: unknown) => void;
}) {
  const [open, setOpen] = useState<string[]>([]);
  const [found, setFound] = useState<string[]>([]);
  const attempts = useRef<[string, string][]>([]);
  const pairOf = (id: string) => r.cards.find((c) => c.id === id)?.pair;
  function flip(id: string) {
    if (locked || open.length === 2 || open.includes(id) || found.includes(id)) return;
    const card = r.cards.find((c) => c.id === id);
    if (card) speak(card.text);
    const now = [...open, id];
    setOpen(now);
    if (now.length < 2) return;
    const [a, b] = now as [string, string];
    attempts.current.push([a, b]);
    if (pairOf(a) === pairOf(b)) {
      const all = [...found, a, b];
      setFound(all);
      setOpen([]);
      if (all.length === r.cards.length) onAnswer(attempts.current);
    } else setTimeout(() => setOpen([]), 1000);
  }
  return (
    <div className="stack">
      <p className="literacy-prompt">
        Find the pairs <Speak text="Find the pairs" />
      </p>
      <div className="memory-grid">
        {r.cards.map((c) => {
          const up = open.includes(c.id) || found.includes(c.id);
          return (
            <button
              key={c.id}
              type="button"
              className={`memory-card${up ? ' up' : ''}${found.includes(c.id) ? ' found' : ''}`}
              aria-label={up ? c.text : 'Hidden card'}
              onClick={() => flip(c.id)}
            >
              {up ? c.text : '?'}
            </button>
          );
        })}
      </div>
      <p className="muted">Tries: {attempts.current.length}</p>
    </div>
  );
}

function Summary({ play, s }: { play: PlayView; s: GameSummary }) {
  const back = `/play/topic/${play.topicId}`;
  const keepGoing = (
    <StartButton
      path={`/games/play/topics/${play.topicId}/next`}
      label="Keep going"
      doneHref={back}
    />
  );
  if (play.game !== QUIZ)
    return (
      <section className="card game">
        <div className="card-body stack literacy-score">
          <h2>
            <Stars n={s.stars ?? 0} /> {s.percent}%
          </h2>
          <p>
            {s.cleared
              ? s.next
                ? `Level cleared. “${s.next.title}” is open now.`
                : s.quizOpen
                  ? 'Level cleared. The quiz is open now.'
                  : 'Level cleared'
              : 'You need 75% right on the first try to clear the level. Keep going to practise it again.'}
          </p>
          <div className="row">
            {keepGoing}
            <Link className="btn secondary" href={back}>
              Back to levels
            </Link>
          </div>
        </div>
      </section>
    );
  return (
    <section className="card game">
      <div className="card-body stack literacy-score">
        <h2>
          {s.passed && <Reward size={24} />} {s.percent}%
        </h2>
        {s.passed ? (
          <p>You have mastered this topic.{s.points ? ` +${s.points} points.` : ''}</p>
        ) : (
          <p>
            Let’s practise{' '}
            {(s.weak ?? []).map((w) => `“${w.title}”`).join(' and ') || 'a little more'} again, then
            try the quiz once more. Keep going takes you there.
          </p>
        )}
        {s.review && (
          <details>
            <summary>See my answers</summary>
            <ol className="stack-sm">
              {s.review.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rounds have no id; their order is fixed
                <li key={i} className={r.earned === r.possible ? 'right' : 'wrong'}>
                  {r.type === 'choice'
                    ? `${r.prompt}${r.display ? ` ${r.display}` : ''} → ${r.options.find((o) => o.id === r.solution)?.text ?? ''}`
                    : r.type === 'truefalse'
                      ? `${r.statement} → ${r.solution ? 'True' : 'False'}`
                      : ''}{' '}
                  <span className={r.earned === r.possible ? 'mark-ok' : 'mark-bad'}>
                    <Icon name={r.earned === r.possible ? 'check' : 'close'} size={16} />
                  </span>
                </li>
              ))}
            </ol>
          </details>
        )}
        <div className="row">
          {!s.passed && keepGoing}
          <Link className={s.passed ? 'btn' : 'btn secondary'} href={back}>
            Back to levels
          </Link>
        </div>
      </div>
    </section>
  );
}
