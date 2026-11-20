'use client';

import { useState } from 'react';

/** An unbiased random number below `n` from the browser's secure generator (no modulo bias). */
function below(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a);
  while ((a[0] as number) >= limit);
  return (a[0] as number) % n;
}
const shuffle = <T,>(xs: T[]): T[] => {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = below(i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
};

/** Classroom helpers: pick students at random, or split the class into groups. Nothing is saved. */
export function RosterTools({ students }: { students: { userId: string; name: string }[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  // Kept as typed, and limited only when used, so clearing the box and typing a new number works.
  const [count, setCount] = useState('1');
  const [groups, setGroups] = useState<string[][]>([]);
  const [size, setSize] = useState('3');
  if (students.length < 2) return null;
  const names = students.map((s) => s.name);
  const within = (text: string, lo: number) =>
    Math.max(lo, Math.min(names.length, Number.parseInt(text, 10) || lo));
  return (
    <section className="card">
      <header className="card-head">
        <h2>Classroom tools</h2>
      </header>
      <div className="card-body stack">
        <div className="stack-sm">
          <div className="row">
            <label className="inline">
              Pick
              <input
                type="number"
                min={1}
                max={names.length}
                value={count}
                onChange={(e) => setCount(e.target.value)}
                style={{ width: 80 }}
              />
            </label>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setPicked(shuffle(names).slice(0, within(count, 1)))}
            >
              Pick at random
            </button>
          </div>
          {picked.length > 0 && (
            <p role="status" className="roster-picked">
              🎲 {picked.join(', ')}
            </p>
          )}
        </div>
        <div className="stack-sm">
          <div className="row">
            <label className="inline">
              Groups of
              <input
                type="number"
                min={2}
                max={names.length}
                value={size}
                onChange={(e) => setSize(e.target.value)}
                style={{ width: 80 }}
              />
            </label>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                const shuffled = shuffle(names);
                const n = Math.max(1, Math.round(names.length / within(size, 2)));
                setGroups(
                  Array.from({ length: n }, (_, g) => shuffled.filter((_x, i) => i % n === g)),
                );
              }}
            >
              Make groups
            </button>
          </div>
          {groups.length > 0 && (
            <ol className="roster-groups">
              {groups.map((g) => (
                <li key={g.join('|')}>
                  <strong>Group:</strong> {g.join(', ')}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}
