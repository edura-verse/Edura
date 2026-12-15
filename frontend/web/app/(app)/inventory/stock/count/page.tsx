import { apiGet } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { pickItems, places } from '../../data';
import { inventoryPage, type Paged } from '../../guard';
import { LinesForm } from '../../lines-form';
import { InventoryTabs } from '../../tabs';

export const metadata = { title: 'Count Stock' };

export default async function CountStock({
  searchParams,
}: {
  searchParams: Promise<{ locationId?: string }>;
}) {
  await inventoryPage(true);
  const { locationId } = await searchParams;
  const locs = await places();
  const chosen = locs.find((l) => l.id === locationId);
  const levels = chosen
    ? await apiGet<Paged<{ itemId: string; item: string; unit: string; qty: number }>>(
        `/inventory/stock?locationId=${chosen.id}&pageSize=200`,
      )
    : null;
  const items = chosen ? await pickItems('consumable') : [];
  return (
    <div className="stack">
      <PageHead
        title="Count Stock"
        sub="Count what is on the shelf. Only the differences are booked, as count adjustments."
      />
      <InventoryTabs current="/inventory/stock" />
      <form method="get" className="inline-form form card card-body">
        <label>
          Place
          <select name="locationId" defaultValue={locationId ?? ''} required>
            <option value="" disabled>
              Choose a place
            </option>
            {locs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Start counting
        </button>
      </form>
      {chosen && levels && (
        <LinesForm
          endpoint="/inventory/stock-counts"
          idempotent
          skipBlank
          extra={{ locationId: chosen.id }}
          head={[
            { name: 'note', label: 'Note', maxLength: 300, placeholder: 'e.g. End of term count' },
          ]}
          cols={[
            {
              name: 'itemId',
              label: 'Item',
              type: 'select',
              options: items.map((i) => ({ value: i.id, label: i.name })),
            },
            { name: 'countedQty', label: 'Counted', type: 'number', min: 0 },
          ]}
          initial={levels.rows.map((r) => ({
            label: r.item,
            hint: `System: ${r.qty} ${r.unit}`,
            fixed: { itemId: r.itemId },
            values: { countedQty: '' },
          }))}
          submit="Book the count"
          addLabel="Count another item"
          done="Count booked. The differences are in the movements list."
          emptyError="Enter the counted quantity for at least one item. Leave blank what you did not count."
        />
      )}
    </div>
  );
}
