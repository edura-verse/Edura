import Link from 'next/link';
import { fmtDate, pkr, todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { type Choosable, personChoices } from '../../person-choices';
import { opts, PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Library' };

interface B {
  id: string;
  isbn: string | null;
  title: string;
  author: string | null;
  publisher: string | null;
  category: string | null;
  copies: number;
  issued: number;
  available: number;
}
interface L {
  id: string;
  title: string;
  borrower: string;
  issuedOn: string;
  dueOn: string;
  returnedOn: string | null;
  fineMinor: number;
  overdue: boolean;
}

export default async function Library({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; view?: string }>;
}) {
  const s = await requirePermission('library:read');
  const { q, view } = await searchParams;
  const manage = can(s, 'library:manage');
  const [books, loans, borrowers] = await Promise.all([
    apiGet<B[]>(`/library/books${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    apiGet<L[]>(`/library/loans${view === 'all' ? '' : '?open=true'}`),
    manage ? apiGet<Choosable[]>('/library/borrowers') : Promise.resolve(null),
  ]);
  const overdue = (loans ?? []).filter((l) => l.overdue);
  return (
    <div className="stack">
      <PageHead
        title="Library"
        sub="Catalogue, lending, returns, overdue books and fines."
        actions={
          manage ? (
            <span className="row wrap">
              <Link className="btn secondary" href="/academics/library/import">
                Import books
              </Link>
              <a className="btn secondary" href="/api/library/export?format=xlsx">
                Export to Excel
              </a>
              <a className="btn secondary" href="/api/library/export?format=csv">
                Export CSV
              </a>
            </span>
          ) : undefined
        }
      />
      {overdue.length > 0 && (
        <p className="notice">
          {overdue.length} book{overdue.length === 1 ? ' is' : 's are'} overdue.
        </p>
      )}
      <form method="get" className="inline-form form card card-body">
        <label>
          Search
          <input name="q" defaultValue={q} placeholder="Title, author or ISBN" />
        </label>
        <button className="btn" type="submit">
          Search
        </button>
      </form>
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Books"
          unit={['book', 'books']}
          rows={books ?? []}
          id={(b) => b.id}
          empty="No books found."
          cols={[
            {
              h: 'Title',
              r: (b) => (
                <span className="cell-stack">
                  {b.title}
                  <small>{[b.author, b.publisher, b.isbn].filter(Boolean).join(' · ')}</small>
                </span>
              ),
            },
            { h: 'Category', r: (b) => b.category ?? '—' },
            {
              h: 'Available',
              r: (b) => (
                <Pill tone={b.available > 0 ? 'ok' : 'warn'}>
                  {b.available} of {b.copies}
                </Pill>
              ),
            },
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="book" title="Add a book">
              <DataForm
                endpoint="/library/books"
                campus="one"
                submit="+ Add book"
                fields={[
                  { name: 'title', label: 'Title', required: true },
                  { name: 'author', label: 'Author' },
                  { name: 'publisher', label: 'Publisher' },
                  { name: 'isbn', label: 'ISBN', placeholder: '978-…' },
                  { name: 'category', label: 'Category' },
                  {
                    name: 'copies',
                    label: 'Copies',
                    type: 'number',
                    required: true,
                    min: 1,
                    defaultValue: 1,
                  },
                ]}
              />
            </SideCard>
            <SideCard icon="repeat" title="Lend a book">
              <DataForm
                endpoint="/library/loans"
                campus="one"
                submit="Lend"
                fields={[
                  {
                    name: 'bookId',
                    label: 'Book',
                    type: 'select',
                    required: true,
                    options: opts(
                      (books ?? []).filter((b) => b.available > 0),
                      (b) => b.id,
                      (b) => b.title,
                    ),
                  },
                  {
                    name: 'borrowerUserId',
                    label: 'Borrower',
                    hint: 'Name, class, roll number or employee ID',
                    type: 'search',
                    required: true,
                    options: personChoices(borrowers ?? []),
                  },
                  {
                    name: 'dueOn',
                    label: 'Return by',
                    type: 'date',
                    required: true,
                    min: undefined,
                    defaultValue: todayPk(),
                  },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
      <h2>
        {view === 'all' ? 'All loans' : 'Books on loan'}{' '}
        <a
          className="pill-link"
          href={`/academics/library?view=${view === 'all' ? 'open' : 'all'}`}
        >
          {view === 'all' ? 'Only open' : 'Show history'}
        </a>
      </h2>
      <Table
        rows={loans ?? []}
        id={(l) => l.id}
        empty="Nothing on loan."
        cols={[
          { h: 'Book', r: (l) => l.title },
          { h: 'Borrower', r: (l) => l.borrower },
          { h: 'Issued', r: (l) => fmtDate(l.issuedOn) },
          {
            h: 'Due',
            r: (l) => <Pill tone={l.overdue ? 'danger' : undefined}>{fmtDate(l.dueOn)}</Pill>,
          },
          { h: 'Returned', r: (l) => (l.returnedOn ? fmtDate(l.returnedOn) : '—') },
          { h: 'Fine', r: (l) => (l.fineMinor ? pkr(l.fineMinor) : '—') },
          ...(manage
            ? [
                {
                  h: '',
                  right: true,
                  r: (l: L) =>
                    l.returnedOn ? null : (
                      <ActionButton
                        label="Mark returned"
                        endpoint={`/library/loans/${l.id}/return`}
                      />
                    ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
