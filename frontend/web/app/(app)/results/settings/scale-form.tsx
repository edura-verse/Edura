'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

/** One line per grade: "minimum percent, grade, remark". */
export function ScaleForm({
  initial,
}: {
  initial: { minPercent: number; grade: string; remark: string | null }[];
}) {
  const router = useRouter();
  const [text, setText] = useState(
    initial.map((b) => `${b.minPercent}, ${b.grade}${b.remark ? `, ${b.remark}` : ''}`).join('\n'),
  );
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  async function save() {
    const bands = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [p, g, ...r] = l.split(',').map((x) => x.trim());
        return {
          minPercent: Number(p),
          grade: g ?? '',
          ...(r.length ? { remark: r.join(', ') } : {}),
        };
      });
    const r = await send('PUT', '/results/grading-scale', { bands });
    if (r.ok) {
      setMsg({ ok: true, t: 'Grading scale saved.' });
      router.refresh();
    } else setMsg({ ok: false, t: messageFor(r.data.code) });
  }
  return (
    <div className="form card card-body">
      <label>
        Grading scale
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        <span className="hint">
          One grade per line: minimum percent, grade, remark. Must include a grade starting at 0.
        </span>
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.t}
        </p>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={save}>
          Save scale
        </button>
      </div>
    </div>
  );
}
