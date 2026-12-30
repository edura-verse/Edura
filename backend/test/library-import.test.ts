import 'reflect-metadata';
import { afterAll, expect, it } from 'vitest';
import { readBookFile, readIsbn } from '../src/modules/library/application/book-file.js';
import { parseCsv, parseXlsx } from '../src/modules/people/application/import-file.js';
import { buildXlsx } from '../src/platform/export/xlsx.js';
import { harness } from './harness.js';

// QA round 2, issue 25: books come in from a spreadsheet, matched on ISBN, and go out again.
let h: Awaited<ReturnType<typeof harness>>;
afterAll(() => h?.close());

interface Result {
  add: number;
  update: number;
  unchanged: number;
  errors: number;
  imported: boolean;
  rows: { row: number; action: string; message?: string; copies?: number; was?: number }[];
}
interface Book {
  id: string;
  isbn: string | null;
  title: string;
  author: string | null;
  category: string | null;
  copies: number;
  issued: number;
}
const bytes = (s: string) => new TextEncoder().encode(s);

it('reads ISBNs the way spreadsheets mangle them', () => {
  expect(readIsbn('978-0-306-40615-7')).toEqual({
    value: '978-0-306-40615-7',
    key: '9780306406157',
  });
  expect(readIsbn('ISBN 0 306 40615 2')).toEqual({ value: '0306406152', key: '0306406152' });
  expect(readIsbn('306406152')).toEqual({ value: '0306406152', key: '0306406152' });
  expect(readIsbn('9.780306406157E+12')).toEqual({ value: '9780306406157', key: '9780306406157' });
  expect(readIsbn('080442957x')).toEqual({ value: '080442957X', key: '080442957X' });
  expect(readIsbn('9.78031E+12')).toMatchObject({ error: expect.stringContaining('Text') });
  expect(readIsbn('12345')).toMatchObject({ error: '"12345" is not an ISBN' });
  expect(readIsbn('  ')).toBeNull();
});

it('finds the columns whatever they are called, and lets a person match the rest', () => {
  const f = readBookFile(
    bytes(
      'My school library\nISBN-13,Book Title,Writer,Genre,No. of Copies,Copies on loan\n9780306406157,Atlas,A. Khan,Geography,3,1\n',
    ),
  );
  expect(f.mapping).toEqual({ isbn: 0, title: 1, author: 2, category: 3, copies: 4 });
  expect(f.rows).toEqual([['9780306406157', 'Atlas', 'A. Khan', 'Geography', '3', '1']]);
  // Column names nobody knows: the first row is still offered as the names.
  const g = readBookFile(bytes('Kitab,Musannif\nUrdu Qaida,Unknown\n'));
  expect(g.headers).toEqual(['Kitab', 'Musannif']);
  expect(g.mapping).toEqual({});
  expect(g.rows).toEqual([['Urdu Qaida', 'Unknown']]);
  expect(() => readBookFile(bytes('Title,Copies\n'))).toThrow();
});

it('imports, updates on ISBN, refuses bad rows and exports what it holds', async () => {
  h = await harness();
  const { adminA, adminB, call, ok, app } = h;
  const send = (rows: Record<string, string | undefined>[], dryRun = false, cookie = adminA) =>
    ok<Result>(call('POST', '/library/import', cookie, { rows, dryRun }));
  const books = async () => ok<Book[]>(call('GET', '/library/books', adminA));

  // Typed in by hand, with no ISBN.
  await ok(
    call('POST', '/library/books', adminA, { title: 'Urdu Qaida', author: 'Anon', copies: 2 }),
    201,
  );
  const first = [
    { isbn: '978-0-306-40615-7', title: 'Atlas', author: 'A. Khan', copies: '3' },
    { isbn: '', title: 'Notebook Stories', copies: '' },
    { isbn: '9780131103627', title: 'urdu qaida', author: 'anon', copies: '5' },
    { isbn: '12345', title: 'Bad ISBN', copies: '1' },
    { isbn: '', title: '', copies: '1' },
    { isbn: '9780306406157', title: 'Atlas again', copies: '1' },
    { isbn: '', title: 'Too many', copies: 'twelve' },
    { isbn: '', title: 'None of it', copies: '0' },
  ];
  const dry = await send(first, true);
  expect(dry).toMatchObject({ add: 2, update: 1, errors: 5, imported: false });
  expect(dry.rows.filter((r) => r.action === 'error').map((r) => r.message)).toEqual([
    '"12345" is not an ISBN',
    'no title',
    'same book as row 1: put its total copies on one row',
    'copies "twelve" is not a whole number',
    'a new book needs at least 1 copy',
  ]);
  // Checking saves nothing.
  expect((await books()).map((b) => b.title)).toEqual(['Urdu Qaida']);

  expect(await send(first)).toMatchObject({ add: 2, update: 1, errors: 5, imported: true });
  let held = await books();
  expect(held.map((b) => [b.title, b.isbn, b.copies])).toEqual([
    ['Atlas', '978-0-306-40615-7', 3],
    ['Notebook Stories', null, 1],
    ['urdu qaida', '9780131103627', 5],
  ]);

  // The same file again changes nothing and adds no duplicates.
  expect(await send(first)).toMatchObject({ add: 0, update: 0, unchanged: 3 });
  expect((await books()).length).toBe(3);

  // The ISBN written without hyphens is the same book; copies is the new total.
  const atlas = held.find((b) => b.title === 'Atlas') as Book;
  const again = await send([
    { isbn: '9780306406157', title: 'Atlas', category: 'Maps', copies: '6' },
  ]);
  expect(again).toMatchObject({ add: 0, update: 1 });
  expect(again.rows[0]).toMatchObject({ copies: 6, was: 3 });
  held = await books();
  expect(held.find((b) => b.id === atlas.id)).toMatchObject({
    copies: 6,
    category: 'Maps',
    author: 'A. Khan', // an empty cell keeps what was there
  });

  // Two lent out: an import cannot take the total below that.
  const dueOn = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const borrowers = await ok<{ id: string }[]>(call('GET', '/library/borrowers', adminA));
  for (const b of [borrowers[0], borrowers[0]])
    await ok(
      call('POST', '/library/loans', adminA, { bookId: atlas.id, borrowerUserId: b?.id, dueOn }),
      201,
    );
  const low = await send([{ isbn: '9780306406157', title: 'Atlas', copies: '1' }]);
  expect(low.rows[0]?.message).toBe('2 copies are on loan, so copies cannot be 1');
  expect((await books()).find((b) => b.id === atlas.id)?.copies).toBe(6);

  // The file that comes out goes straight back in and changes nothing.
  for (const format of ['csv', 'xlsx'] as const) {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/library/export?format=${format}`,
      headers: { cookie: adminA },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain(`.${format}"`);
    const grid = format === 'csv' ? parseCsv(res.body) : parseXlsx(res.rawPayload);
    expect(grid[0]).toEqual([
      'ISBN',
      'Title',
      'Author',
      'Publisher',
      'Category',
      'Copies held',
      'On loan',
      'Available',
    ]);
    expect(grid.find((r) => r[1] === 'Atlas')?.slice(5)).toEqual(['6', '2', '4']);
    const back = await app.inject({
      method: 'POST',
      url: '/v1/library/import/read',
      headers: {
        cookie: adminA,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload: res.rawPayload,
    });
    expect(back.statusCode).toBe(200);
    const file = back.json() as { rows: string[][]; mapping: Record<string, number> };
    const rows = file.rows.map((r) =>
      Object.fromEntries(Object.entries(file.mapping).map(([k, i]) => [k, r[i] ?? ''])),
    );
    expect(await send(rows)).toMatchObject({ add: 0, update: 0, errors: 0, unchanged: 3 });
  }

  const template = await app.inject({
    method: 'GET',
    url: '/v1/library/import/template',
    headers: { cookie: adminA },
  });
  expect(parseXlsx(template.rawPayload)).toEqual([
    ['ISBN', 'Title', 'Author', 'Publisher', 'Category', 'Copies held'],
  ]);

  // Another school sees none of it.
  expect(await send([{ isbn: '9780306406157', title: 'Atlas' }], true, adminB)).toMatchObject({
    add: 1,
    update: 0,
  });

  // 2,000 rows fit in one request; more are refused.
  const many = Array.from({ length: 2000 }, (_, i) => ({
    isbn: String(9780000000000 + i),
    title: `A fairly long book title number ${i} for the catalogue`,
    author: 'Somebody With A Long Name',
    publisher: 'Some Publishing House Limited',
    category: 'Reference and study',
    copies: '2',
  }));
  expect(await send(many)).toMatchObject({ add: 2000, errors: 0 });
  expect(
    (await call('POST', '/library/import', adminA, { rows: [...many, many[0]], dryRun: true }))
      .statusCode,
  ).toBe(400);
  // The export is the whole catalogue, not the 500 the screen lists.
  const all = await app.inject({
    method: 'GET',
    url: '/v1/library/export?format=csv',
    headers: { cookie: adminA },
  });
  expect(parseCsv(all.body).length).toBe(2004);
});

it('asks which campus when the school has more than one', async () => {
  const { call, ok, adminA } = h;
  const south = (
    await ok<{ id: string }>(
      call('POST', '/campuses', adminA, { name: 'South Campus', code: 'south' }),
      201,
    )
  ).id;
  const moved = await call('POST', '/auth/scope', adminA, { campusId: null });
  expect(moved.statusCode, moved.body).toBe(200);
  const fresh = moved.cookies.find((c) => c.name === 'edura_session')?.value;
  const cookie = fresh ? `edura_session=${fresh}` : adminA;
  const rows = [{ title: 'Southern Atlas', copies: '1' }];
  const res = await call('POST', '/library/import', cookie, { rows, dryRun: false });
  expect(res.statusCode).toBe(403);
  expect(res.json().code).toBe('CAMPUS_NOT_SELECTED');
  expect(
    await ok<Result>(
      call('POST', '/library/import', cookie, { rows, dryRun: false, campusId: south }),
    ),
  ).toMatchObject({ add: 1 });
});
