import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { Db } from '../../../platform/db/db.js';
import { memberInScope, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { csvOf, type ExportColumn } from '../../../platform/export/table-export.js';
import { buildXlsx } from '../../../platform/export/xlsx.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { personOptions } from '../../people/application/person-options.js';
import { books } from '../infrastructure/schema.js';
import { readBookFile, readIsbn } from './book-file.js';

export interface BookRow {
  isbn?: string;
  title?: string;
  author?: string;
  publisher?: string;
  category?: string;
  copies?: string;
}

export interface BookImportLine {
  /** 1 is the first line under the column names. */
  row: number;
  title: string;
  isbn: string | null;
  action: 'add' | 'update' | 'unchanged' | 'error';
  copies?: number;
  /** Copies held before an update. */
  was?: number;
  message?: string;
}

const LIMITS = { title: 200, author: 100, publisher: 100, category: 60 } as const;
const sameBook = (title: string, author: string | null | undefined) =>
  `${title.trim().toLowerCase()}|${(author ?? '').trim().toLowerCase()}`;

@Injectable()
export class LibraryService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  catalog(a: Actor, q?: string) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          isbn: string | null;
          title: string;
          author: string | null;
          publisher: string | null;
          category: string | null;
          copies: number;
          out: number;
        }>(sql`
          select b.id, b.isbn, b.title, b.author, b.publisher, b.category, b.copies,
            (select count(*)::int from book_loans l where l.book_id = b.id and l.returned_on is null) as out
          from books b ${q ? sql`where b.title ilike ${`%${q}%`} or b.author ilike ${`%${q}%`} or b.isbn ilike ${`%${q}%`}` : sql``} order by b.title limit 500`)
      ).rows.map((x) => ({
        id: x.id,
        isbn: x.isbn,
        title: x.title,
        author: x.author,
        publisher: x.publisher,
        category: x.category,
        copies: x.copies,
        issued: x.out,
        available: x.copies - x.out,
      })),
    );
  }

  addBook(
    a: Actor,
    input: {
      isbn?: string;
      title: string;
      author?: string;
      publisher?: string;
      category?: string;
      copies: number;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(books)
        .values({ institutionId: a.institutionId, ...input, isbn: input.isbn || null })
        .returning({ id: books.id });
      await this.audit(tx, a, 'library.book_added', 'book', row?.id);
      return { id: row?.id as string };
    });
  }

  setCopies(a: Actor, id: string, copies: number) {
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`select 1 from books where id = ${id} for update`);
      const [o] = (
        await tx.execute<{ out: number }>(
          sql`select count(*)::int as out from book_loans where book_id = ${id} and returned_on is null`,
        )
      ).rows;
      if (copies < (o?.out ?? 0)) throw new AppError('LIBRARY_COPIES_IN_USE');
      const r = await tx
        .update(books)
        .set({ copies })
        .where(eq(books.id, id))
        .returning({ id: books.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'library.copies_set', 'book', id, { copies });
    });
  }

  /** Lends one copy. The book row is locked so two librarians cannot lend the last copy together. */
  issue(a: Actor, input: { bookId: string; borrowerUserId: string; dueOn: string }) {
    return this.tenant(a, async (tx) => {
      const [b] = (
        await tx.execute<{ copies: number }>(
          sql`select copies from books where id = ${input.bookId} for update`,
        )
      ).rows;
      if (!b) throw new AppError('RESOURCE_NOT_FOUND');
      // Only an active member of this school can borrow, and a loan cannot be due in the past.
      const [who] = (
        await tx.execute<{ status: string }>(
          sql`select m.status from memberships m where m.user_id = ${input.borrowerUserId} and ${memberInScope('m')}`,
        )
      ).rows;
      if (!who) throw new AppError('RESOURCE_NOT_FOUND');
      if (who.status !== 'active') throw new AppError('STUDENT_NOT_ACTIVE');
      if (input.dueOn < (await todayFor(tx)))
        throw new AppError('VALIDATION_FAILED', [
          { path: 'dueOn', message: 'must not be before today' },
        ]);
      const [o] = (
        await tx.execute<{ out: number }>(
          sql`select count(*)::int as out from book_loans where book_id = ${input.bookId} and returned_on is null`,
        )
      ).rows;
      if ((o?.out ?? 0) >= b.copies) throw new AppError('LIBRARY_NO_COPIES');
      const today = await todayFor(tx);
      const r = await tx.execute<{ id: string }>(sql`
        insert into book_loans (institution_id, book_id, borrower_user_id, issued_on, due_on, issued_by)
        values (${a.institutionId}, ${input.bookId}, ${input.borrowerUserId}, ${today}::date, ${input.dueOn}::date, ${a.userId}) returning id`);
      await this.audit(tx, a, 'library.issued', 'book', input.bookId, {
        borrowerUserId: input.borrowerUserId,
      });
      return { id: r.rows[0]?.id as string };
    });
  }

  /** Records the return and the fine: days late x the institution's per-day rate (a setting). */
  returnLoan(a: Actor, loanId: string) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const [l] = (
        await tx.execute<{ due_on: string; returned: string | null; rate: number }>(sql`
        select l.due_on::text, l.returned_on::text as returned, coalesce((select library_fine_per_day_minor from institution_settings), 500) as rate
        from book_loans l where l.id = ${loanId} for update`)
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      if (l.returned) throw new AppError('LIBRARY_ALREADY_RETURNED');
      const days = Math.max(
        0,
        Math.round(
          (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${l.due_on}T00:00:00Z`)) / 86_400_000,
        ),
      );
      const fine = days * l.rate;
      await tx.execute(
        sql`update book_loans set returned_on = ${today}::date, fine_minor = ${fine} where id = ${loanId}`,
      );
      await this.audit(tx, a, 'library.returned', 'book_loan', loanId, {
        daysLate: days,
        fineMinor: fine,
      });
      return { daysLate: days, fineMinor: fine };
    });
  }

  loans(a: Actor, f: { open?: boolean; borrowerUserId?: string }) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      return (
        await tx.execute<{
          id: string;
          title: string;
          borrower: string;
          borrower_id: string;
          issued_on: string;
          due_on: string;
          returned_on: string | null;
          fine: number;
          overdue: boolean;
        }>(sql`
          select l.id, b.title, u.display_name as borrower, l.borrower_user_id as borrower_id, l.issued_on::text, l.due_on::text, l.returned_on::text, l.fine_minor as fine,
            (l.returned_on is null and l.due_on < ${today}::date) as overdue
          from book_loans l join books b on b.id = l.book_id join users u on u.id = l.borrower_user_id
          where true ${f.open ? sql`and l.returned_on is null` : sql``} ${f.borrowerUserId ? sql`and l.borrower_user_id = ${f.borrowerUserId}` : sql``}
          order by l.returned_on is null desc, l.due_on limit 500`)
      ).rows.map((x) => ({
        id: x.id,
        title: x.title,
        borrower: x.borrower,
        borrowerUserId: x.borrower_id,
        issuedOn: x.issued_on,
        dueOn: x.due_on,
        returnedOn: x.returned_on,
        fineMinor: x.fine,
        overdue: x.overdue,
      }));
    });
  }

  /** The column names an import reads without being told. */
  template(format: 'csv' | 'xlsx') {
    const head = ['ISBN', 'Title', 'Author', 'Publisher', 'Category', 'Copies held'];
    return format === 'csv' ? `\uFEFF${head.join(',')}\r\n` : buildXlsx('Books', [head]);
  }

  readImport(bytes: Uint8Array) {
    if (bytes.length > 5 * 1024 * 1024) throw new AppError('PAYLOAD_TOO_LARGE');
    return readBookFile(bytes);
  }

  /**
   * Adds new books and updates the ones already in this campus's catalogue: matched on ISBN, or on
   * title and author for a row or a book with no ISBN. `copies` is the total the library holds, so
   * importing the same file twice changes nothing the second time. A row with a problem is left
   * out and reported; the others go in.
   */
  importBooks(actor: Actor, rows: BookRow[], dryRun: boolean) {
    return this.tenant(actor, async (tx) => {
      const a = await this.inOneCampus(tx, actor);
      const held = (
        await tx.execute<{
          id: string;
          isbn: string | null;
          title: string;
          author: string | null;
          publisher: string | null;
          category: string | null;
          copies: number;
          out: number;
        }>(sql`
          select b.id, b.isbn, b.title, b.author, b.publisher, b.category, b.copies,
            (select count(*)::int from book_loans l where l.book_id = b.id and l.returned_on is null) as out
          from books b ${dryRun ? sql`` : sql`for update of b`}`)
      ).rows;
      type Held = (typeof held)[number];
      const byIsbn = new Map<string, Held>();
      const byName = new Map<string, Held[]>();
      for (const b of held) {
        const isbn = b.isbn ? readIsbn(b.isbn) : null;
        if (b.isbn) byIsbn.set(isbn && 'key' in isbn ? isbn.key : b.isbn, b);
        const n = sameBook(b.title, b.author);
        byName.set(n, [...(byName.get(n) ?? []), b]);
      }

      const seen = new Map<string, number>();
      const adds: (typeof books.$inferInsert)[] = [];
      const updates: { id: string; values: Partial<typeof books.$inferInsert> }[] = [];

      /** What this row would do; queues the insert or update it needs. */
      const judge = (r: BookRow, row: number): BookImportLine => {
        const title = r.title?.trim() ?? '';
        const fail = (message: string): BookImportLine => ({
          row,
          title,
          isbn: r.isbn?.trim() || null,
          action: 'error',
          message,
        });
        if (!title) return fail('no title');
        for (const [field, max] of Object.entries(LIMITS))
          if ((r[field as keyof BookRow]?.trim().length ?? 0) > max)
            return fail(`the ${field} is longer than ${max} characters`);
        const isbn = readIsbn(r.isbn ?? '');
        if (isbn && 'error' in isbn) return fail(isbn.error);
        const text = r.copies?.trim() ?? '';
        if (text && !/^\d+(\.0+)?$/.test(text))
          return fail(`copies "${text}" is not a whole number`);
        const copies = text ? Number(text) : undefined;
        if (copies !== undefined && copies > 1000) return fail('copies can be at most 1,000');

        const name = sameBook(title, r.author);
        const key = isbn ? isbn.key : name;
        const first = seen.get(key);
        if (first) return fail(`same book as row ${first}: put its total copies on one row`);
        seen.set(key, row);

        const named = byName.get(name) ?? [];
        // With an ISBN, a book typed in earlier without one is the same book: give it the ISBN.
        const matches = isbn
          ? byIsbn.has(isbn.key)
            ? [byIsbn.get(isbn.key) as Held]
            : named.filter((b) => !b.isbn)
          : named;
        if (matches.length > 1)
          return fail('two books in the catalogue have this title and author: add the ISBN');
        const found = matches[0];
        const given = {
          author: r.author?.trim() || null,
          publisher: r.publisher?.trim() || null,
          category: r.category?.trim() || null,
        };

        if (!found) {
          if (copies === 0) return fail('a new book needs at least 1 copy');
          adds.push({
            institutionId: a.institutionId,
            isbn: isbn?.value ?? null,
            title,
            ...given,
            copies: copies ?? 1,
          });
          return {
            row,
            title,
            isbn: isbn?.value ?? null,
            action: 'add',
            copies: copies ?? 1,
          };
        }

        const total = copies ?? found.copies;
        if (total < found.out)
          return fail(
            `${found.out} ${found.out === 1 ? 'copy is' : 'copies are'} on loan, so copies cannot be ${total}`,
          );
        const values: Partial<typeof books.$inferInsert> = {};
        if (title !== found.title) values.title = title;
        for (const f of ['author', 'publisher', 'category'] as const)
          if (given[f] && given[f] !== found[f]) values[f] = given[f];
        if (isbn && !found.isbn) values.isbn = isbn.value;
        if (total !== found.copies) values.copies = total;
        const changed = Object.keys(values).length > 0;
        if (changed) updates.push({ id: found.id, values });
        return {
          row,
          title,
          isbn: isbn?.value ?? found.isbn,
          action: changed ? 'update' : 'unchanged',
          copies: total,
          was: found.copies,
        };
      };
      const lines = rows.map((r, i) => judge(r, i + 1));

      const count = (action: BookImportLine['action']) =>
        lines.filter((l) => l.action === action).length;
      const result = {
        total: rows.length,
        add: count('add'),
        update: count('update'),
        unchanged: count('unchanged'),
        errors: count('error'),
        rows: lines,
        imported: !dryRun,
      };
      if (dryRun) return result;
      for (let i = 0; i < adds.length; i += 500)
        await tx.insert(books).values(adds.slice(i, i + 500));
      for (const u of updates) await tx.update(books).set(u.values).where(eq(books.id, u.id));
      if (adds.length || updates.length)
        await this.audit(tx, a, 'library.books_imported', 'book', undefined, {
          added: adds.length,
          updated: updates.length,
        });
      return result;
    });
  }

  /** A catalogue belongs to one campus. With only one, there is nothing to ask. */
  private async inOneCampus(tx: Tx, a: Actor): Promise<Actor> {
    if ('campusId' in a.campus) return a;
    const all = (await tx.execute<{ id: string }>(sql`select id from campuses limit 2`)).rows;
    const only = all.length === 1 ? all[0]?.id : undefined;
    if (!only) throw new AppError('CAMPUS_NOT_SELECTED');
    await tx.execute(sql`select set_config('app.campus_id', ${only}, true)`);
    return { ...a, campus: { campusId: only } };
  }

  /** The whole catalogue with what is held and on loan; the columns read straight back in. */
  export(a: Actor, format: 'csv' | 'xlsx') {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          isbn: string | null;
          title: string;
          author: string | null;
          publisher: string | null;
          category: string | null;
          copies: number;
          out: number;
          campus: string | null;
        }>(sql`
          select b.isbn, b.title, b.author, b.publisher, b.category, b.copies, c.name as campus,
            (select count(*)::int from book_loans l where l.book_id = b.id and l.returned_on is null) as out
          from books b left join campuses c on c.id = b.campus_id
          order by c.name, b.title, b.id`)
      ).rows;
      type R = (typeof rows)[number];
      const cols: ExportColumn<R>[] = [
        { header: 'ISBN', value: (r) => r.isbn },
        { header: 'Title', value: (r) => r.title },
        { header: 'Author', value: (r) => r.author },
        { header: 'Publisher', value: (r) => r.publisher },
        { header: 'Category', value: (r) => r.category },
        { header: 'Copies held', value: (r) => r.copies },
        { header: 'On loan', value: (r) => r.out },
        { header: 'Available', value: (r) => r.copies - r.out },
      ];
      if (new Set(rows.map((r) => r.campus)).size > 1)
        cols.push({ header: 'Campus', value: (r) => r.campus });
      return format === 'csv'
        ? csvOf(cols, rows)
        : buildXlsx('Library', [
            cols.map((c) => c.header),
            ...rows.map((r) => cols.map((c) => c.value(r) ?? null)),
          ]);
    });
  }

  /** People who can borrow: active students and staff. */
  borrowers(a: Actor) {
    return this.tenant(a, (tx) => personOptions(tx, ['student', 'staff']));
  }
}
