import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { hrefOf, type TableServer, TableSkeleton } from '../app/(app)/table-kit';
import { type Col, Table } from '../app/(app)/ui';

type Row = { id: string; name: string; amount: number };
const cols: Col<Row>[] = [
  { h: 'Name', r: (r) => r.name },
  { h: 'Amount', r: (r) => r.amount, right: true },
];
const rows = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Person ${i}`, amount: i * 100 }));
const id = (r: Row) => r.id;

describe('Table: the old call style is unchanged', () => {
  it('renders headers and rows with no controls', () => {
    const { container } = render(<Table cols={cols} rows={rows(3)} empty="Nothing" id={id} />);
    expect(container.querySelector('section.card')).toBeTruthy();
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'Name',
      'Amount',
    ]);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(container.querySelector('td.actions')?.textContent).toBe('0');
    // no server-mode furniture, no sort links, no filter row, no pager
    expect(container.querySelector('a.sort-link')).toBeNull();
    expect(container.querySelector('.table-filters')).toBeNull();
    expect(container.querySelector('.pager')).toBeNull();
    expect(container.querySelector('th[aria-sort]')).toBeNull();
    expect(container.querySelector('input[type=search]')).toBeNull(); // 3 rows: no search box
  });

  it('shows the empty message in a card, and a search box past 5 rows', () => {
    const empty = render(<Table cols={cols} rows={[]} empty="No people yet." id={id} />);
    expect(empty.container.querySelector('p.empty-state.card')?.textContent).toBe('No people yet.');
    empty.unmount();
    render(<Table cols={cols} rows={rows(6)} empty="Nothing" id={id} />);
    expect(screen.getByRole('searchbox', { name: 'Search this list' })).toBeTruthy();
  });

  it('keeps the extra column fields optional', () => {
    const c: Col<Row>[] = [{ h: 'Name', r: (r) => r.name, sort: 'name' }];
    const { container } = render(<Table cols={c} rows={rows(1)} empty="x" id={id} />);
    expect(container.querySelector('a.sort-link')).toBeNull(); // `sort` only matters in server mode
  });
});

const server = (o: Partial<TableServer> = {}): TableServer => ({
  total: 120,
  page: 2,
  pageSize: 25,
  sort: '-createdAt',
  q: 'ali',
  path: '/approvals',
  params: { view: 'queue' },
  filters: [
    {
      name: 'status',
      label: 'Status',
      options: [
        { value: 'pending', label: 'Pending' },
        { value: 'approved', label: 'Approved' },
      ],
      value: 'pending',
    },
  ],
  exportPath: '/api/approvals',
  ...o,
});
const scols: Col<Row>[] = [
  { h: 'Name', r: (r) => r.name, sort: 'name' },
  { h: 'Created', r: (r) => r.id, sort: 'createdAt' },
  { h: 'Notes', r: () => '-' },
];

describe('Table: server mode', () => {
  it('sort headers are links that flip direction, reset the page and keep every other parameter', () => {
    const { container } = render(
      <Table cols={scols} rows={rows(2)} empty="x" id={id} server={server()} />,
    );
    const name = screen.getByRole('link', { name: 'Sort by Name' });
    expect(name.getAttribute('href')).toBe(
      '/approvals?view=queue&q=ali&sort=name&pageSize=25&status=pending',
    );
    const created = screen.getByRole('link', { name: 'Sort by Created, now descending' });
    expect(created.getAttribute('href')).toBe(
      '/approvals?view=queue&q=ali&sort=createdAt&pageSize=25&status=pending',
    ); // flips to ascending
    const ths = [...container.querySelectorAll('th')];
    expect(ths.map((t) => t.getAttribute('aria-sort'))).toEqual([null, 'descending', null]);
    expect(within(ths[2] as HTMLElement).queryByRole('link')).toBeNull(); // a column with no sort key is plain text
  });

  it('shows ascending after a second click, and the first click on a new column sorts ascending', () => {
    const { container } = render(
      <Table cols={scols} rows={rows(1)} empty="x" id={id} server={server({ sort: 'name' })} />,
    );
    expect(container.querySelectorAll('th')[0]?.getAttribute('aria-sort')).toBe('ascending');
    expect(
      screen.getByRole('link', { name: 'Sort by Name, now ascending' }).getAttribute('href'),
    ).toContain('sort=-name');
    expect(screen.getByRole('link', { name: 'Sort by Created' }).getAttribute('href')).toContain(
      'sort=createdAt',
    );
  });

  it('the filter row is a GET form carrying the kept parameters, the search text and the current filters', () => {
    const { container } = render(
      <Table cols={scols} rows={rows(2)} empty="x" id={id} server={server()} />,
    );
    const form = container.querySelector('form.table-filters') as HTMLFormElement;
    expect(form.getAttribute('method')).toBe('get');
    expect(form.getAttribute('action')).toBe('/approvals');
    const hidden = Object.fromEntries(
      [...form.querySelectorAll('input[type=hidden]')].map((i) => [
        (i as HTMLInputElement).name,
        (i as HTMLInputElement).value,
      ]),
    );
    expect(hidden).toEqual({ view: 'queue', sort: '-createdAt', pageSize: '25' });
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('ali');
    expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('pending');
    expect(screen.getByRole('link', { name: 'Clear' }).getAttribute('href')).toBe(
      '/approvals?view=queue&sort=-createdAt&pageSize=25',
    );
    // applying a filter never carries the old page: there is no page field in the form
    expect(form.querySelector('[name=page]')).toBeNull();
  });

  it('the empty choice of a filter can say what it means (allLabel)', () => {
    render(
      <Table
        cols={scols}
        rows={rows(2)}
        empty="x"
        id={id}
        server={{
          ...server(),
          filters: [
            {
              name: 'status',
              label: 'Show',
              value: '',
              allLabel: 'Needs attention (3)',
              options: [{ value: 'all', label: 'Everything' }],
            },
          ],
        }}
      />,
    );
    const options = [...(screen.getByLabelText('Show') as HTMLSelectElement).options].map(
      (o) => `${o.value}|${o.textContent}`,
    );
    expect(options).toEqual(['|Needs attention (3)', 'all|Everything']);
  });

  it('no Clear link when nothing is filtered', () => {
    render(
      <Table
        cols={scols}
        rows={rows(2)}
        empty="x"
        id={id}
        server={server({
          q: undefined,
          filters: [{ name: 'status', label: 'Status', options: [], value: '' }],
        })}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Clear' })).toBeNull();
  });

  it('the pager shows the range, previous and next links, and the rows-per-page choice', () => {
    const { container } = render(
      <Table cols={scols} rows={rows(25)} empty="x" id={id} server={server()} />,
    );
    expect(screen.getByText('26–50 of 120')).toBeTruthy();
    expect(screen.getByText('Page 2 of 5')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Previous' }).getAttribute('href')).toBe(
      '/approvals?view=queue&q=ali&sort=-createdAt&pageSize=25&status=pending',
    ); // page 1 has no page param
    expect(screen.getByRole('link', { name: 'Next' }).getAttribute('href')).toBe(
      '/approvals?view=queue&q=ali&sort=-createdAt&pageSize=25&status=pending&page=3',
    );
    const size = container.querySelector('select[name=pageSize]') as HTMLSelectElement;
    expect([...size.options].map((o) => o.value)).toEqual(['10', '25', '50', '100']);
    expect(size.value).toBe('25');
    const keep = [
      ...(size.closest('form') as HTMLFormElement).querySelectorAll('input[type=hidden]'),
    ]
      .map((i) => (i as HTMLInputElement).name)
      .sort();
    expect(keep).toEqual(['q', 'sort', 'status', 'view']);
  });

  it('first and last pages disable the edge links', () => {
    const first = render(
      <Table
        cols={scols}
        rows={rows(2)}
        empty="x"
        id={id}
        server={server({ page: 1, total: 40 })}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Previous' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Next' })).toBeTruthy();
    first.unmount();
    render(
      <Table
        cols={scols}
        rows={rows(2)}
        empty="x"
        id={id}
        server={server({ page: 2, total: 40 })}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Next' })).toBeNull();
    expect(screen.getByText('Page 2 of 2')).toBeTruthy();
  });

  it('an odd page size is still offered, so the select always shows the truth', () => {
    const { container } = render(
      <Table cols={scols} rows={rows(1)} empty="x" id={id} server={server({ pageSize: 30 })} />,
    );
    expect(
      [...(container.querySelector('select[name=pageSize]') as HTMLSelectElement).options].map(
        (o) => o.value,
      ),
    ).toEqual(['10', '25', '30', '50', '100']);
  });

  it('Export links ask the API for everything the filters match: no page, no page size, a format', () => {
    render(<Table cols={scols} rows={rows(2)} empty="x" id={id} server={server()} />);
    expect(screen.getByRole('link', { name: /^CSV/ }).getAttribute('href')).toBe(
      '/api/approvals?view=queue&q=ali&sort=-createdAt&status=pending&format=csv',
    );
    expect(screen.getByRole('link', { name: /Excel workbook/ }).getAttribute('href')).toBe(
      '/api/approvals?view=queue&q=ali&sort=-createdAt&status=pending&format=xlsx',
    );
    expect(screen.getByText('Export')).toBeTruthy();
  });

  it('no Export menu without an export path', () => {
    render(
      <Table
        cols={scols}
        rows={rows(2)}
        empty="x"
        id={id}
        server={server({ exportPath: undefined })}
      />,
    );
    expect(screen.queryByText('Export')).toBeNull();
  });

  it('an empty result keeps the filters so they can be cleared, and says why', () => {
    const { container } = render(
      <Table
        cols={scols}
        rows={[]}
        empty="No requests yet."
        id={id}
        server={server({ total: 0, page: 1 })}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Nothing matches these filters.');
    expect(container.querySelector('form.table-filters')).toBeTruthy();
    expect(screen.getByText('0 results')).toBeTruthy();
    expect(container.querySelector('table')).toBeNull();
  });

  it("an empty list with no filters shows the page's own empty text", () => {
    render(
      <Table
        cols={scols}
        rows={[]}
        empty="No requests yet."
        id={id}
        server={server({ total: 0, page: 1, q: undefined, filters: [] })}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('No requests yet.');
  });

  it('server mode does not add the client-side row search (the server filters)', () => {
    const { container } = render(
      <Table cols={scols} rows={rows(10)} empty="x" id={id} server={server({ filters: [] })} />,
    );
    expect(container.querySelectorAll('input[type=search]')).toHaveLength(1); // the form's own `q`, not a second box
    expect(container.querySelector('form input[name=q]')).toBeTruthy();
  });

  it('search can be switched off', () => {
    render(
      <Table cols={scols} rows={rows(2)} empty="x" id={id} server={server({ search: false })} />,
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

describe('skeleton and helpers', () => {
  it('shows placeholder rows while loading, with a status for assistive technology', () => {
    const { container } = render(<Table cols={scols} rows={[]} empty="x" id={id} loading />);
    expect(container.querySelector('section[aria-busy=true]')).toBeTruthy();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(6);
    expect(container.querySelectorAll('thead th')).toHaveLength(3);
    expect(screen.getByText('Loading the list').className).toContain('sr-only');
  });

  it('TableSkeleton takes its own size', () => {
    const { container } = render(<TableSkeleton cols={2} rows={3} />);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(container.querySelectorAll('thead th')).toHaveLength(2);
  });

  it('hrefOf leaves out empty values and encodes the rest', () => {
    expect(hrefOf('/x', { a: 1, b: '', c: undefined, d: 'a b&c' })).toBe('/x?a=1&d=a+b%26c');
    expect(hrefOf('/x', {})).toBe('/x');
  });
});
