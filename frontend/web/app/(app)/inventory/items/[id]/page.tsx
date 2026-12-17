import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pkr } from '../../../../../lib/format';
import { apiGet } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { opts, PageHead, Pill, Table } from '../../../ui';
import { inventoryPage } from '../../guard';
import { InventoryTabs } from '../../tabs';

export const metadata = { title: 'Item' };

interface Item {
  id: string;
  name: string;
  sku: string | null;
  kind: 'consumable' | 'asset';
  unit: string;
  categoryId: string | null;
  reorderLevel: number;
  unitCostMinor: number;
  usefulLifeMonths: number | null;
  salvageMinor: number;
  notes: string | null;
  archived: boolean;
  levels: { locationId: string; location: string; qty: number }[];
}

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await inventoryPage();
  const { id } = await params;
  const [item, cats] = await Promise.all([
    apiGet<Item>(`/inventory/items/${id}`),
    apiGet<{ id: string; name: string; archived: boolean }[]>('/inventory/categories'),
  ]);
  if (!item) notFound();
  return (
    <div className="stack">
      <PageHead
        title={item.name}
        sub={`${item.kind === 'asset' ? 'Asset' : 'Counted stock'}${item.sku ? ` · ${item.sku}` : ''}`}
        actions={
          s.canManage ? (
            <ActionButton
              label={item.archived ? 'Restore' : 'Archive'}
              endpoint={`/inventory/items/${id}`}
              method="PATCH"
              body={{ archived: !item.archived }}
              confirm={
                item.archived
                  ? undefined
                  : 'Archive this item? It stops appearing in pickers; its history stays.'
              }
            />
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/items" />
      {item.kind === 'consumable' && (
        <Table
          title="Stock by place"
          unit={['place', 'places']}
          rows={item.levels}
          id={(r) => r.locationId}
          empty="None in stock anywhere."
          cols={[
            { h: 'Place', r: (r) => r.location },
            {
              h: 'On hand',
              r: (r) => (
                <Pill tone={r.qty <= 0 ? 'danger' : r.qty <= item.reorderLevel ? 'warn' : 'ok'}>
                  {r.qty} {item.unit}
                </Pill>
              ),
            },
            {
              h: '',
              right: true,
              r: (r) => (
                <Link
                  className="btn small secondary"
                  href={`/inventory/reports?r=movements&itemId=${id}&locationId=${r.locationId}`}
                >
                  History
                </Link>
              ),
            },
          ]}
        />
      )}
      {item.kind === 'asset' && (
        <p>
          <Link href={`/inventory/assets?itemId=${id}`}>See the assets of this item →</Link>
        </p>
      )}
      <p className="muted">
        Usual cost {pkr(item.unitCostMinor)}
        {item.kind === 'asset' && item.usefulLifeMonths
          ? ` · depreciated over ${item.usefulLifeMonths} months, salvage ${pkr(item.salvageMinor)} (applies to assets received from now on)`
          : ''}
      </p>
      {s.canManage && (
        <>
          <h2>Edit</h2>
          <DataForm
            endpoint={`/inventory/items/${id}`}
            method="PATCH"
            submit="Save changes"
            reset={false}
            fields={[
              {
                name: 'name',
                label: 'Name',
                required: true,
                defaultValue: item.name,
                maxLength: 120,
              },
              {
                name: 'categoryId',
                label: 'Category',
                type: 'select',
                defaultValue: item.categoryId ?? '',
                options: opts(
                  (cats ?? []).filter((c) => !c.archived),
                  (c) => c.id,
                  (c) => c.name,
                ),
              },
              { name: 'sku', label: 'Code (SKU)', defaultValue: item.sku ?? '', maxLength: 40 },
              {
                name: 'unit',
                label: 'Unit',
                required: true,
                defaultValue: item.unit,
                maxLength: 20,
              },
              ...(item.kind === 'consumable'
                ? [
                    {
                      name: 'reorderLevel',
                      label: 'Reorder level',
                      type: 'number' as const,
                      min: 0,
                      defaultValue: item.reorderLevel,
                    },
                  ]
                : []),
              {
                name: 'unitCostMinor',
                label: 'Usual cost per unit (PKR)',
                type: 'number',
                money: true,
                min: 0,
                defaultValue: item.unitCostMinor / 100,
              },
              ...(item.kind === 'asset'
                ? [
                    {
                      name: 'usefulLifeMonths',
                      label: 'Useful life in months',
                      type: 'number' as const,
                      min: 1,
                      defaultValue: item.usefulLifeMonths ?? '',
                    },
                    {
                      name: 'salvageMinor',
                      label: 'Salvage value per asset (PKR)',
                      type: 'number' as const,
                      money: true,
                      min: 0,
                      defaultValue: item.salvageMinor / 100,
                    },
                  ]
                : []),
              {
                name: 'notes',
                label: 'Notes',
                type: 'textarea',
                defaultValue: item.notes ?? '',
                maxLength: 500,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
