import type { CSSProperties } from 'react';

// Line drawings on a 24x24 grid, same stroke style as icons.tsx.
const SHAPES = {
  cap: 'M22 10 12 5 2 10l10 5 10-5zM6 12v5c3 2 9 2 12 0v-5M22 10v5',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM9 7h7M9 11h5',
  pencil: 'M17 3l4 4L8 20H4v-4zM14 6l4 4',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  atom: 'M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0M12 3c4 0 4 18 0 18s-4-18 0-18M4.2 7.5c2-3.5 17.6 5.5 15.6 9s-17.6-5.5-15.6-9M4.2 16.5c-2-3.5 13.6-12.5 15.6-9s-13.6 12.5-15.6 9',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z',
  board: 'M3 4h18v12H3zM8 20l4-4 4 4M7 8h6M7 11h4',
  calc: 'M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01',
  star: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z',
} as const;

type Item = { x: number; y: number; s: number; d: number; t: number } & (
  | { shape: keyof typeof SHAPES }
  | { glyph: string }
);

// Hand-placed so nothing sits behind the hero heading on a wide screen; x/y in %, s = size px,
// d = delay s, t = duration s. Few on purpose: decoration, not a screensaver.
const ITEMS: Item[] = [
  { shape: 'cap', x: 6, y: 12, s: 42, d: 0, t: 22 },
  { shape: 'book', x: 88, y: 9, s: 38, d: -6, t: 26 },
  { glyph: 'A', x: 16, y: 38, s: 34, d: -3, t: 20 },
  { shape: 'pencil', x: 93, y: 34, s: 34, d: -11, t: 24 },
  { shape: 'atom', x: 4, y: 62, s: 44, d: -8, t: 30 },
  { glyph: 'π', x: 82, y: 58, s: 36, d: -2, t: 21 },
  { shape: 'globe', x: 22, y: 84, s: 40, d: -14, t: 28 },
  { shape: 'ruler', x: 70, y: 86, s: 36, d: -5, t: 25 },
  { shape: 'bulb', x: 48, y: 94, s: 32, d: -9, t: 23 },
  { glyph: 'x²', x: 95, y: 76, s: 30, d: -12, t: 27 },
  { shape: 'board', x: 34, y: 6, s: 34, d: -16, t: 29 },
  { glyph: 'ABC', x: 63, y: 4, s: 22, d: -7, t: 24 },
  { shape: 'calc', x: 11, y: 92, s: 32, d: -4, t: 26 },
  { shape: 'star', x: 76, y: 24, s: 22, d: -10, t: 19 },
  { glyph: '√', x: 2, y: 36, s: 30, d: -13, t: 22 },
  { glyph: '÷', x: 56, y: 70, s: 26, d: -1, t: 20 },
];

/** Slow floating school symbols behind the page. Decorative only: hidden from screen readers,
 * never catches clicks, and stands still when the visitor asks for reduced motion. */
export function EduBackdrop({ quiet = false }: { quiet?: boolean }) {
  return (
    <div className={quiet ? 'edu-backdrop quiet' : 'edu-backdrop'} aria-hidden="true">
      {ITEMS.map((it) => {
        const key = `${it.x}-${it.y}`;
        const style = {
          left: `${it.x}%`,
          top: `${it.y}%`,
          '--s': `${it.s}px`,
          animationDelay: `${it.d}s`,
          animationDuration: `${it.t}s`,
        } as CSSProperties;
        return 'glyph' in it ? (
          <span key={key} className="edu-float glyph" style={style}>
            {it.glyph}
          </span>
        ) : (
          <svg
            key={key}
            className="edu-float"
            aria-hidden="true"
            style={style}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={SHAPES[it.shape]} />
          </svg>
        );
      })}
    </div>
  );
}
