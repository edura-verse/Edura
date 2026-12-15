import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  containsPattern,
  envelope,
  type ListSpec,
  limitOffset,
  orderBy,
  parseList,
} from './list-query.js';

const spec: ListSpec = {
  sorts: { createdAt: 't.created_at', name: 't.name' },
  defaultSort: '-createdAt',
  tiebreak: 't.id',
  filters: { status: z.enum(['open', 'closed']).optional() },
};

describe('parseList', () => {
  it('has sensible defaults', () => {
    const p = parseList({}, spec);
    expect(p).toMatchObject({
      page: 1,
      pageSize: 25,
      offset: 0,
      limit: 25,
      sort: [{ key: 'createdAt', dir: 'desc' }],
    });
    expect(p.q).toBeUndefined();
    expect(p.format).toBeUndefined();
  });

  it('reads page, size, multi-key sort, search and filters', () => {
    const p = parseList(
      {
        page: '3',
        pageSize: '10',
        sort: 'name,-createdAt',
        q: '  ali ',
        status: 'open',
        extra: 'ignored',
      },
      spec,
    );
    expect(p).toMatchObject({
      page: 3,
      pageSize: 10,
      offset: 20,
      limit: 10,
      q: 'ali',
      filters: { status: 'open' },
    });
    expect(p.sort).toEqual([
      { key: 'name', dir: 'asc' },
      { key: 'createdAt', dir: 'desc' },
    ]);
  });

  it('rejects what it does not know instead of guessing', () => {
    for (const bad of [
      { sort: 'password' },
      { sort: 'constructor' },
      { sort: '-name,createdAt,name,name' },
      { page: '0' },
      { pageSize: '101' },
      { page: 'x' },
      { status: 'weird' },
      { format: 'pdf' },
    ])
      expect(() => parseList(bad, spec), JSON.stringify(bad)).toThrow();
  });

  it('turns an export into page 1 with the export ceiling', () => {
    const p = parseList({ format: 'csv', page: '7', pageSize: '5' }, { ...spec, exportMax: 500 });
    expect(p).toMatchObject({ format: 'csv', page: 1, offset: 0, limit: 500 });
  });

  it('builds order by from code constants only, ending in the tiebreak', () => {
    const p = parseList({ sort: 'name,-createdAt' }, spec);
    expect(JSON.stringify(orderBy(p, spec))).toContain('t.name asc, t.created_at desc, t.id');
    expect(limitOffset(parseList({ page: '2', pageSize: '5' }, spec))).toBeTruthy();
  });

  it('escapes LIKE wildcards typed by a person', () => {
    expect(containsPattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('wraps a page in the standard envelope', () => {
    const p = parseList({ page: '2', pageSize: '10' }, spec);
    expect(envelope([1, 2], 31, p)).toEqual({
      items: [1, 2],
      page: 2,
      pageSize: 10,
      total: 31,
      totalPages: 4,
    });
    expect(envelope([], 0, p).totalPages).toBe(1);
  });
});
