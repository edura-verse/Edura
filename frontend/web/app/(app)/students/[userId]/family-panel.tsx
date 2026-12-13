'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';

export interface Family {
  guardians: { id: string; name: string; email: string | null; relationship: string }[];
  siblings: { id: string; name: string }[];
}

/** Each guardian's relationship to this student (father, mother, uncle…), and the siblings who share a guardian. */
export function FamilyPanel({
  studentId,
  family,
  canManage,
}: {
  studentId: string;
  family: Family;
  canManage: boolean;
}) {
  const router = useRouter();
  const [labels, setLabels] = useState<Record<string, string>>(
    Object.fromEntries(family.guardians.map((g) => [g.id, g.relationship])),
  );
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="stack-sm quiz-form">
      <ul className="plain-list stack-sm">
        {family.guardians.map((g) => (
          <li key={g.id} className="row quiz-meter">
            <strong>{g.name}</strong>
            {canManage ? (
              <>
                <input
                  type="text"
                  aria-label={`Relationship of ${g.name}`}
                  maxLength={40}
                  value={labels[g.id] ?? ''}
                  onChange={(e) => setLabels({ ...labels, [g.id]: e.target.value })}
                  style={{ maxWidth: 180 }}
                />
                <button
                  type="button"
                  className="btn small secondary"
                  {...hintProps('students.family.save')}
                  onClick={async () => {
                    setMsg(null);
                    const { ok, data } = await send('PATCH', '/student-tools/guardian-links', {
                      guardianUserId: g.id,
                      studentUserId: studentId,
                      relationship: labels[g.id],
                    });
                    setMsg(
                      ok
                        ? { ok: true, text: 'Saved.' }
                        : { ok: false, text: messageFor(data.code as string | undefined) },
                    );
                    if (ok) router.refresh();
                  }}
                >
                  Save
                </button>
              </>
            ) : (
              <span className="muted">{g.relationship}</span>
            )}
          </li>
        ))}
      </ul>
      <p>
        <strong>Siblings:</strong>{' '}
        {family.siblings.length === 0 ? (
          <span className="muted">none linked</span>
        ) : (
          family.siblings.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ', '}
              <a href={`/students/${s.id}`}>{s.name}</a>
            </span>
          ))
        )}
      </p>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'status ok' : 'alert'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
