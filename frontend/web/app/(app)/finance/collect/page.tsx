import { hintProps } from '../../../../lib/hints';
import { requirePermission } from '../../../../lib/session';

export const metadata = { title: 'Collect fee' };

/** The counter: the family reads out the voucher number, staff type it and record the payment. */
export default async function CollectPage({
  searchParams,
}: {
  searchParams: Promise<{ no?: string }>;
}) {
  await requirePermission('fees:manage');
  // Only set when the voucher page found nothing and sent the counter back here.
  const raw = ((await searchParams).no ?? '').trim();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Collect fee</h1>
        <p>Type the number printed on the family's voucher, then record what they paid.</p>
      </div>
      <form
        method="get"
        action="/finance/collect/voucher"
        className="inline-form form card card-body"
      >
        <label>
          Voucher number
          <input
            name="no"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={10}
            defaultValue={raw}
            placeholder="e.g. 100245"
            required
          />
        </label>
        <button type="submit" className="btn" {...hintProps('fees.collect.find')}>
          Find voucher
        </button>
      </form>

      {raw && (
        <p role="alert" className="alert">
          No voucher with number {raw}. Check the number on the family's copy.
        </p>
      )}
    </div>
  );
}
