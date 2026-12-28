import Link from 'next/link';
import { pkr } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { opts, PageHead, Pill, Table } from '../../ui';
import { inventoryPage, PAGE_SIZE, type Paged, qs } from '../guard';
import { InventoryTabs, Pager } from '../tabs';

export const metadata = { title: 'Item Catalog' };

interface Item {
  id: string;
  name: string;
  sku: string | null;
  kind: 'consumable' | 'asset';
  unit: string;
  category: string | null;
  reorderLevel: number;
  unitCostMinor: number;
  archived: boolean;
  onHand: number;
  low: boolean;
}

export default async function Items({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    kind?: string;
    categoryId?: string;
    page?: string;
    archived?: string;
  }>;
}) {
  const s = await inventoryPage();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const [list, cats] = await Promise.all([
    apiGet<Paged<Item>>(
      `/inventory/items${qs({ q: sp.q, kind: sp.kind, categoryId: sp.categoryId, archived: sp.archived, page, pageSize: PAGE_SIZE })}`,
    ),
    apiGet<{ id: string; name: string; archived: boolean }[]>('/inventory/categories'),
  ]);
  const categories = (cats ?? []).filter((c) => !c.archived);
  return (
    <div className="stack">
      <PageHead
        title="Item Catalog"
        sub="Everything the institute keeps or buys. Counted items (paper, markers) are stocked by quantity; assets (laptops, projectors) get a tag each."
        actions={
          s.canManage ? (
            <ModalButton label="Add item" title="Add an item">
              <DataForm
                endpoint="/inventory/items"
                submit="Add item"
                fields={[
                  { name: 'name', label: 'Name', required: true, maxLength: 120 },
                  {
                    name: 'kind',
                    label: 'Kind',
                    type: 'select',
                    required: true,
                    defaultValue: 'consumable',
                    options: [
                      { value: 'consumable', label: 'Counted stock (paper, markers…)' },
                      { value: 'asset', label: 'Asset with a tag (laptop, projector…)' },
                    ],
                  },
                  {
                    name: 'categoryId',
                    label: 'Category',
                    type: 'select',
                    options: opts(
                      categories,
                      (c) => c.id,
                      (c) => c.name,
                    ),
                  },
                  { name: 'sku', label: 'Code (SKU)', maxLength: 40 },
                  {
                    name: 'unit',
                    label: 'Unit',
                    defaultValue: 'pcs',
                    maxLength: 20,
                    hint: 'pcs, ream, box, litre…',
                  },
                  {
                    name: 'reorderLevel',
                    label: 'Reorder level',
                    type: 'number',
                    min: 0,
                    defaultValue: 0,
                    hint: 'You are told when stock reaches this. 0 = never.',
                  },
                  {
                    name: 'unitCostMinor',
                    label: 'Usual cost per unit (PKR)',
                    type: 'number',
                    money: true,
                    min: 0,
                    hint: 'A starting price; real costs come from what you receive.',
                  },
                  {
                    name: 'usefulLifeMonths',
                    label: 'Useful life in months (assets)',
                    type: 'number',
                    min: 1,
                    hint: 'For depreciation reports.',
                  },
                  {
                    name: 'salvageMinor',
                    label: 'Salvage value per asset (PKR)',
                    type: 'number',
                    money: true,
                    min: 0,
                  },
                  { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 500 },
                ]}
              />
            </ModalButton>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/items" />
      <form method="get" className="inline-form form card card-body">
        <label>
          Search
          <input name="q" defaultValue={sp.q} placeholder="Name or code" />
        </label>
        <label>
          Kind
          <select name="kind" defaultValue={sp.kind ?? ''}>
            <option value="">All</option>
            <option value="consumable">Counted stock</option>
            <option value="asset">Assets</option>
          </select>
        </label>
        <label>
          Category
          <select name="categoryId" defaultValue={sp.categoryId ?? ''}>
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            className="switch"
            type="checkbox"
            name="archived"
            value="1"
            defaultChecked={sp.archived === '1'}
          />
          <span>Show archived</span>
        </label>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      {list ? (
        <>
          <Table
            title="Items"
            rows={list.rows}
            id={(r) => r.id}
            empty="No items yet. Add the first one."
            cols={[
              {
                h: 'Item',
                r: (r) => (
                  <Link href={`/inventory/items/${r.id}`}>
                    <span className="cell-stack">
                      {r.name}
                      <small>{[r.sku, r.category].filter(Boolean).join(' · ')}</small>
                    </span>
                  </Link>
                ),
              },
              { h: 'Kind', r: (r) => (r.kind === 'asset' ? 'Asset' : 'Counted') },
              {
                h: 'On hand',
                r: (r) => (
                  <Pill tone={r.low ? 'warn' : undefined}>
                    {r.onHand} {r.kind === 'asset' ? 'assets' : r.unit}
                    {r.low ? ' · low' : ''}
                  </Pill>
                ),
              },
              {
                h: 'Reorder at',
                r: (r) => (r.kind === 'asset' || !r.reorderLevel ? '—' : r.reorderLevel),
              },
              { h: 'Usual cost', r: (r) => pkr(r.unitCostMinor) },
              {
                h: 'Status',
                r: (r) => (r.archived ? <Pill>Archived</Pill> : <Pill tone="ok">Active</Pill>),
              },
            ]}
          />
          <Pager
            base="/inventory/items"
            page={page}
            total={list.total}
            size={PAGE_SIZE}
            params={{ q: sp.q, kind: sp.kind, categoryId: sp.categoryId, archived: sp.archived }}
          />
        </>
      ) : (
        <p className="alert" role="alert">
          The catalog could not be loaded. Please try again.
        </p>
      )}
    </div>
  );
}
