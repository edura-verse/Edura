'use client';

import { useEffect, useRef, useState } from 'react';
import s from './rahbar.module.css';

export type Mood = 'idle' | 'thinking' | 'happy' | 'oops';
const POKES = ['spin', 'hop', 'giggle'] as const;

/**
 * Rahbar the robot (owner's design, 2026-12-02), drawn in SVG so each part can move:
 * floats, blinks, waves, eyes follow the pointer, reacts to the chat mood and to clicks.
 */
export function RahbarBot({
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
      const k = Math.min(d / 200, 1) * 2.5;
      el.style.setProperty('--lx', `${((dx / d) * k).toFixed(2)}px`);
      el.style.setProperty('--ly', `${((dy / d) * k).toFixed(2)}px`);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);

  return (
    <svg
      ref={svg}
      className={`${s.bot} ${s[mood]} ${trick ? s[trick] : ''}`}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <g key={poke} className={s.whole}>
        {/* body + book */}
        <path className={s.line} d="M22 101 C22 82 34 74 50 74 C66 74 78 82 78 101 Z" fill="#fff" />
        <g transform="rotate(-8 36 89)">
          <rect
            className={s.line}
            x="26"
            y="78"
            width="20"
            height="23"
            rx="2.5"
            fill="var(--rb-mid)"
          />
          <path
            d="M31 88 q2.5-1.6 5 0 q2.5-1.6 5 0 v6.5 q-2.5-1.6-5 0 q-2.5-1.6-5 0z"
            fill="#fff"
          />
        </g>
        <circle className={s.line} cx="31" cy="100" r="4.5" fill="#fff" />

        {/* waving arm + sparkles */}
        <g className={s.arm}>
          <path
            d="M71 86 Q85 82 87 67"
            fill="none"
            stroke="var(--rb-dark)"
            strokeWidth="8"
            strokeLinecap="round"
          />
          <path
            d="M71 86 Q85 82 87 67"
            fill="none"
            stroke="#fff"
            strokeWidth="3.8"
            strokeLinecap="round"
          />
          <circle className={s.line} cx="87.5" cy="64" r="5" fill="#fff" />
        </g>
        <g className={s.spark} stroke="var(--rb-light)" strokeWidth="2.4" strokeLinecap="round">
          <path d="M90 53 l2-6" />
          <path d="M95 58 l5-3" />
          <path d="M84 52 l-1-5" />
        </g>

        {/* head */}
        <g className={s.head}>
          <rect
            className={s.line}
            x="16.5"
            y="45"
            width="10"
            height="18"
            rx="5"
            fill="var(--rb-mid)"
          />
          <rect
            className={s.line}
            x="73.5"
            y="45"
            width="10"
            height="18"
            rx="5"
            fill="var(--rb-mid)"
          />
          <rect className={s.line} x="22" y="34" width="56" height="42" rx="20" fill="#fff" />
          <rect x="29" y="41" width="42" height="28" rx="13" fill="var(--rb-dark)" />
          <g className={s.look}>
            <g className={s.scan}>
              <g
                className={s.eyes}
                fill="none"
                stroke="#fff"
                strokeWidth="2.8"
                strokeLinecap="round"
              >
                <path d="M36 55 q4-5 8 0" />
                <path d="M56 55 q4-5 8 0" />
              </g>
            </g>
            <path
              className={s.mouth}
              d="M45 61 q5 4 10 0"
              fill="none"
              stroke="#fff"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </g>
          {/* graduation cap */}
          <path d="M32 26 V34 Q50 41 68 34 V26 Z" fill="var(--rb-dark)" />
          <polygon points="50,13 83,23.5 50,32 17,23.5" fill="var(--rb-dark)" />
          <circle cx="50" cy="22.5" r="2" fill="var(--rb-mid)" />
          <g className={s.tassel}>
            <path
              d="M50 22.5 L22 25.5 L22 35"
              fill="none"
              stroke="var(--rb-mid)"
              strokeWidth="1.6"
            />
            <path d="M20 35 h4 l1 6 h-6z" fill="var(--rb-mid)" />
          </g>
        </g>

        {/* thinking dots */}
        <g className={s.dots} fill="var(--rb-mid)">
          <circle cx="84" cy="9" r="2.6" />
          <circle cx="91" cy="9" r="2.6" />
          <circle cx="98" cy="9" r="2.6" />
        </g>
      </g>
    </svg>
  );
}
