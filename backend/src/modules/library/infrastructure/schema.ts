import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';

export const books = pgTable(
  'books',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    isbn: text('isbn'),
    title: text('title').notNull(),
    author: text('author'),
    publisher: text('publisher'),
    category: text('category'),
    copies: integer('copies').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('books_tenant_id_key').on(t.institutionId, t.id),
    unique('books_tenant_isbn_key').on(t.institutionId, t.campusId, t.isbn),
    check('books_copies', sql`${t.copies} >= 0`),
  ],
);

export const bookLoans = pgTable(
  'book_loans',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    bookId: uuid('book_id').notNull(),
    borrowerUserId: uuid('borrower_user_id').notNull(),
    issuedOn: date('issued_on').notNull(),
    dueOn: date('due_on').notNull(),
    returnedOn: date('returned_on'),
    fineMinor: integer('fine_minor').notNull().default(0),
    issuedBy: uuid('issued_by').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.bookId, books),
    memberFk(t, t.borrowerUserId),
    check('book_loans_dates', sql`${t.dueOn} >= ${t.issuedOn}`),
    index('book_loans_borrower_idx').on(t.borrowerUserId),
    index('book_loans_open_idx').on(t.bookId).where(sql`${t.returnedOn} is null`),
  ],
);
