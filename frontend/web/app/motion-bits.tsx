'use client';

// Adapted from React Bits (reactbits.dev, MIT + Commons Clause): CountUp and AnimatedContent,
// trimmed to what Edura needs and run on `motion`.
// Everything here stands still when the visitor asks for reduced motion.
import { animate, inView } from 'motion';
import { useEffect, useRef } from 'react';

const EASE = [0.22, 1, 0.36, 1] as const;
const EASE_CSS = `cubic-bezier(${EASE.join(', ')})`;
const stillPlease = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Grids whose items rise in one after another; headings that fade up on their own.
const GROUPS =
  '.doors, .tiles, .pillars, .feature-groups, .guide-groups, .year-line, .how, .faq, .plan-cards, .stats, .steps-grid';
const ITEMS = `.section-head, :is(${GROUPS}) > *`;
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

/** Charts and meters draw themselves in the first time they are seen: the attendance line traces
 * left to right and its dots pop in, fee bars grow from the baseline, split bars and progress bars
 * fill from the left. Only element.animate(), so React's attributes are never touched. */
type Part = { el: Element; from: Keyframe; to: Keyframe; delay: number; ms: number };
const SHOWN: Keyframe = { opacity: 1, transform: 'none' };

function partsOf(box: Element): Part[] {
  const all = (sel: string) => [...box.querySelectorAll(sel)];
  if (box.matches('.donut')) {
    return all('.donut-part').map((el) => ({
      el,
      from: { strokeDasharray: '0 1' },
      to: { strokeDasharray: el.getAttribute('stroke-dasharray') ?? '0 1' },
      delay: 100,
      ms: 1200,
    }));
  }
  if (!box.matches('.chart')) {
    return [...box.children].map((el, i) => ({
      el,
      from: { transform: 'scaleX(0)' },
      to: { transform: 'scaleX(1)' },
      delay: i * 90,
      ms: 900,
    }));
  }
  return [
    ...all('.line').map((el) => ({
      el,
      from: { strokeDashoffset: 1 },
      to: { strokeDashoffset: 0 },
      delay: 0,
      ms: 1400,
    })),
    ...all('.bar').map((el, i) => ({
      el,
      from: { transform: 'scaleY(0)' },
      to: { transform: 'scaleY(1)' },
      delay: i * 80,
      ms: 900,
    })),
    ...all('.dot, .end').map((el, i) => ({
      el,
      from: { opacity: 0, transform: 'scale(0.4)' },
      to: SHOWN,
      delay: 250 + i * 60,
      ms: 450,
    })),
  ];
}

function drawIn(boxes: Element[]): (() => void)[] {
  return boxes.map((box) => {
    const parts = partsOf(box);
    const holds = parts.map((p) => p.el.animate([p.from], { fill: 'forwards' }));
    const stop = inView(
      box,
      () => {
        for (const [i, p] of parts.entries()) {
          p.el.animate([p.from, p.to], {
            duration: p.ms,
            delay: p.delay,
            easing: EASE_CSS,
            fill: 'backwards',
          });
          holds[i].cancel();
        }
      },
      { margin: '0px 0px -40px 0px' },
    );
    return () => {
      stop();
      for (const h of holds) h.cancel();
    };
  });
}

const DRAWN = '.chart, .donut, .progress';
const drawnIn = (roots: HTMLElement[]) =>
  roots.flatMap((r) => [...(r.matches(DRAWN) ? [r] : []), ...r.querySelectorAll(DRAWN)]);

/** Motion for every Edura screen, mounted once by each shell (public site, app, portal):
 * - AnimatedContent: headings, cards and page blocks fade up as they scroll in, and a new page's
 *   blocks rise in with a short stagger when you navigate (watched on <main>, so it also catches
 *   pages that stream in after the loading screen).
 * On first load only things below the fold are hidden, so nothing on screen blinks out. */
export function PageMotion() {
  useEffect(() => {
    const stops: (() => void)[] = [];
    const main = document.querySelector('main');

    if (main && !stillPlease()) {
      // Items revealed in the same frame share a stagger; the counter resets every frame.
      let batch = 0;
      const nextDelay = () => {
        if (batch === 0) requestAnimationFrame(() => (batch = 0));
        return Math.min(batch++, 6) * 0.05;
      };
      // Hidden and faded in with element.animate() only: it never writes the `style` attribute,
      // which React owns. Streamed HTML can arrive here before React hydrates it, and an inline
      // style would then not match what React rendered.
      const reveal = (els: HTMLElement[]) => {
        for (const el of els) {
          const hold = el.animate({ opacity: 0 }, { fill: 'forwards' });
          stops.push(
            inView(
              el,
              () => {
                // `translate`, not `transform`, so transforms set in the stylesheet still apply.
                el.animate(
                  { opacity: [0, 1], translate: ['0 8px', '0 0'] },
                  { duration: 400, easing: EASE_CSS, delay: nextDelay() * 1000, fill: 'backwards' },
                );
                hold.cancel();
              },
              { margin: '0px 0px -40px 0px' },
            ),
          );
          // If we unmount before it scrolls in, show it rather than leave it invisible.
          stops.push(() => hold.cancel());
        }
      };
      const below = (el: Element) => el.getBoundingClientRect().top > window.innerHeight;
      reveal(targetsIn([...main.children] as HTMLElement[]).filter(below));
      stops.push(...drawIn(drawnIn([main]).filter(below)));

      // New page content (navigation, or a page replacing the loading screen).
      const watch = new MutationObserver((records) => {
        const added = records
          .flatMap((r) => [...r.addedNodes])
          .filter((n): n is HTMLElement => n instanceof HTMLElement);
        if (added.length === 0) return;
        reveal(targetsIn(added));
        stops.push(...drawIn(drawnIn(added)));
      });
      watch.observe(main, { childList: true });
      stops.push(() => watch.disconnect());
    }

    return () => {
      for (const stop of stops) stop();
    };
  }, []);
  return null;
}

/** A figure that counts up the first time it is seen, e.g. <CountUp>{'PKR 51,184'}</CountUp>.
 * It starts from this component's own effect, so React has already hydrated the text it changes
 * (a page-wide scan could reach streamed HTML before hydration and cause a mismatch). */
export function CountUp({ children }: { children: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || stillPlease()) return;
    let stop: (() => void) | undefined;
    const cancel = inView(el, () => {
      stop = countUp(el);
    });
    return () => {
      cancel();
      stop?.();
    };
  }, []);
  return <span ref={ref}>{children}</span>;
}
