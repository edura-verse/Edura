/**
 * What a student file says about class, section and campus -> Edura's own class and campus
 * (spec 2026-12-15 §4.2). Rules first; what is left goes to the language model, which only names an
 * option by number (the Rahbar technique, assistant/router.ts): a few tokens per distinct value, and
 * it never sees a student's name.
 */
export interface Places {
  campuses: { id: string; name: string }[];
  /** Classes of the current year, with their section's name. */
  classes: { id: string; campusId: string; name: string; section: string }[];
}
export interface Wanted {
  className: string;
  section: string;
  campus: string;
}
export type How = 'exact' | 'letter' | 'ai' | 'none';
export interface PlaceMatch extends Wanted {
  key: string;
  campusId: string | null;
  classId: string | null;
  how: How;
}
/** Asks which numbered option `entry` means: 1-based, or null for none. */
export type Pick = (entry: string, options: string[]) => Promise<number | null>;

/** "CLASS-5  a" and "grade5 A" are both "grade 5 a". */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[-_.,/]+/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^class\b/, 'grade');
export const placeKey = (w: Wanted) => [w.className, w.section, w.campus].map(norm).join('|');

/** "A", "B", "2": a section named by a letter or number, not a wing like "Primary". */
const isLetter = (sec: string) => sec.length > 0 && sec.length <= 2;
const hasSection = (c: Places['classes'][number], sec: string) =>
  norm(c.section) === sec || norm(c.name).endsWith(` ${sec}`);

/**
 * Why a row that names a class has no Edura class, in words the person can act on. `w` is what the
 * file says for that row.
 */
export function whyNotPlaced(w: Wanted, places: Places): string {
  const [name, section, campus] = [w.className.trim(), w.section.trim(), w.campus.trim()];
  const at = campus ? places.campuses.find((c) => norm(c.name) === norm(campus)) : undefined;
  if (campus && !at) return `campus '${campus}' does not exist`;
  const here = places.classes.filter((c) => !at || c.campusId === at.id);
  const cls = norm(name);
  const sec = norm(section);
  const sameClass = here.filter((c) => norm(c.name) === cls || norm(c.name).startsWith(`${cls} `));
  const where = at && places.campuses.length > 1 ? ` in ${at.name}` : '';
  if (!sameClass.length)
    return `class '${name}'${section ? ` section '${section}'` : ''} does not exist${where}`;
  if (sec && !sameClass.some((c) => hasSection(c, sec)))
    return `section '${section}' does not exist for class '${name}'${where}`;
  return `no Edura class is chosen for '${[name, section].filter(Boolean).join(' ')}'${where}`;
}

/** Language-model calls in flight at once, and the most options one call lists. */
const AT_ONCE = 4;
const MAX_OPTIONS = 200;

/** One match per distinct value, in first-seen order. */
export async function matchPlaces(
  wanted: Wanted[],
  places: Places,
  defaultCampusId: string | null,
  pick: Pick | null,
): Promise<PlaceMatch[]> {
  const distinct = new Map<string, Wanted>();
  for (const w of wanted) if (!distinct.has(placeKey(w))) distinct.set(placeKey(w), w);
  const list = [...distinct];
  const out: PlaceMatch[] = new Array(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        const [key, w] = list[i] as [string, Wanted];
        out[i] = await matchOne(key, w, places, defaultCampusId, pick);
      }
    }),
  );
  return out;
}

async function matchOne(
  key: string,
  w: Wanted,
  places: Places,
  defaultCampusId: string | null,
  pick: Pick | null,
): Promise<PlaceMatch> {
  let how: How = 'exact';
  const none = { ...w, key, campusId: null, classId: null, how: 'none' as const };
  let campusId = w.campus.trim()
    ? (places.campuses.find((c) => norm(c.name) === norm(w.campus))?.id ?? null)
    : defaultCampusId;
  if (!campusId && w.campus.trim() && pick) {
    const n = await pick(
      w.campus.trim(),
      places.campuses.slice(0, MAX_OPTIONS).map((c) => c.name),
    );
    campusId = n ? (places.campuses[n - 1]?.id ?? null) : null;
    if (campusId) how = 'ai';
  }
  if (!campusId) return none;

  const here = places.classes.filter((c) => c.campusId === campusId);
  const cls = norm(w.className);
  const sec = norm(w.section);
  const only = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
  // 1. An Edura section of that name, and the class inside it.
  let found = sec
    ? only(here.filter((c) => norm(c.section) === sec && norm(c.name) === cls))
    : undefined;
  // 2. The section as a letter: "Grade 5" + "A" = "Grade 5 A".
  if (!found && sec) {
    found = only(here.filter((c) => norm(c.name) === `${cls} ${sec}`));
    if (found && how === 'exact') how = 'letter';
  }
  // 3. The class name alone, when the file names no section and only one class has that name.
  if (!found && !sec) found = only(here.filter((c) => norm(c.name) === cls));
  // 4. The language model picks by number.
  if (!found && pick && here.length) {
    const shown = here.slice(0, MAX_OPTIONS);
    const n = await pick(
      [w.className, w.section]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(' '),
      shown.map((c) => `${c.name} (${c.section})`),
    );
    found = n ? shown[n - 1] : undefined;
    // A section letter is never guessed: "Grade 1 B" must not land in "Grade 1 A".
    if (found && isLetter(sec) && !hasSection(found, sec)) found = undefined;
    if (found) how = 'ai';
  }
  return found ? { ...w, key, campusId, classId: found.id, how } : { ...none, campusId };
}
