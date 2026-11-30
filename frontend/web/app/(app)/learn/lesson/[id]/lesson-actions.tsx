'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { Reward } from '../../../../icons';

/**
 * "I have finished this lesson", and a quiet heartbeat that adds reading time while the page is
 * open and visible. The server decides how much time really counts; this only reports it.
 */
export function LessonActions({
  lessonId,
  courseId,
  done,
}: {
  lessonId: string;
  courseId: string;
  done: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [won, setWon] = useState<{ points: number; badges: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible')
        void send('POST', `/content/mine/lessons/${lessonId}/ping`, { seconds: 30 });
    }, 30_000);
    return () => clearInterval(id);
  }, [lessonId]);

  async function finish() {
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('POST', `/content/mine/lessons/${lessonId}/complete`);
    setBusy(false);
    if (!ok) return setErr(messageFor(data.code as string | undefined));
    setWon({ points: Number(data.points ?? 0), badges: (data.badges as string[]) ?? [] });
    router.refresh();
  }

  return (
    <section className="card">
      <div className="card-body stack-sm">
        {done || won ? (
          <>
            <p role="status">
              <strong>Lesson finished.</strong>
              {won && won.points > 0 && ` You earned ${won.points} points.`}
              {won?.badges.map((b) => (
                <span key={b}>
                  {' '}
                  <Reward name="medal" size={16} /> New badge: {b}.
                </span>
              ))}
            </p>
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => router.push(`/learn/course/${courseId}`)}
              >
                Back to the course
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <button type="button" className="btn" onClick={finish} disabled={busy}>
              {busy ? 'Saving…' : 'I have finished this lesson'}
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
