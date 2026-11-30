import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { memberInScope, roleApplies, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { books } from '../infrastructure/schema.js';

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

  /** People who can borrow: active students and staff. */
  borrowers(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ id: string; name: string; kind: string }>(sql`
          select distinct m.user_id as id, u.display_name as name, case when r.key = 'student' then 'student' else 'staff' end as kind
          from memberships m join users u on u.id = m.user_id join membership_roles mr on mr.membership_id = m.id and ${roleApplies('mr')}
          join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
          where m.status = 'active' and r.key <> 'guardian' and ${memberInScope('m')} order by 2`)
        ).rows,
    );
  }
}
