import Link from 'next/link';
import { fmtDate, fmtDateTime, pkr, todayPk } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { PageHead, Pill, Table } from '../../ui';
import { places } from '../data';
import { inventoryPage, PAGE_SIZE, type Paged, qs } from '../guard';
import { ASSET_LABEL } from '../po-labels';
import { InventoryTabs, Pager } from '../tabs';

export const metadata = { title: 'Inventory Reports' };

const REPORTS = [
  ['valuation', 'Stock value'],
  ['movements', 'Movements'],
  ['low', 'Low stock'],
  ['depreciation', 'Depreciation'],
] as const;
const KIND: Record<string, string> = {
  receipt: 'Received',
  issue: 'Issued',
  transfer_out: 'Moved out',
  transfer_in: 'Moved in',
  adjustment: 'Count adjustment',
  write_off: 'Written off',
};

type Sp = {
  r?: string;
  locationId?: string;
  itemId?: string;
  kind?: string;
  from?: string;
  to?: string;
  asOf?: string;
  page?: string;
};

export default async function Reports({ searchParams }: { searchParams: Promise<Sp> }) {
  await inventoryPage();
  const sp = await searchParams;
  const r = REPORTS.find(([k]) => k === sp.r)?.[0] ?? 'valuation';
  return (
    <div className="stack">
      <PageHead
        title="Inventory Reports"
        sub="Worked out from the movements and the asset register when you open them."
      />
      <InventoryTabs current="/inventory/reports" />
      <p className="row">
        {REPORTS.map(([k, l]) => (
          <Link
            key={k}
            className="pill-link"
            href={`?r=${k}`}
            aria-current={k === r ? 'true' : undefined}
          >
            {l}
          </Link>
        ))}
      </p>
      {r === 'valuation' && <Valuation sp={sp} />}
      {r === 'movements' && <Movements sp={sp} />}
      {r === 'low' && <Low />}
      {r === 'depreciation' && <Depreciation sp={sp} />}
    </div>
  );
}

const Export = ({ path, q }: { path: string; q: string }) => (
  <p>
    <a className="btn secondary" href={`/api/inventory/reports/${path}/export${q}`}>
      Download CSV
    </a>
  </p>
);

async function Valuation({ sp }: { sp: Sp }) {
  const [v, locs] = await Promise.all([
    apiGet<{
      rows: {
        itemId: string;
        item: string;
        category: string | null;
        unit: string;
        qty: number;
        unitCostMinor: number;
        valueMinor: number;
      }[];
      totalMinor: number;
    }>(`/inventory/reports/valuation${qs({ locationId: sp.locationId })}`),
    places(),
  ]);
  return (
    <>
      <form method="get" className="inline-form form card card-body">
        <input type="hidden" name="r" value="valuation" />
        <label>
          Place
          <select name="locationId" defaultValue={sp.locationId ?? ''}>
            <option value="">All places</option>
            {locs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Show
        </button>
      </form>
      <p className="muted">
        Counted stock at the average of what each item cost when it was received. Assets are in the
        Depreciation report.
      </p>
      {v ? (
        <>
          <Table
            rows={v.rows}
            id={(x) => x.itemId}
            empty="No stock to value."
            cols={[
              { h: 'Item', r: (x) => x.item },
              { h: 'Category', r: (x) => x.category ?? '—' },
              { h: 'On hand', r: (x) => `${x.qty} ${x.unit}` },
              { h: 'Average cost', r: (x) => pkr(x.unitCostMinor) },
              { h: 'Value', r: (x) => pkr(x.valueMinor) },
            ]}
          />
          <p>
            <strong>Total {pkr(v.totalMinor)}</strong>
          </p>
          <Export path="valuation" q={qs({ locationId: sp.locationId })} />
        </>
      ) : (
        <p className="alert" role="alert">
          The report could not be loaded.
        </p>
      )}
    </>
  );
}

async function Movements({ sp }: { sp: Sp }) {
  const page = Math.max(1, Number(sp.page) || 1);
  const [m, locs] = await Promise.all([
    apiGet<
      Paged<{
        id: string;
        kind: string;
        item: string;
        location: string;
        qtyDelta: number;
        unitCostMinor: number;
        note: string | null;
        by: string;
        at: string;
      }>
    >(
      `/inventory/movements${qs({ itemId: sp.itemId, locationId: sp.locationId, kind: sp.kind, from: sp.from, to: sp.to, page, pageSize: PAGE_SIZE })}`,
    ),
    places(),
  ]);
  const f = {
    r: 'movements',
    itemId: sp.itemId,
    locationId: sp.locationId,
    kind: sp.kind,
    from: sp.from,
    to: sp.to,
  };
  return (
    <>
      <form method="get" className="inline-form form card card-body">
        <input type="hidden" name="r" value="movements" />
        {sp.itemId && <input type="hidden" name="itemId" value={sp.itemId} />}
        <label>
          Type
          <select name="kind" defaultValue={sp.kind ?? ''}>
            <option value="">All</option>
            {Object.entries(KIND).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Place
          <select name="locationId" defaultValue={sp.locationId ?? ''}>
            <option value="">All places</option>
            {locs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <DateInput name="from" defaultValue={sp.from} />
        </label>
        <label>
          To
          <DateInput name="to" defaultValue={sp.to} />
        </label>
        <button className="btn" type="submit">
          Show
        </button>
      </form>
      {m ? (
        <>
          <Table
            rows={m.rows}
            id={(x) => x.id}
            empty="No movements match."
            cols={[
              { h: 'When', r: (x) => fmtDateTime(x.at) },
              { h: 'Type', r: (x) => KIND[x.kind] ?? x.kind },
              { h: 'Item', r: (x) => x.item },
              { h: 'Place', r: (x) => x.location },
              {
                h: 'Change',
                r: (x) => (
                  <Pill tone={x.qtyDelta > 0 ? 'ok' : undefined}>
                    {x.qtyDelta > 0 ? `+${x.qtyDelta}` : x.qtyDelta}
                  </Pill>
                ),
              },
              { h: 'Cost each', r: (x) => pkr(x.unitCostMinor) },
              { h: 'By', r: (x) => x.by },
              { h: 'Note', r: (x) => x.note ?? '' },
            ]}
          />
          <Pager
            base="/inventory/reports"
            page={page}
            total={m.total}
            size={PAGE_SIZE}
            params={f}
          />
          <Export
            path="movements"
            q={qs({
              itemId: sp.itemId,
              locationId: sp.locationId,
              kind: sp.kind,
              from: sp.from,
              to: sp.to,
            })}
          />
        </>
      ) : (
        <p className="alert" role="alert">
          The report could not be loaded.
        </p>
      )}
    </>
  );
}

async function Low() {
  const rows = await apiGet<
    {
      itemId: string;
      item: string;
      unit: string;
      onHand: number;
      reorderLevel: number;
      shortfall: number;
    }[]
  >('/inventory/reports/low-stock');
  return (
    <>
      {rows ? (
        <Table
          rows={rows}
          id={(x) => x.itemId}
          empty="Nothing is at or below its reorder level."
          cols={[
            { h: 'Item', r: (x) => <Link href={`/inventory/items/${x.itemId}`}>{x.item}</Link> },
            {
              h: 'On hand',
              r: (x) => (
                <Pill tone={x.onHand <= 0 ? 'danger' : 'warn'}>
                  {x.onHand} {x.unit}
                </Pill>
              ),
            },
            { h: 'Reorder level', r: (x) => x.reorderLevel },
            { h: 'Short by', r: (x) => x.shortfall },
          ]}
        />
      ) : (
        <p className="alert" role="alert">
          The report could not be loaded.
        </p>
      )}
      <Export path="low-stock" q="" />
    </>
  );
}

async function Depreciation({ sp }: { sp: Sp }) {
  const asOf = sp.asOf || todayPk();
  const d = await apiGet<{
    asOf: string;
    rows: {
      assetId: string;
      tagNo: string;
      item: string;
      status: string;
      purchaseDate: string;
      costMinor: number;
      monthsUsed: number;
      usefulLifeMonths: number | null;
      accumulatedMinor: number;
      bookValueMinor: number;
    }[];
    totals: { costMinor: number; accumulatedMinor: number; bookValueMinor: number };
  }>(`/inventory/reports/depreciation${qs({ asOf })}`);
  return (
    <>
      <form method="get" className="inline-form form card card-body">
        <input type="hidden" name="r" value="depreciation" />
        <label>
          As of
          <DateInput name="asOf" defaultValue={asOf} />
        </label>
        <button className="btn" type="submit">
          Show
        </button>
      </form>
      <p className="muted">
        Straight line over each item’s useful life, in whole months, down to its salvage value.
        Worked out now, never stored.
      </p>
      {d ? (
        <>
          <Table
            rows={d.rows}
            id={(x) => x.assetId}
            empty="No assets."
            cols={[
              {
                h: 'Tag',
                r: (x) => <Link href={`/inventory/assets/${x.assetId}`}>{x.tagNo}</Link>,
              },
              { h: 'Item', r: (x) => x.item },
              { h: 'Status', r: (x) => ASSET_LABEL[x.status] ?? x.status },
              { h: 'Bought', r: (x) => fmtDate(x.purchaseDate) },
              { h: 'Cost', r: (x) => pkr(x.costMinor) },
              {
                h: 'Months',
                r: (x) => (x.usefulLifeMonths ? `${x.monthsUsed} of ${x.usefulLifeMonths}` : '—'),
              },
              { h: 'Written down', r: (x) => pkr(x.accumulatedMinor) },
              { h: 'Book value', r: (x) => pkr(x.bookValueMinor) },
            ]}
          />
          <p>
            <strong>
              Assets in use: cost {pkr(d.totals.costMinor)}, written down{' '}
              {pkr(d.totals.accumulatedMinor)}, book value {pkr(d.totals.bookValueMinor)}
            </strong>
          </p>
          <Export path="depreciation" q={qs({ asOf })} />
        </>
      ) : (
        <p className="alert" role="alert">
          The report could not be loaded.
        </p>
      )}
    </>
  );
}
