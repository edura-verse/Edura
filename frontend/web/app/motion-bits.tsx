'use client';

// Adapted from React Bits (reactbits.dev, MIT + Commons Clause): BlurText, CountUp,
// SpotlightCard and AnimatedContent, trimmed to what the public site needs and run on `motion`.
// Everything here stands still when the visitor asks for reduced motion.
import { animate, inView, stagger } from 'motion';
import { animate as animateValue, useInView } from 'motion/react';
import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';

const EASE = [0.33, 1, 0.68, 1] as const;
const stillPlease = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** BlurText: each word arrives out of a soft blur. Pure CSS, so the headline paints before
 * any script loads. Screen readers get `label` as one plain sentence. */
export function BlurText({ words, label }: { words: ReactNode[]; label: string }) {
  return (
    <>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">
        {words.map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed list, position is the identity
          <span key={i}>
            <span className="blur-word" style={{ '--i': i } as CSSProperties}>
              {w}
            </span>{' '}
          </span>
        ))}
      </span>
    </>
  );
}

/** CountUp: counts from 0 to `to` the first time it scrolls into view. The server renders the
 * final number, so it is right without script too. */
export function CountUp({ to, suffix = '' }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  useEffect(() => {
    const el = ref.current;
    if (!seen || !el || stillPlease()) return;
    const run = animateValue(0, to, {
      duration: 1.4,
      ease: EASE,
      onUpdate: (v) => {
        el.textContent = `${Math.round(v)}${suffix}`;
      },
    });
    return () => run.stop();
  }, [seen, to, suffix]);
  return (
    <span ref={ref}>
      {to}
      {suffix}
    </span>
  );
}

// Cards that get the spotlight, and lists whose items rise in one after another.
const SPOT = '.door, .tile, .pillar, .feature-group, .guide-group, .plan-card';
const GROUPS =
  '.doors, .tiles, .pillars, .feature-groups, .guide-groups, .year-line, .how, .faq, .plan-cards';

/** Page-wide motion for the public site, mounted once by SiteShell: a soft spotlight that follows
 * the pointer over cards (SpotlightCard), and section headings and card lists that fade up as they
 * scroll in (AnimatedContent). Only things still below the fold are hidden first, so nothing on
 * screen blinks out at load. */
export function SiteMotion() {
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const card = (e.target as Element | null)?.closest?.<HTMLElement>(SPOT);
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    const stops: (() => void)[] = [];

    if (!stillPlease()) {
      const below = (el: Element) => el.getBoundingClientRect().top > window.innerHeight;
      const reveal = (trigger: Element, items: HTMLElement[]) => {
        for (const el of items) el.style.opacity = '0';
        // If we unmount before it scrolls in, show it rather than leave it invisible.
        stops.push(() => {
          for (const el of items) if (el.style.opacity === '0') el.style.removeProperty('opacity');
        });
        stops.push(
          inView(
            trigger,
            () => {
              // `translate`, not `y`: motion leaves `transform: none` behind, which would block
              // the stylesheet's hover lift (a transform). The two properties stack.
              animate(
                items,
                { opacity: [0, 1], translate: ['0 24px', '0 0'] },
                { duration: 0.55, ease: EASE, delay: stagger(0.07) },
              );
            },
            { amount: 0.15 },
          ),
        );
      };
      for (const head of document.querySelectorAll<HTMLElement>('.section-head')) {
        if (below(head)) reveal(head, [head]);
      }
      for (const list of document.querySelectorAll<HTMLElement>(GROUPS)) {
        if (below(list)) reveal(list, [...list.children] as HTMLElement[]);
      }
    }

    return () => {
      document.removeEventListener('pointermove', onMove);
      for (const stop of stops) stop();
    };
  }, []);
  return null;
}
