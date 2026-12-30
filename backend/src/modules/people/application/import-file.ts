import { strFromU8, unzipSync } from 'fflate';
import { AppError } from '../../../platform/errors/app-error.js';
import { openPdf, pageText } from '../../../platform/pdf/open.js';

/**
 * Reads a school's own list of students or staff (PDF, Excel or CSV) into the rows the import checks.
 * The file does not have to follow a template: the header row is found wherever it is, and each
 * column is recognised by what its name means ("Father Name", "Contact No", "E-mail ID").
 */
export type ImportKind = 'students' | 'staff' | 'books';

export interface ImportRead {
  rows: Record<string, unknown>[];
  /** How each column was understood, e.g. Guardian phone from "Contact No". */
  columns: { key: string; field: string; header: string }[];
  /** Required details that no column gives. */
  missing: string[];
  /** Columns that are not imported. */
  ignored: string[];
}

interface Field {
  key: string;
  label: string;
  required?: boolean;
  /** Tried in order over every field: [0] a name that can only mean this field, [1] a looser one. */
  match: RegExp[];
  clean?: (v: string) => unknown;
}

// ── What a value should look like ────────────────────────────────────────

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const two = (n: string | number) => String(n).padStart(2, '0');
/** 2021-03-12, 12/03/2021, 12-Mar-21: day first, as written in Pakistan. Anything else is left as it is. */
function isoDate(v: string): string {
  // Excel stores a date as days since 30 December 1899.
  if (/^[2-5]\d{4}(\.\d+)?$/.test(v))
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v);
  if (ymd) return `${ymd[1]}-${two(ymd[2] as string)}-${two(ymd[3] as string)}`;
  const dmy = /^(\d{1,2})[-/. ]+(\d{1,2}|[a-z]{3,9})[-/. ,]+(\d{4}|\d{2})$/i.exec(v);
  if (!dmy) return v;
  const [, d = '', m = '', y = ''] = dmy;
  const month = /^\d/.test(m) ? Number(m) : MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  if (month < 1 || month > 12) return v;
  const now = new Date().getFullYear() % 100;
  const year = y.length === 4 ? y : `${Number(y) > now ? 19 : 20}${y}`;
  return `${year}-${two(month)}-${two(d)}`;
}
/** The first number in the cell, with a dropped leading zero put back (a spreadsheet eats it). */
function phone(v: string): string {
  const d = (v.split(/[,;/|]/)[0] ?? '').replace(/[^\d+]/g, '');
  return /^3\d{9}$/.test(d) ? `0${d}` : d;
}
const email = (v: string) => v.replace(/\s+/g, '').toLowerCase();
const gender = (v: string) =>
  /^(m|male|boy)$/i.test(v) ? 'male' : /^(f|female|girl)$/i.test(v) ? 'female' : v.toLowerCase();
/** "Rs. 45,000/-" as paisa. */
function salary(v: string): unknown {
  const n = /\d[\d,]*(\.\d+)?/.exec(v)?.[0];
  return n ? Math.round(Number(n.replace(/,/g, '')) * 100) : v;
}

// ── What a column name means ─────────────────────────────────────────────

const PHONE = 'phone|mobile|cell|contact|whats ?app|\\btel\\b|\\bph\\b';
const MAIL = '\\b(e ?)?mail\\b';
const GUARDIAN = 'guardian|parent|father|mother|\\bs o\\b|\\bd o\\b';
// A "name" column that names something other than the person.
const NOT_THE_PERSON = `${GUARDIAN}|husband|school|class|section|user|bank|subject|campus|branch|institute|course|department`;
const re = (s: string) => new RegExp(s);

const FIELDS: Record<ImportKind, Field[]> = {
  // A library catalogue (read by library/application/book-file.ts). "On loan" is never "copies".
  books: [
    { key: 'isbn', label: 'ISBN', match: [/^isbn( ?1[03])?( no| number| code)?$/, /isbn/] },
    {
      key: 'copies',
      label: 'Copies',
      match: [
        /^(total |no of |number of )?(copies|copy|quantity|qty|stock)( held| owned| total)?$/,
        /^(?!.*(loan|available|issued|lent|damaged|lost)).*(cop(y|ies)|quantity|\bqty\b|stock)/,
      ],
    },
    {
      key: 'author',
      label: 'Author',
      match: [/^(authors?( name)?|writer|name of (the )?author)$/, /author|writer/],
    },
    {
      key: 'publisher',
      label: 'Publisher',
      match: [/^(publishers?( name)?|publication( house)?)$/, /publisher/],
    },
    {
      key: 'category',
      label: 'Category',
      match: [/^(book )?(category|genre|subject)$/, /categor|genre|subject/],
    },
    {
      key: 'title',
      label: 'Title',
      required: true,
      match: [
        /^((book )?(title|name)|title of (the )?book|name of (the )?book|books?)$/,
        /title|book name|name of .*book/,
      ],
    },
  ],
  // Narrow fields first: "Father Name" must be taken as the guardian before the student's name looks.
  students: [
    {
      key: 'guardian.email',
      label: 'Guardian email',
      match: [re(`(${GUARDIAN}).*${MAIL}`), re(MAIL)],
      clean: email,
    },
    {
      key: 'guardian.phone',
      label: 'Guardian phone',
      match: [re(`(${GUARDIAN}).*(${PHONE})`), re(PHONE)],
      clean: phone,
    },
    {
      key: 'guardian.name',
      label: 'Guardian name',
      match: [
        re(`^(?!.*(${PHONE}|mail|cnic|occupation|profession|income|address)).*(${GUARDIAN})`),
      ],
    },
    {
      key: 'username',
      label: 'Username',
      match: [/user ?name|login|user ?id/],
      clean: (v) => v.toLowerCase(),
    },
    {
      key: 'profile.admissionNo',
      label: 'Admission no',
      match: [/^(?!.*date).*(admission|\badm\b|\bgr\b|regist|\breg\b|enrol)/],
    },
    { key: 'profile.gender', label: 'Gender', match: [/gender|\bsex\b/], clean: gender },
    {
      key: 'profile.dateOfBirth',
      label: 'Date of birth',
      match: [/birth|\bd ?o ?b\b/],
      clean: isoDate,
    },
    { key: 'profile.address', label: 'Address', match: [/^(?!.*mail).*(address|residence)/] },
    // Where the student goes (spec 2026-12-15 §4.1): matched to Edura's own classes after reading.
    { key: 'place.campus', label: 'Campus', match: [/^(campus|branch)( name)?$/, /campus|branch/] },
    {
      key: 'place.section',
      label: 'Section',
      match: [/^(section|sec|wing)( name)?$/, /section|\bsec\b/],
    },
    {
      key: 'place.className',
      label: 'Class',
      match: [
        /^(class|grade|standard|std)( name)?$/,
        /^(?!.*(teacher|roll|section)).*\b(class|grade)\b/,
      ],
    },
    {
      key: 'name',
      label: 'Student name',
      required: true,
      match: [
        /^((student|pupil|candidate|child|full|complete)s? )?name( of .*)?$/,
        re(`^(?!.*(${NOT_THE_PERSON})).*name|^(student|pupil|candidate|child)s?$`),
      ],
    },
  ],
  staff: [
    { key: 'email', label: 'Email', required: true, match: [re(MAIL)], clean: email },
    { key: 'details.phone', label: 'Phone', match: [re(PHONE)], clean: phone },
    {
      key: 'details.employeeId',
      label: 'Employee ID',
      match: [
        /^(?!.*(date|name)).*(emp|staff|teacher|personnel).*\b(id|no|code|number)\b|^(id|code)( no)?$/,
      ],
    },
    {
      key: 'details.designation',
      label: 'Designation',
      match: [/designation|position|job title|^post$|^title$|\brank\b/],
    },
    { key: 'details.department', label: 'Department', match: [/department|\bdept\b/] },
    {
      key: 'details.qualifications',
      label: 'Qualifications',
      match: [/qualification|education|degree/],
    },
    {
      key: 'details.joinedOn',
      label: 'Joining date',
      match: [/join|appoint|hire|\bdoj\b|start date/],
      clean: isoDate,
    },
    {
      key: 'details.salaryMinor',
      label: 'Monthly salary',
      match: [/salary|\bpay\b|wage|remuneration/],
      clean: salary,
    },
    { key: 'details.specialization', label: 'Specialization', match: [/speciali[sz]|subject/] },
    { key: 'role', label: 'Role', match: [/\brole\b/] },
    {
      key: 'name',
      label: 'Name',
      required: true,
      match: [
        /^((staff|employee|teacher|member|full|complete)s? )?name( of .*)?$/,
        re(`^(?!.*(${NOT_THE_PERSON})).*name|^(employee|staff|member)s?$`),
      ],
    },
  ],
};

/** "Father's Name", "FATHER_NAME" and "father name:" are the same words. */
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A cell longer than this, or past this column, is not a column name; no pattern reads it. */
const MAX_NAME = 60;
const MAX_COLUMNS = 100;

/** Which column gives each field (by position). A column gives at most one field. */
export function matchColumns(headers: string[], kind: ImportKind): Map<string, number> {
  // A cell holding an email address, a long number or "Label: value" is not a column name.
  const names = headers.map((h, i) =>
    i >= MAX_COLUMNS || h.length > MAX_NAME || /@|\d{4}|:\s*\S/.test(h) ? '' : words(h),
  );
  const used = new Set<number>();
  const out = new Map<string, number>();
  for (const tier of [0, 1])
    for (const f of FIELDS[kind]) {
      const pattern = f.match[tier];
      if (!pattern || out.has(f.key)) continue;
      const at = names.findIndex((h, i) => h && !used.has(i) && pattern.test(h));
      if (at < 0) continue;
      used.add(at);
      out.set(f.key, at);
    }
  return out;
}

// ── CSV ──────────────────────────────────────────────────────────────────

/** Quoted fields, separators and line breaks inside quotes, doubled quotes; comma, semicolon or tab. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^﻿/, '');
  const first = input.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => first.split(c).length;
  const sep = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const end = () => {
    row.push(cell);
    cell = '';
    if (row.some((x) => x.trim())) rows.push(row);
    row = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i] as string;
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      end();
    } else cell += c;
  }
  end();
  return rows;
}

interface Table {
  headers: string[];
  rows: string[][];
}

/**
 * The header is the row that names the most fields (a title or a date line above it is skipped).
 * A student header must name the student: "Amna Khan, Grade 5, A, Main Campus" is a row, not one.
 */
export function tableFromGrid(grid: string[][], kind: ImportKind): Table | null {
  let at = -1;
  let best = 1;
  grid.slice(0, 50).forEach((r, i) => {
    const m = matchColumns(r, kind);
    const score = kind === 'students' && !m.has('name') ? 0 : m.size;
    if (score > best) [at, best] = [i, score];
  });
  const headers = grid[at];
  return headers ? { headers, rows: grid.slice(at + 1) } : null;
}

// ── Excel ────────────────────────────────────────────────────────────────

/** Unzipped size a workbook's parts may reach: far above 2,000 rows, far below a zip bomb. */
const XLSX_MAX = 30 * 1024 * 1024;
const unxml = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (all, e: string) => {
    if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e] ?? all;
    const n = e[1] === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
/** The text of every <t> in a fragment (a cell's text may be split into styled runs). */
const texts = (xml: string) =>
  unxml([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));
const column = (ref: string) =>
  [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** The first worksheet of an .xlsx workbook as rows of text. */
export function parseXlsx(bytes: Uint8Array): string[][] {
  let total = 0;
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(bytes, {
      filter: (f) => {
        if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(f.name)) return false;
        total += f.originalSize;
        if (total > XLSX_MAX) throw new AppError('PAYLOAD_TOO_LARGE');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  const first = Object.keys(parts)
    .filter((n) => n.startsWith('xl/worksheets/'))
    .sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]))[0];
  if (!first) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  const shared = parts['xl/sharedStrings.xml'];
  const strings = shared
    ? [...strFromU8(shared).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1] as string))
    : [];
  const rows: string[][] = [];
  for (const [, body = ''] of strFromU8(parts[first] as Uint8Array).matchAll(
    /<row\b[^>]*?>([\s\S]*?)<\/row>/g,
  )) {
    const row: string[] = [];
    for (const [, attrs = '', inner = ''] of body.matchAll(
      /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    )) {
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const value = /<v>([^<]*)<\/v>/.exec(inner)?.[1] ?? '';
      const at = column(/\br="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? '');
      if (at > 200) continue;
      row[at] =
        type === 's'
          ? (strings[Number(value)] ?? '')
          : type === 'inlineStr'
            ? texts(inner)
            : unxml(value);
    }
    const cells = Array.from(row, (v) => v ?? '');
    if (cells.some((v) => v.trim())) rows.push(cells);
  }
  return rows;
}

// ── PDF ──────────────────────────────────────────────────────────────────

interface Cell {
  text: string;
  x: number;
  right: number;
}
interface Line {
  page: number;
  y: number;
  size: number;
  cells: Cell[];
}
interface TextItem {
  str: string;
  transform: number[];
  width: number;
}

// pdf.js already joins words up to 0.6 em apart and splits wider gaps; this only re-joins pieces it
// split for another reason (a bold word inside a cell). Word spaces are about 0.3 em.
// ponytail: two columns printed closer than 0.6 em read as one cell; read drawn cell borders if it matters.
const CELL_GAP = 0.45;

/** Every line of text, top to bottom, split into cells by the gaps between its pieces. */
async function pdfLines(bytes: Uint8Array): Promise<Line[]> {
  const doc = await openPdf(bytes);
  try {
    const lines: Line[] = [];
    const read = { items: 0 };
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const view = page.getViewport({ scale: 1 }); // upright even when the page is stored rotated
      const items = ((await pageText(page, read)) as TextItem[])
        .filter((i) => 'str' in i && i.str.trim())
        .map((i) => {
          const [a = 0, b = 0, , , tx = 0, ty = 0] = i.transform;
          const [x = 0, y = 0] = view.convertToViewportPoint(tx, ty) as number[];
          return { text: i.str.trim(), x, right: x + i.width, y, size: Math.hypot(a, b) || 10 };
        })
        .sort((p, q) => p.y - q.y || p.x - q.x);
      let row: typeof items = [];
      const flush = () => {
        const y = row[0]?.y;
        if (y === undefined) return;
        const size = Math.max(...row.map((i) => i.size));
        const cells: Cell[] = [];
        for (const it of row.sort((p, q) => p.x - q.x)) {
          const last = cells.at(-1);
          const gap = last ? it.x - last.right : 0;
          if (last && gap <= size * CELL_GAP) {
            last.text += (gap > size * 0.15 ? ' ' : '') + it.text;
            last.right = Math.max(last.right, it.right);
          } else cells.push({ text: it.text, x: it.x, right: it.right });
        }
        lines.push({ page: n, y, size, cells });
        row = [];
      };
      for (const it of items) {
        const first = row[0];
        if (first && Math.abs(it.y - first.y) > Math.max(1.5, it.size * 0.3)) flush();
        row.push(it);
      }
      flush();
      page.cleanup();
    }
    return lines;
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** How far two cells overlap sideways; negative is the gap between them. */
const overlap = (a: Cell, b: Cell) => Math.min(a.right, b.right) - Math.max(a.x, b.x);

/** A header printed on two lines ("Father's" above "Name"): the lower words join the cell above. */
function stack(top: Cell[], under: Cell[]): Cell[] {
  const out = top.map((c) => ({ ...c }));
  for (const u of under) {
    const over = out.find((c) => overlap(c, u) > 0);
    if (!over) out.push({ ...u });
    else {
      over.text += ` ${u.text}`;
      over.x = Math.min(over.x, u.x);
      over.right = Math.max(over.right, u.right);
    }
  }
  return out.sort((p, q) => p.x - q.x);
}

/**
 * Puts a line's cells under the columns, left to right, where they overlap the most. A line with
 * an empty cell has fewer cells than columns, so position decides which column was left out.
 */
function place(line: Cell[], cols: Cell[]): string[] {
  const cells = line.map((c) => ({ ...c }));
  while (cells.length > cols.length && cells.length > 1) {
    // More pieces than columns: a cell was split by a wide space. Join the two closest.
    let at = 1;
    for (let i = 2; i < cells.length; i++)
      if (
        -overlap(cells[i - 1] as Cell, cells[i] as Cell) <
        -overlap(cells[at - 1] as Cell, cells[at] as Cell)
      )
        at = i;
    const [left, right] = [cells[at - 1] as Cell, cells[at] as Cell];
    cells.splice(at - 1, 2, { text: `${left.text} ${right.text}`, x: left.x, right: right.right });
  }
  const n = cells.length;
  const m = cols.length;
  // best[i][j]: the best total overlap with the first i cells placed in the first j columns.
  const best = Array.from({ length: n + 1 }, (_, i) =>
    new Array<number>(m + 1).fill(i ? -Infinity : 0),
  );
  const at = (i: number, j: number) => best[i]?.[j] ?? -Infinity;
  for (let i = 1; i <= n; i++)
    for (let j = i; j <= m; j++)
      (best[i] as number[])[j] = Math.max(
        at(i, j - 1),
        at(i - 1, j - 1) + overlap(cells[i - 1] as Cell, cols[j - 1] as Cell),
      );
  const out = new Array<string>(m).fill('');
  for (let i = n, j = m; i >= 1; i--, j--) {
    while (j > i && at(i, j) === at(i, j - 1)) j--;
    out[j - 1] = (cells[i - 1] as Cell).text;
  }
  return out;
}

const PAGE_NO = /^page \d{1,4}( (of )?\d{1,4})?$|^\d{1,4} (of )?\d{1,4}$/;
/** Wrapped text put back together: an email or a word broken at a hyphen or slash is one word. */
const joined = (a: string | undefined, b: string) =>
  a ? (/@/.test(a + b) || /[-/]$/.test(a) ? a + b : `${a} ${b}`) : b;

/**
 * A table whose cells may wrap onto several lines and be centred in their rows (what a web page
 * or a spreadsheet prints): one person's details are then spread over several lines of text, and
 * so is the header. Lines are first put into columns, then grouped into rows by their spacing.
 */
function tableFromLines(lines: Line[], kind: ImportKind): Table | null {
  const named = (cells: Cell[]) =>
    matchColumns(
      cells.map((c) => c.text),
      kind,
    ).size;
  const holdsValues = (l: Line) => l.cells.some((c) => /@|\d{3}/.test(c.text));
  /** The next line of a header printed on several lines: close by, and column words itself. */
  const headerToo = (edge: Line, l: Line | undefined) =>
    l !== undefined &&
    l.page === edge.page &&
    Math.abs(l.y - edge.y) <= edge.size * 1.6 &&
    !holdsValues(l) &&
    named(l.cells) > 0;

  let head: { from: number; to: number; cols: Cell[] } | null = null;
  let best = 1;
  for (const [i, l] of lines.entries()) {
    if (holdsValues(l) || !named(l.cells)) continue;
    let from = i;
    let to = i;
    while (headerToo(lines[from] as Line, lines[from - 1])) from--;
    while (headerToo(lines[to] as Line, lines[to + 1])) to++;
    const cols = lines
      .slice(from, to + 1)
      .map((h) => h.cells)
      .reduce(stack);
    if (named(cols) > best) {
      best = named(cols);
      head = { from, to, cols };
    }
  }
  if (!head) return null;
  const cols = head.cols.map((c) => ({ ...c }));
  const text = (l: Line) => words(l.cells.map((c) => c.text).join(' '));
  const headerText = new Set(lines.slice(head.from, head.to + 1).map(text));
  // The header is printed again on every page; page numbers are not rows. A bare number is a
  // page number only when it stands apart (close to other text it is the end of a wrapped cell).
  const apart = (l: Line, o: Line | undefined) =>
    !o || o.page !== l.page || Math.abs(o.y - l.y) > l.size * 2.5;
  const body = lines.filter(
    (l, i) =>
      i > (head?.to ?? 0) &&
      !headerText.has(text(l)) &&
      !PAGE_NO.test(text(l)) &&
      !(/^\d{1,4}$/.test(text(l)) && apart(l, lines[i - 1]) && apart(l, lines[i + 1])),
  );

  // A value sits inside its column, so a cell under exactly one heading shows more of how wide
  // that column is (values are often wider than the heading, or start left of a centred one).
  for (const l of body)
    for (const c of l.cells) {
      const under = cols.filter((k) => overlap(c, k) > 0);
      const col = under[0];
      if (under.length !== 1 || !col) continue;
      const at = cols.indexOf(col);
      const wide = { text: '', x: Math.min(col.x, c.x), right: Math.max(col.right, c.right) };
      if ([cols[at - 1], cols[at + 1]].every((o) => !o || overlap(wide, o) <= 0))
        Object.assign(col, { x: wide.x, right: wide.right });
    }

  const headers = cols.map((c) => c.text);
  const map = matchColumns(headers, kind);
  const nameCol = map.get('name');
  const filled = (row: string[]) => [...map.values()].filter((c) => row[c]).length;
  const isRecord = (row: string[] | undefined) =>
    !!row && filled(row) >= 2 && (nameCol === undefined || !!row[nameCol]);
  const isWhole = (row: string[]) => isRecord(row) && filled(row) >= map.size / 2;
  const placed = body.map((l) => place(l.cells, cols));

  // The lines of one wrapped cell are closer together than two rows are: the smallest step
  // between two lines of text in the same column is that line spacing.
  const steps: { from: number; to: number; gap: number }[] = [];
  cols.forEach((_, c) => {
    let prev = -1;
    placed.forEach((row, i) => {
      if (!row[c]) return;
      const [a, b] = [body[prev], body[i] as Line];
      // (Less than most of a line apart is not a new line: a raised figure, a mixed font.)
      if (a && a.page === b.page && b.y - a.y > b.size * 0.7)
        steps.push({ from: prev, to: i, gap: b.y - a.y });
      prev = i;
    });
  });
  // Positions in a PDF are exact, so even a thin border between rows (half a point) shows.
  const wrap = Math.min(...steps.map((s) => s.gap)) * 1.03;
  const withPrevious = new Set<number>();
  for (const s of steps)
    if (s.gap <= wrap) for (let k = s.from + 1; k <= s.to; k++) withPrevious.add(k);

  const pageBreak = (i: number) => body[i]?.page !== body[i - 1]?.page;
  // Does spacing separate the rows at all? Not when they are printed exactly as close as wrapped
  // lines (no border, no padding): then nearly every line is linked to the one before.
  const gapsSeen = placed.filter((_, i) => i > 0 && !pageBreak(i) && !withPrevious.has(i)).length;
  const spaced = gapsSeen * 3 >= placed.filter(isWhole).length;

  const blank = () => cols.map(() => '');
  const add = (into: string[], row: string[]) =>
    row.forEach((v, c) => {
      if (v) into[c] = joined(into[c], v);
    });
  const rows: { cells: string[]; startsPage: boolean }[] = [];
  for (let i = 0; i < placed.length; ) {
    const start = i++;
    while (withPrevious.has(i)) i++;
    const block = placed.slice(start, i);
    // Wrapped text hangs below the line that starts a row, or above it when cells are
    // bottom-aligned (a spreadsheet); either way it only continues cells that line already has.
    const above = !isRecord(block[0]);
    const anchorOf = (k: number) => {
      const before = block.slice(0, k).findLast(isRecord);
      const after = block.slice(k + 1).find(isRecord);
      return above ? (after ?? before) : (before ?? after);
    };
    const hangs = block.every((r, k) => isRecord(r) || r.every((v, c) => !v || !!anchorOf(k)?.[c]));
    const whole = block.filter(isWhole).length;
    if (whole < 2 || (whole <= 3 && (spaced || !hangs))) {
      // One person, however many lines their cells wrapped onto. (Cells centred in a row put
      // some of its text on lines of their own, which "hangs" rules out.)
      const cells = blank();
      for (const r of block) add(cells, r);
      rows.push({ cells, startsPage: pageBreak(start) });
      continue;
    }
    // ponytail: rows printed exactly as close as wrapped lines cannot be told apart by spacing:
    // each line that could be a person starts one. A wrapped line holding a name and one more
    // field then becomes a row of its own; read drawn cell borders if it matters.
    let open: string[] | null = null;
    block.forEach((r, k) => {
      if (isRecord(r)) {
        const cells: string[] = above && open ? open : blank();
        add(cells, r);
        rows.push({ cells, startsPage: pageBreak(start + k) });
        open = above ? null : cells;
      } else {
        if (above) open ??= blank();
        if (open) add(open, r);
      }
    });
  }

  // A tall row cut in two by a page break: the part on the new page has few of the columns that
  // rows nearly always fill (a real row with one detail missing still has most of them).
  const usual = cols.map((_, c) => rows.filter((r) => r.cells[c]).length >= rows.length * 0.9);
  const out: string[][] = [];
  for (const r of rows) {
    const last = out.at(-1);
    const has = r.cells.filter((v, c) => v && usual[c]).length;
    if (last && r.startsPage && has < usual.filter(Boolean).length / 2) add(last, r.cells);
    else out.push(r.cells);
  }
  return { headers, rows: out.filter(isRecord) };
}

// ── One person per block ("Name: Amna Khan", "Father Name: Imran Khan") ──

function recordsFromLabels(grid: string[][], kind: ImportKind) {
  const labels = new Map<string, string>();
  const records: Map<string, string>[] = [];
  let current = new Map<string, string>();
  const put = (label: string, value: string) => {
    const key = matchColumns([label], kind).keys().next().value;
    if (!key || !value.trim()) return false;
    if (current.has(key)) {
      records.push(current); // the same detail again: the next person starts here
      current = new Map();
    }
    current.set(key, value.trim());
    if (!labels.has(key)) labels.set(key, label.trim());
    return true;
  };
  for (const cells of grid)
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i] as string;
      const pair = /^([^:]{2,40}):\s*(\S.*)$/.exec(cell);
      if (pair) put(pair[1] as string, pair[2] as string);
      else if (cell.length <= 41 && put(cell.replace(/:\s*$/, ''), cells[i + 1] ?? '')) i++; // label and value in two cells
    }
  records.push(current);
  return { labels, records: records.filter((r) => r.size >= 2) };
}

// ── Putting it together ──────────────────────────────────────────────────

export async function readImportFile(bytes: Uint8Array, kind: ImportKind): Promise<ImportRead> {
  const fields = FIELDS[kind];
  const isPdf = new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '%PDF-';
  const lines = isPdf ? await pdfLines(bytes) : [];
  // An .xlsx is a zip.
  const isXlsx = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const grid = isPdf
    ? lines.map((l) => l.cells.map((c) => c.text))
    : isXlsx
      ? parseXlsx(bytes)
      : parseCsv(new TextDecoder().decode(bytes));
  const table = isPdf ? tableFromLines(lines, kind) : tableFromGrid(grid, kind);

  // A list is either a table or one block per person ("Name: ..."): whichever reading gives
  // more people with every required detail is the layout the file really has.
  const complete = (all: Map<string, string>[]) =>
    all.filter((r) => fields.every((f) => !f.required || r.get(f.key))).length;
  const map = table ? matchColumns(table.headers, kind) : new Map<string, number>();
  const tabled = (table?.rows ?? [])
    .map((r) => new Map([...map].map(([key, col]) => [key, (r[col] ?? '').trim()])))
    .filter((r) => [...r.values()].some(Boolean));
  const labelled = recordsFromLabels(grid, kind);
  const asTable = table && complete(tabled) >= complete(labelled.records) ? table : null;
  // A students CSV with no header row (spec 2026-12-15 §4.1): name, class, section, campus.
  // (TextDecoder already drops Excel's byte-order mark.)
  const FIXED = ['name', 'place.className', 'place.section', 'place.campus'];
  const positional =
    !isPdf && kind === 'students' && !table && !complete(labelled.records)
      ? grid
          .filter((r) => r.some((c) => c.trim()))
          .map((r) => new Map(FIXED.map((key, i) => [key, (r[i] ?? '').trim()])))
      : null;
  const records = positional ?? (asTable ? tabled : labelled.records);
  // Field key -> the file's own name for it.
  const found = positional
    ? new Map(FIXED.map((key, i) => [key, `(column ${i + 1})`]))
    : asTable
      ? new Map([...map].map(([key, col]) => [key, asTable.headers[col] ?? '']))
      : labelled.labels;
  const used = new Set(map.values());
  const ignored = asTable ? asTable.headers.filter((h, i) => h.trim() && !used.has(i)) : [];

  const rows = records.map((record) => {
    const row: Record<string, unknown> = {};
    for (const f of fields) {
      const value = record.get(f.key) ?? '';
      if (!value && !f.required) continue; // an empty optional detail is simply not given
      const [group, leaf] = f.key.includes('.') ? f.key.split('.') : [undefined, f.key];
      if (group) row[group] ??= {};
      const target = group ? (row[group] as Record<string, unknown>) : row;
      target[leaf as string] = value && f.clean ? f.clean(value) : value;
    }
    return row;
  });
  return {
    rows,
    columns: fields
      .filter((f) => found.has(f.key))
      .map((f) => ({ key: f.key, field: f.label, header: found.get(f.key) ?? '' })),
    missing: rows.length
      ? fields.filter((f) => f.required && !found.has(f.key)).map((f) => f.label)
      : [],
    ignored,
  };
}
