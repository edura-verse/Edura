'use client';

import { useEffect, useRef, useState } from 'react';

/** Hover this long before a hint shows, so moving the pointer across a toolbar does not flash them. */
const HOVER_DELAY_MS = 400;
/** Press and hold this long on a touch screen to see a button's hint instead of pressing it. */
const LONG_PRESS_MS = 500;
/** Room the bubble needs above a button; with less it goes below. */
const ROOM_ABOVE_PX = 72;
const HALF_WIDTH_PX = 140; // half the bubble's max width (globals.css .hint-bubble)

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface TipPlace {
  x: number;
  y: number;
  below: boolean;
}

/** Centred over the button, kept on screen sideways, and below it when there is no room above. */
export function placeTip(r: Box, viewportWidth: number): TipPlace {
  const below = r.top < ROOM_ABOVE_PX;
  const half = Math.min(HALF_WIDTH_PX, viewportWidth / 2 - 8);
  const x = Math.min(Math.max((r.left + r.right) / 2, half + 8), viewportWidth - half - 8);
  return { x, y: below ? r.bottom + 8 : r.top - 8, below };
}

/**
 * The one hint bubble for the whole app. Any element with `data-hint` (see lib/hints.ts) shows its
 * text on hover, on keyboard focus, or on a long press on a touch screen; an ⓘ (`data-hint-info`)
 * shows it on click. The bubble is a popover, so it sits above cards that clip their content and
 * above open dialogs. Screen readers get the same text from the button's aria-description.
 */
export function HintLayer() {
  const bubble = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<(TipPlace & { text: string }) | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown: HTMLElement | null = null;
    let pinned = false; // opened by ⓘ or a long press: stays until the next tap
    let swallowClick = false; // the click that ends a long press must not also press the button
    let lastPointer = 'mouse';

    const hintOf = (t: EventTarget | null) =>
      t instanceof Element ? t.closest<HTMLElement>('[data-hint]') : null;
    const show = (el: HTMLElement, pin = false) => {
      clearTimeout(timer);
      const text = el.dataset.hint;
      if (!text || !el.isConnected) return;
      shown = el;
      pinned = pin;
      setTip({ text, ...placeTip(el.getBoundingClientRect(), window.innerWidth) });
    };
    const hide = () => {
      clearTimeout(timer);
      shown = null;
      pinned = false;
      setTip(null);
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || pinned) return;
      const el = hintOf(e.target);
      if (el === shown) return;
      clearTimeout(timer);
      if (shown) hide();
      if (el) timer = setTimeout(() => show(el), HOVER_DELAY_MS);
    };
    const onOut = (e: PointerEvent) => {
      if (!e.relatedTarget && !pinned) hide(); // the pointer left the window
    };
    const onFocus = (e: FocusEvent) => {
      const el = hintOf(e.target);
      if (el?.matches(':focus-visible')) show(el); // keyboard focus only, not a mouse click
    };
    const onBlur = () => {
      if (!pinned) hide();
    };
    const onDown = (e: PointerEvent) => {
      lastPointer = e.pointerType;
      swallowClick = false;
      clearTimeout(timer);
      if (e.pointerType !== 'touch') return;
      const el = hintOf(e.target);
      if (el)
        timer = setTimeout(() => {
          show(el, true);
          swallowClick = true;
        }, LONG_PRESS_MS);
    };
    const onUp = () => clearTimeout(timer); // released before the long press: an ordinary tap
    const onClick = (e: MouseEvent) => {
      if (swallowClick) {
        swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const info =
        e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hint-info]') : null;
      if (info) {
        e.preventDefault();
        if (shown === info && pinned) hide();
        else show(info, true);
        return;
      }
      hide(); // pressing a button (or anywhere) closes its hint
    };
    const onMenu = (e: Event) => {
      // A long press on a phone opens the browser's menu on links: the hint replaces it there.
      if (lastPointer === 'touch' && hintOf(e.target)) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && shown) hide();
    };

    const on = document.addEventListener.bind(document);
    const off = document.removeEventListener.bind(document);
    const listeners: [string, EventListener, AddEventListenerOptions?][] = [
      ['pointerover', onOver as EventListener],
      ['pointerout', onOut as EventListener],
      ['pointerdown', onDown as EventListener, { capture: true }],
      ['pointerup', onUp],
      ['pointercancel', onUp],
      ['click', onClick as EventListener, { capture: true }],
      ['contextmenu', onMenu],
      ['focusin', onFocus as EventListener],
      ['focusout', onBlur],
      ['keydown', onKey as EventListener],
      ['scroll', hide, { capture: true, passive: true }],
    ];
    for (const [type, fn, opts] of listeners) on(type, fn, opts);
    window.addEventListener('resize', hide);
    return () => {
      clearTimeout(timer);
      for (const [type, fn, opts] of listeners) off(type, fn, opts);
      window.removeEventListener('resize', hide);
    };
  }, []);

  // Re-show after every change so a newer dialog cannot cover the bubble (top layer is in order).
  useEffect(() => {
    const el = bubble.current;
    // Without popovers (older browsers) the bubble still shows; it just cannot rise above dialogs.
    if (!el || !tip || typeof el.showPopover !== 'function') return;
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={bubble}
      popover="manual"
      aria-hidden="true"
      className={tip.below ? 'hint-bubble below' : 'hint-bubble'}
      style={{ left: tip.x, top: tip.y }}
    >
      {tip.text}
    </div>
  );
}
