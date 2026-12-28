'use client';

import { useEffect, useId, useRef, useState } from 'react';
import s from './rahbar.module.css';

export type Mood = 'idle' | 'thinking' | 'happy' | 'oops';
const POKES = ['spin', 'hop', 'giggle'] as const;

/** One eye: white, then the pupil with its two glints (the part that looks around). */
const EYES = [
  { cx: 36, dx: 1.2 },
  { cx: 64, dx: -1.2 },
];

/**
 * Rahbar the professor owl (Figma "Rahbar owl", page 09; picked 2026-12-25), in SVG so each part
 * can move: floats, blinks, waves, tips its cap, eyes follow the pointer, reacts to the chat mood
 * and to clicks.
 */
export function RahbarOwl({
  mood = 'idle',
  size = 64,
  poke = 0,
}: {
  mood?: Mood;
  size?: number;
  /** Bump this number to play the next click reaction. */
  poke?: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [trick, setTrick] = useState<string | null>(null);

  useEffect(() => {
    if (!poke) return;
    setTrick(POKES[(poke - 1) % POKES.length]);
    const t = setTimeout(() => setTrick(null), 900);
    return () => clearTimeout(t);
  }, [poke]);

  // Eyes follow the pointer. Written straight to CSS variables, no re-render.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const el = svg.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(d / 200, 1) * 2.8;
      el.style.setProperty('--lx', `${((dx / d) * k).toFixed(2)}px`);
      el.style.setProperty('--ly', `${((dy / d) * k).toFixed(2)}px`);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);

  // Gradient ids must be unique per owl (the button and the panel title both draw one).
  const id = useId().replace(/[^\w-]/g, '');
  const u = (n: string) => `url(#${n}${id})`;

  return (
    <svg
      ref={svg}
      className={`${s.bot} ${s[mood] ?? ''} ${trick ? s[trick] : ''}`}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        {[
          ['body', '#3f9a74', '#1d4a3a'],
          ['wing', '#2c6e53', '#143628'],
          ['beak', '#ffc54d', '#e8891c'],
        ].map(([name, top, bottom]) => (
          <linearGradient key={name} id={`${name}${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={top} />
            <stop offset="1" stopColor={bottom} />
          </linearGradient>
        ))}
      </defs>

      <g key={poke} className={s.whole}>
        <path d="M20 45L17 19L40 28Z" fill={u('body')} />
        <path d="M80 45L83 19L60 28Z" fill={u('body')} />
        <ellipse cx="40" cy="94.5" rx="6.5" ry="3.6" fill={u('beak')} />
        <ellipse cx="60" cy="94.5" rx="6.5" ry="3.6" fill={u('beak')} />
        <path
          d="M50 23C74 23 85 41 85 61C85 83 70 94 50 94C30 94 15 83 15 61C15 41 26 23 50 23Z"
          fill={u('body')}
        />
        <path
          d="M50 63C64 63 71 72 71 80C71 89 62 93 50 93C38 93 29 89 29 80C29 72 36 63 50 63Z"
          fill="#fbf4df"
        />
        <path
          d="M41 76Q44 80 47 76M53 76Q56 80 59 76M47 84Q50 88 53 84"
          stroke="#d9a441"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="35.5" cy="49" r="16.5" fill="#fbf4df" />
        <circle cx="64.5" cy="49" r="16.5" fill="#fbf4df" />

        <g className={s.eyes}>
          {EYES.map(({ cx, dx }) => (
            <g key={cx}>
              <ellipse cx={cx} cy="48.5" rx="11.5" ry="12" fill="#fff" />
              <g className={s.look}>
                <g className={s.scan}>
                  <circle cx={cx + dx} cy="49.3" r="7.4" fill="#1c2420" />
                  <circle cx={cx + dx + 2.8} cy="46.5" r="2.7" fill="#fff" />
                  <circle cx={cx + dx - 3} cy="52.4" r="1.2" fill="#fff" />
                </g>
              </g>
            </g>
          ))}
        </g>
        {/* happy: closed, smiling eyes */}
        <path
          className={s.smile}
          d="M27 51Q36 40 45 51M55 51Q64 40 73 51"
          stroke="#1c2420"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
        {/* oops: drooping lids */}
        <path
          className={s.lids}
          d="M23.5 50C23 41 29 35.5 36 35.5C43 35.5 48 38 48.5 43ZM76.5 50C77 41 71 35.5 64 35.5C57 35.5 52 38 51.5 43Z"
          fill="#2c6e53"
        />

        <path d="M44 58Q50 54.5 56 58Q54 66 50 68.5Q46 66 44 58Z" fill={u('beak')} />
        <ellipse cx="24" cy="62" rx="4.6" ry="2.8" fill="#f0857a" fillOpacity=".65" />
        <ellipse cx="76" cy="62" rx="4.6" ry="2.8" fill="#f0857a" fillOpacity=".65" />
        <path
          className={s.wingLeft}
          d="M18 56C7 63 8 79 20 85C26 77 26 65 18 56Z"
          fill={u('wing')}
        />
        <path
          className={s.wingRight}
          d="M81 62C94 59 99 46 95 36C91 40 90 39 87 43C85 44 80 51 81 62Z"
          fill={u('wing')}
        />

        <g className={s.cap}>
          <path d="M33 21V30Q50 37 67 30V21Z" fill="#232b27" />
          <path d="M50 4L85 17L50 29L15 17Z" fill="#1c2420" />
          <path d="M50 16L77 20" stroke="#f2d64b" strokeWidth="2" strokeLinecap="round" />
          <g className={s.tassel}>
            <path d="M77 20V31" stroke="#f2d64b" strokeWidth="2" strokeLinecap="round" />
            <path d="M74 30H80L82 40H72Z" fill="#f2d64b" />
          </g>
          <circle cx="50" cy="16" r="2.8" fill="#f2d64b" />
        </g>

        <path
          className={s.spark}
          d="M7 24L13 29M3 40L10 41M93 23L87 28"
          stroke="#e8a21c"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          className={s.drop}
          d="M12 28C15 33 17 36 17 38.5C17 41.5 14.8 43 12 43C9.2 43 7 41.5 7 38.5C7 36 9 33 12 28Z"
          fill="#7fb6e0"
        />
        <g className={s.dots} style={{ fill: 'var(--owl-dots, #1f4d3d)' }}>
          <circle cx="80" cy="5" r="2.6" />
          <circle cx="88" cy="5" r="2.6" />
          <circle cx="96" cy="5" r="2.6" />
        </g>
      </g>
    </svg>
  );
}
