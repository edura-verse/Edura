/**
 * Privacy for AI prompts. A prompt carries curriculum inputs only; whatever a teacher types as free
 * text first passes through `scrub`, which removes personal details, and `redactNames`, which removes
 * the name of anybody in the institute (students, guardians, staff). The provider never sees either.
 *
 * ponytail: names are matched as whole full names (two words or more) against the institute's own
 * people; a lone first name typed on its own cannot be told from an ordinary word and is not removed.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/** Pakistani CNIC: 5-7-1 digits, with or without dashes or spaces. */
const CNIC = /\b\d{5}[\s-]?\d{7}[\s-]?\d\b/g;
/** Any other run of nine or more digits, however it is spaced (+92 300 1234567, 042-35761234, ...). */
const PHONE = /(?<![\w])\+?\(?\d[\d\s().-]{7,}\d(?![\w])/g;

export interface Scrubbed {
  text: string;
  /** How many personal details were taken out. */
  removed: number;
}

/** Removes emails, CNICs and phone numbers. */
export function scrub(input: string): Scrubbed {
  let removed = 0;
  const swap = (re: RegExp, to: string) => (t: string) =>
    t.replace(re, (m) => {
      // A date or a plain number is not a phone: needs nine or more digits in all.
      if (to === '[phone]' && m.replace(/\D/g, '').length < 9) return m;
      removed++;
      return to;
    });
  const text = [swap(EMAIL, '[email]'), swap(CNIC, '[id number]'), swap(PHONE, '[phone]')].reduce(
    (t, f) => f(t),
    input,
  );
  return { text, removed };
}

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Replaces any full name from `names` found in `text` with "[name]". Names of one word are ignored
 * (see the note at the top). Matching is by whole words, ignoring case and punctuation.
 */
export function redactNames(text: string, names: Iterable<string>): Scrubbed {
  // first word -> the full names (as word lists) that start with it, longest first
  const byFirst = new Map<string, string[][]>();
  for (const n of names) {
    const w = words(n);
    if (w.length < 2) continue;
    const list = byFirst.get(w[0] as string) ?? [];
    list.push(w);
    byFirst.set(w[0] as string, list);
  }
  for (const l of byFirst.values()) l.sort((a, b) => b.length - a.length);
  if (!byFirst.size) return { text, removed: 0 };

  const tokens = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({
    w: m[0].toLowerCase(),
    from: m.index as number,
    to: (m.index as number) + m[0].length,
  }));
  let out = '';
  let at = 0;
  let removed = 0;
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i] as (typeof tokens)[number];
    const hit = byFirst.get(t.w)?.find((n) => n.every((x, k) => tokens[i + k]?.w === x));
    if (!hit) {
      i++;
      continue;
    }
    const last = tokens[i + hit.length - 1] as (typeof tokens)[number];
    out += `${text.slice(at, t.from)}[name]`;
    at = last.to;
    removed++;
    i += hit.length;
  }
  return { text: out + text.slice(at), removed };
}

/** Both steps, in the order a prompt needs them. */
export function clean(input: string, names: Iterable<string>): Scrubbed {
  const a = scrub(input);
  const b = redactNames(a.text, names);
  return { text: b.text, removed: a.removed + b.removed };
}
