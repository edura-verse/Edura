'use client';

// Adapted from React Bits (reactbits.dev, MIT + Commons Clause): BlurText, CountUp,
// SpotlightCard and AnimatedContent, trimmed to what Edura needs and run on `motion`.
// Everything here stands still when the visitor asks for reduced motion.
import { animate, inView } from 'motion';
import { type CSSProperties, type ReactNode, useEffect } from 'react';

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

// Cards that get the spotlight (public site, app and portal).
const SPOT = '.door, .tile, .pillar, .feature-group, .guide-group, .plan-card, .stat, .step';
// Grids whose items rise in one after another; headings that fade up on their own.
const GROUPS =
  '.doors, .tiles, .pillars, .feature-groups, .guide-groups, .year-line, .how, .faq, .plan-cards, .stats, .steps-grid';
const ITEMS = `.section-head, :is(${GROUPS}) > *`;
// Numbers that count up (CountUp): dashboard stat values and anything marked `.count`.
const COUNTS = '.stat dd, .count';
const NUMBER = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/;

/** The page's top-level blocks: skips single wrappers like `.stack`, then splits grids. */
function blocksOf(nodes: HTMLElement[]): HTMLElement[] {
  let out = nodes;
  for (let depth = 0; depth < 3 && out.length === 1 && out[0].children.length > 1; depth++) {
    out = [...out[0].children] as HTMLElement[];
  }
  return out;
}

/** Elements to reveal inside `roots`: headings and grid items, plus any top-level block that
 * holds none of those (so nothing animates twice). */
function targetsIn(roots: HTMLElement[]): HTMLElement[] {
  const items = roots.flatMap((r) => [
    ...(r.matches(ITEMS) ? [r] : []),
    ...r.querySelectorAll<HTMLElement>(ITEMS),
  ]);
  const rest = blocksOf(roots).filter((b) => !b.matches(ITEMS) && !b.querySelector(ITEMS));
  return [...new Set([...items, ...rest])];
}

/** CountUp on a number that React owns: only its existing text node is changed, and the count
 * stops if React writes a new value meanwhile (auto-refreshing pages). */
function countUp(el: Element): (() => void) | undefined {
  const node = el.childNodes.length === 1 ? el.firstChild : null;
  const text = node?.nodeType === Node.TEXT_NODE ? (node.nodeValue ?? '').trim() : '';
  const m = NUMBER.exec(text);
  if (!node || !m) return;
  const [, pre, num, post] = m;
  const to = Number(num.replace(/,/g, ''));
  const decimals = num.split('.')[1]?.length ?? 0;
  const fmt = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: num.includes(','),
  });
  let last = node.nodeValue;
  const run = animate(0, to, {
    duration: 1.2,
    ease: EASE,
    onUpdate: (v) => {
      if (node.nodeValue !== last) return run.stop(); // React updated it; leave React's value
      last = `${pre}${fmt.format(v)}${post}`;
      node.nodeValue = last;
    },
    onComplete: () => {
      if (node.nodeValue === last) node.nodeValue = text;
    },
  });
  return () => run.stop();
}

/** Motion for every Edura screen, mounted once by each shell (public site, app, portal):
 * - SpotlightCard: a soft light follows the pointer across cards.
 * - AnimatedContent: headings, cards and page blocks fade up as they scroll in, and a new page's
 *   blocks rise in with a short stagger when you navigate (watched on <main>, so it also catches
 *   pages that stream in after the loading screen).
 * - CountUp: stat numbers count up the first time they are seen.
 * On first load only things below the fold are hidden, so nothing on screen blinks out. */
export function PageMotion() {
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
    const main = document.querySelector('main');

    if (main && !stillPlease()) {
      // Items revealed in the same frame share a stagger; the counter resets every frame.
      let batch = 0;
      const nextDelay = () => {
        if (batch === 0) requestAnimationFrame(() => (batch = 0));
        return Math.min(batch++, 8) * 0.05;
      };
      const reveal = (els: HTMLElement[]) => {
        for (const el of els) {
          el.style.opacity = '0';
          stops.push(
            inView(
              el,
              () => {
                // `translate`, not `y`: motion leaves `transform: none` behind, which would block
                // the stylesheet's hover lifts (transforms). The two properties stack.
                animate(
                  el,
                  { opacity: [0, 1], translate: ['0 18px', '0 0'] },
                  { duration: 0.45, ease: EASE, delay: nextDelay() },
                );
              },
              { margin: '0px 0px -40px 0px' },
            ),
          );
          // If we unmount before it scrolls in, show it rather than leave it invisible.
          stops.push(() => {
            if (el.style.opacity === '0') el.style.removeProperty('opacity');
          });
        }
      };
      const counts = (root: ParentNode) => {
        for (const el of root.querySelectorAll(COUNTS)) {
          stops.push(
            inView(el, () => {
              const stop = countUp(el);
              if (stop) stops.push(stop);
            }),
          );
        }
      };

      const below = (el: Element) => el.getBoundingClientRect().top > window.innerHeight;
      reveal(targetsIn([...main.children] as HTMLElement[]).filter(below));
      counts(main);

      // New page content (navigation, or a page replacing the loading screen).
      const watch = new MutationObserver((records) => {
        const added = records
          .flatMap((r) => [...r.addedNodes])
          .filter((n): n is HTMLElement => n instanceof HTMLElement);
        if (added.length === 0) return;
        reveal(targetsIn(added));
        for (const el of added) counts(el);
      });
      watch.observe(main, { childList: true });
      stops.push(() => watch.disconnect());
    }

    return () => {
      document.removeEventListener('pointermove', onMove);
      for (const stop of stops) stop();
    };
  }, []);
  return null;
}
