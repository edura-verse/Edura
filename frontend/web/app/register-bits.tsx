import type { CSSProperties, ReactNode } from 'react';

// Small pieces of the "Register" look (register.css), one per Figma component.

/** The arrow inside buttons and links (Figma Button › Arrow). */
export function Arrow() {
  return (
    <svg className="rg-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 8h11M9 4l4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="square"
      />
    </svg>
  );
}

/** "§ 02 —— WHO IT IS FOR" above a section's heading. */
export function SectionLabel({ n, children }: { n: string; children: ReactNode }) {
  return (
    <p className="rg-section-label">
      <b>{n}</b>
      <i aria-hidden="true" />
      {children}
    </p>
  );
}

/** An office rubber stamp in violet ink, tilted. */
export function Stamp({
  children,
  tilt,
  onBoard = false,
  className = '',
  vars,
}: {
  children: ReactNode;
  tilt?: number;
  onBoard?: boolean;
  className?: string;
  /** CSS custom properties for placement, e.g. { '--col': 1 }. */
  vars?: Record<`--${string}`, string | number>;
}) {
  const style = {
    ...(tilt === undefined ? {} : { '--tilt': `${tilt}deg` }),
    ...vars,
  } as CSSProperties;
  return (
    <span className={`rg-stamp${onBoard ? ' on-board' : ''} ${className}`.trim()} style={style}>
      {children}
    </span>
  );
}

/** A red-pen aside with a curly arrow pointing back at what it explains. */
export function MarginNote({ children }: { children: ReactNode }) {
  return (
    <span className="rg-note">
      <svg viewBox="0 0 28 18" fill="none" aria-hidden="true">
        <path
          d="M26 3C18 1 8 3 4 13M4 13l-2-6M4 13l6-3"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {children}
    </span>
  );
}

/** The red-pen tick that overflows a checkbox. */
export function RedTick() {
  return (
    <svg viewBox="0 0 34 30" fill="none" aria-hidden="true">
      <path
        d="M3 16c4 3 7 7 9 11C16 16 23 7 32 2"
        stroke="var(--margin-red)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A red-pen line through a phrase (how-it-works: what Edura replaces). */
export function Strike() {
  return (
    <svg viewBox="0 0 100 14" preserveAspectRatio="none" fill="none" aria-hidden="true">
      <path
        d="M2 9C30 4 60 11 98 5"
        stroke="var(--margin-red)"
        strokeWidth="2.2"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
