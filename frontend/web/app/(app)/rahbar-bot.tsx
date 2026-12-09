'use client';

import { useEffect, useId, useRef, useState } from 'react';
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

  // Gradient ids must be unique per robot (the button and the panel title both draw one).
  const id = useId().replace(/[^\w-]/g, '');
  const u = (n: string) => `url(#${n}${id})`;

  return (
    <svg
      ref={svg}
      className={`${s.bot} ${s[mood]} ${trick ? s[trick] : ''}`}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`shell${id}`} cx="35%" cy="28%" r="80%">
          <stop offset="0" stopColor="#fff" />
          <stop offset=".6" stopColor="#f1f6f3" />
          <stop offset="1" stopColor="#c4d4c9" />
        </radialGradient>
        <radialGradient id={`visor${id}`} cx="38%" cy="30%" r="85%">
          <stop offset="0" stopColor="#1d8450" />
          <stop offset=".55" stopColor="#0b5e34" />
          <stop offset="1" stopColor="#03301a" />
        </radialGradient>
        <linearGradient id={`green${id}`} x1="0" x2="1">
          <stop offset="0" stopColor="#3fae6c" />
          <stop offset="1" stopColor="#167a40" />
        </linearGradient>
        <linearGradient id={`cap${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1a7f4c" />
          <stop offset="1" stopColor="#0a4f2b" />
        </linearGradient>
        {/*
          Real lighting: each part's silhouette is blurred into a height map (rounded edges),
          a little noise is mixed in (surface texture), then lit by a soft key light from the
          top left with a specular highlight. Everything is in the robot's own units, so the
          light and texture move with it.
          ponytail: one filter per part repaints while the robot animates; fine at 40-80 px.
        */}
        <filter
          id={`clay${id}`}
          filterUnits="userSpaceOnUse"
          x="-10"
          y="-20"
          width="130"
          height="140"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceAlpha" stdDeviation="2.6" result="round" />
          <feTurbulence type="fractalNoise" baseFrequency="1.8" numOctaves="2" seed="7" />
          <feColorMatrix type="saturate" values="0" result="noise" />
          <feComposite in="round" in2="noise" operator="arithmetic" k2="1" k3=".03" result="bump" />
          <feDiffuseLighting in="bump" surfaceScale="5" diffuseConstant="1.18" result="diff">
            <feDistantLight azimuth="225" elevation="50" />
          </feDiffuseLighting>
          <feSpecularLighting
            in="bump"
            surfaceScale="5"
            specularConstant=".75"
            specularExponent="18"
            result="spec"
          >
            <feDistantLight azimuth="225" elevation="42" />
          </feSpecularLighting>
          <feBlend in="SourceGraphic" in2="diff" mode="multiply" result="lit" />
          <feComposite in="lit" in2="spec" operator="arithmetic" k2="1" k3=".55" />
          <feComposite in2="SourceAlpha" operator="in" />
        </filter>
        <filter id={`glow${id}`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <g key={poke} className={s.whole}>
        {/* body + book */}
        <path
          d="M22 101 C22 82 34 74 50 74 C66 74 78 82 78 101 Z"
          fill={u('shell')}
          filter={u('clay')}
        />
        <g transform="rotate(-8 36 89)">
          <rect x="26.5" y="80.5" width="20" height="23" rx="2.5" fill="#06341c" opacity=".5" />
          <g filter={u('clay')}>
            <rect x="26" y="78" width="20" height="23" rx="3" fill={u('green')} />
          </g>
          <path
            d="M31 88 q2.5-1.6 5 0 q2.5-1.6 5 0 v6.5 q-2.5-1.6-5 0 q-2.5-1.6-5 0z"
            fill="#fff"
          />
        </g>
        <circle cx="31" cy="100" r="4.8" fill={u('shell')} filter={u('clay')} />

        {/* waving arm + sparkles */}
        <g className={s.arm}>
          <g filter={u('clay')}>
            <path
              d="M71 86 Q85 82 87 67"
              fill="none"
              stroke="#e9f0ec"
              strokeWidth="6.5"
              strokeLinecap="round"
            />
            <circle cx="87.5" cy="64" r="5.8" fill={u('shell')} />
          </g>
        </g>
        <g className={s.spark} stroke="var(--rb-light)" strokeWidth="2.4" strokeLinecap="round">
          <path d="M90 53 l2-6" />
          <path d="M95 58 l5-3" />
          <path d="M84 52 l-1-5" />
        </g>

        {/* head */}
        <g className={s.head}>
          <g filter={u('clay')}>
            <rect x="16.5" y="45" width="10" height="18" rx="5" fill={u('green')} />
            <rect x="73.5" y="45" width="10" height="18" rx="5" fill={u('green')} />
          </g>
          <rect x="22" y="34" width="56" height="42" rx="20" fill={u('shell')} filter={u('clay')} />
          {/* visor sits inside the shell: dark rim, glass, reflection */}
          <rect x="28.2" y="40.2" width="43.6" height="29.6" rx="13.8" fill="#9fb3a6" />
          <rect x="29" y="41" width="42" height="28" rx="13" fill={u('visor')} filter={u('clay')} />
          <path d="M35 44.5 q8-3 18-1.2 q-9 .6-16 4.2z" fill="#fff" opacity=".35" />
          <g className={s.look} filter={u('glow')}>
            <g className={s.scan}>
              <g
                className={s.eyes}
                fill="none"
                stroke="#c9ffdd"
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
              stroke="#c9ffdd"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </g>
          {/* graduation cap: skull part, then a board with a visible edge */}
          <g filter={u('clay')}>
            <path d="M32 26 V34 Q50 41 68 34 V26 Z" fill={u('cap')} />
          </g>
          <polygon points="50,15.5 83,26 50,34.5 17,26" fill="#042d18" />
          <g filter={u('clay')}>
            <polygon points="50,13 83,23.5 50,32 17,23.5" fill={u('cap')} />
          </g>
          <circle cx="50" cy="22.5" r="2.2" fill="#4cbb78" />
          <g className={s.tassel}>
            <path d="M50 22.5 L22 25.5 L22 35" fill="none" stroke="#4cbb78" strokeWidth="1.6" />
            <path d="M20 35 h4 l1 6 h-6z" fill={u('green')} />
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
