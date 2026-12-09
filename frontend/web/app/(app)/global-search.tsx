'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { type Key, phoneKeys, search } from '../../lib/search';
import { Icon } from '../icons';
import { myFeatures, reveal } from './feature-link';
import { NAV, visible } from './nav-config';

interface Hit {
  group: string;
  label: string;
  sub?: string;
  href: string;
  keys: Key[];
}

const join = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' · ');

// Each source is an existing list endpoint; the backend checks the permission again, the one here
// only skips requests that would be refused.
// `campus` names a record's campus ("All campuses" when shared), or null for one-campus viewers.
type CampusName = (id: string | null | undefined) => string | null;
const source = <T,>(perm: string, path: string, map: (r: T, campus: CampusName) => Hit) => ({
  perm,
  path,
  map: map as (r: unknown, campus: CampusName) => Hit,
});

type Guardian = { name: string; email: string | null; phone: string };
const SOURCES = [
  source<{
    userId: string;
    name: string;
    username: string | null;
    admissionNo: string | null;
    className: string | null;
    rollNo: string | null;
    phone: string | null;
    status: string;
    campusId: string;
    guardians: Guardian[];
  }>('people:read', '/people/students', (s, campus) => ({
    group: 'Students',
    label: s.name,
    sub: join(
      s.className && `${s.className}${s.rollNo ? `, roll ${s.rollNo}` : ''}`,
      s.admissionNo && `Adm. ${s.admissionNo}`,
      s.username && `@${s.username}`,
      campus(s.campusId),
    ),
    href: `/students/${s.userId}`,
    keys: [
      s.name,
      s.username,
      s.admissionNo,
      s.rollNo,
      s.className,
      s.status.replace('_', ' '),
      campus(s.campusId),
      ...phoneKeys(s.phone),
      ...s.guardians.flatMap((g) => [g.name, g.email, ...phoneKeys(g.phone)]),
    ],
  })),
  source<{
    userId: string;
    name: string;
    email: string | null;
    role: string;
    employeeId: string | null;
    designation: string | null;
    department: string | null;
    phone: string | null;
    specialization: string | null;
    subjects: { name: string }[];
  }>('people:read', '/people/staff', (s) => ({
    group: 'Staff',
    label: s.name,
    sub: join(
      s.designation ?? (s.role === 'owner' ? 'Administrator' : 'Teacher'),
      s.employeeId,
      s.email,
    ),
    href: `/staff/${s.userId}`,
    keys: [
      s.name,
      s.email,
      s.employeeId,
      s.designation,
      s.department,
      s.specialization,
      ...s.subjects.map((j) => j.name),
      s.role === 'owner' ? 'administrator' : s.role,
      ...phoneKeys(s.phone),
    ],
  })),
  source<{
    id: string;
    name: string;
    sectionName: string;
    classTeacherName: string | null;
    students: number;
    campusId: string;
  }>('academics:read', '/academics/classes', (c, campus) => ({
    group: 'Classes',
    label: `${c.name} · ${c.sectionName}`,
    sub: join(
      c.classTeacherName ?? 'No class teacher',
      `${c.students} students`,
      campus(c.campusId),
    ),
    href: `/academics/classes/${c.id}`,
    keys: [c.name, c.sectionName, c.classTeacherName, campus(c.campusId), 'class'],
  })),
  source<{
    id: string;
    name: string;
    code: string | null;
    category: string | null;
    campusId: string | null;
  }>('academics:manage', '/academics/subjects', (s, campus) => ({
    group: 'Subjects',
    label: s.name,
    sub: join(s.code, s.category, campus(s.campusId)),
    href: '/academics/subjects',
    keys: [s.name, s.code, s.category, campus(s.campusId), 'subject'],
  })),
  source<{
    id: string;
    name: string;
    code: string | null;
    teacherName: string | null;
    className: string | null;
    campusId: string;
  }>('courses:read', '/courses', (c, campus) => ({
    group: 'Courses',
    label: c.name,
    sub: join(c.code, c.className, c.teacherName, campus(c.campusId)),
    href: `/courses/${c.id}`,
    keys: [c.name, c.code, c.className, c.teacherName, campus(c.campusId), 'course'],
  })),
  source<{ id: string; title: string; studentName: string; status: string; dueOn: string }>(
    'fees:read',
    '/fees/vouchers',
    (v) => ({
      group: 'Fee vouchers',
      label: `${v.studentName}: ${v.title}`,
      sub: join(v.status, `due ${v.dueOn}`),
      href: `/fees/${v.id}`,
      keys: [v.studentName, v.title, v.status, v.dueOn, 'fee', 'voucher'],
    }),
  ),
  source<{
    id: string;
    title: string;
    author: string | null;
    isbn: string | null;
    category: string | null;
  }>('library:read', '/library/books', (b) => ({
    group: 'Library books',
    label: b.title,
    sub: join(b.author, b.isbn && `ISBN ${b.isbn}`),
    href: `/academics/library?q=${encodeURIComponent(b.title)}`,
    keys: [b.title, b.author, b.isbn, b.category, 'book'],
  })),
];

const PER_GROUP = 6;
// ponytail: loads each whole list once a minute and filters in the browser (contact fields are
// encrypted at rest, so the database cannot search them). Fine for a school's few thousand rows;
// move to a backend search endpoint if lists grow past that.
const FRESH_MS = 60_000;

export function GlobalSearch({
  permissions,
  roles,
  features,
  campusId,
  campuses,
}: {
  permissions: string[];
  roles: string[];
  features: string[];
  campusId: string | null;
  campuses: { id: string; name: string }[];
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef<{ at: number; campusId: string | null; hits: Hit[] } | null>(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);

  const pages: Hit[] = NAV.flatMap((g) =>
    (g.href
      ? [{ label: g.label, href: g.href }]
      : visible(g.items, permissions, roles, features)
    ).map((i) => ({
      group: 'Pages',
      label: i.label,
      sub: g.href ? undefined : g.label,
      href: i.href,
      keys: [i.label, g.label, 'page'],
    })),
  );

  // Things you can do, from the user guide: found by name or by what they do, shown with their path.
  const featureHits: Hit[] = myFeatures(permissions, roles, features).map((f) => ({
    group: 'Features',
    label: f.title,
    sub: f.path.replace(/ → /g, ' › '),
    href: f.href,
    keys: [f.title, f.path, f.about, 'feature'],
  }));

  const campus: CampusName = (id) =>
    campuses.length > 1
      ? id
        ? (campuses.find((c) => c.id === id)?.name ?? null)
        : 'All campuses'
      : null;

  async function load() {
    const c = cache.current;
    if (c && c.campusId === campusId && Date.now() - c.at < FRESH_MS) return setData(c.hits);
    setLoading(true);
    const lists = await Promise.all(
      SOURCES.filter((s) => permissions.includes(s.perm)).map(async (s) => {
        try {
          const res = await fetch(`/api${s.path}`, { credentials: 'same-origin' });
          return res.ok ? ((await res.json()) as unknown[]).map((r) => s.map(r, campus)) : [];
        } catch {
          return [];
        }
      }),
    );
    const hits = lists.flat();
    cache.current = { at: Date.now(), campusId, hits };
    setData(hits);
    setLoading(false);
  }

  function open() {
    if (dialog.current?.open) return;
    dialog.current?.showModal();
    input.current?.select();
    void load();
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select');
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
        e.preventDefault();
        open();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });

  const words = q.trim();
  // Group by kind, best groups first; a group appears only when something in it matches.
  const results: Hit[] = [];
  if (words) {
    const groups = new Map<string, Hit[]>();
    for (const h of search(words, [...featureHits, ...pages, ...data], (h) => h.keys)) {
      const g = groups.get(h.group) ?? [];
      if (g.length < PER_GROUP) g.push(h);
      groups.set(h.group, g);
    }
    for (const g of groups.values()) results.push(...g);
  }
  const cur = Math.min(active, Math.max(results.length - 1, 0));

  function go(h: Hit | undefined) {
    if (!h) return;
    dialog.current?.close();
    setQ('');
    router.push(h.href);
    // A feature inside a page: scroll to it and open it once the page is there.
    reveal(h.href.includes('#') ? h.href.slice(h.href.indexOf('#')) : '');
  }
  // Arriving from a feature link (or a shared one): same.
  useEffect(() => reveal(window.location.hash), []);

  return (
    <>
      <button
        type="button"
        className="search-trigger"
        onClick={open}
        aria-label="Search"
        aria-keyshortcuts="Control+K"
        title="Search (Ctrl+K)"
      >
        <Icon name="search" size={18} />
        <span>Search your workspace…</span>
        <kbd>Ctrl K</kbd>
      </button>
      <dialog
        ref={dialog}
        className="modal search-palette"
        aria-label="Search"
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = results.length;
            if (n) setActive((cur + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(results[cur]);
          }
        }}
      >
        <label className="search">
          <Icon name="search" size={18} />
          <input
            ref={input}
            type="search"
            placeholder="Search features, students, staff, classes, courses, fees, books…"
            aria-label="Search everything"
            aria-controls="search-results"
            aria-activedescendant={results.length ? `sr-${cur}` : undefined}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
          />
        </label>
        <p className="muted search-hint">
          Try a feature (“import students”, “fee vouchers”), a name, roll no., admission no.,
          username, phone, email, employee ID, class or code.
        </p>
        <ul id="search-results" className="search-results">
          {results.map((h, i) => (
            <li key={`${h.group}${h.href}${h.label}`}>
              {(i === 0 || results[i - 1]?.group !== h.group) && (
                <div className="search-group">{h.group}</div>
              )}
              <button
                type="button"
                id={`sr-${i}`}
                className={i === cur ? 'on' : undefined}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(h)}
              >
                <strong>{h.label}</strong>
                {h.sub && <small>{h.sub}</small>}
              </button>
            </li>
          ))}
        </ul>
        {words && !results.length && (
          <p className="empty-state">{loading ? 'Searching…' : `Nothing matches “${words}”.`}</p>
        )}
      </dialog>
    </>
  );
}
