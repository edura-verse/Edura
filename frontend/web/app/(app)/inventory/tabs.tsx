import Link from 'next/link';

const TABS = [
  ['/inventory', 'Overview'],
  ['/inventory/items', 'Item Catalog'],
  ['/inventory/stock', 'Stock Levels'],
  ['/inventory/move', 'Issue / Transfer'],
  ['/inventory/receive', 'Receive Stock'],
  ['/inventory/purchase-orders', 'Purchase Orders'],
  ['/inventory/suppliers', 'Suppliers'],
  ['/inventory/assets', 'Asset Register'],
  ['/inventory/labels', 'Labels'],
  ['/inventory/write-offs', 'Write-offs'],
  ['/inventory/reports', 'Reports'],
  ['/inventory/settings', 'Settings'],
] as const;

/** The sub-menu shared by every Inventory page. */
export function InventoryTabs({ current }: { current: string }) {
  return (
    <nav className="row" aria-label="Inventory">
      {TABS.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? 'true' : undefined}
          className="pill-link"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** Previous / next links for a paged list (the page number travels in ?page=). */
export function Pager({
  base,
  page,
  total,
  size,
  params,
}: {
  base: string;
  page: number;
  total: number;
  size: number;
  params: Record<string, string | undefined>;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set('page', String(p));
    return `${base}?${q}`;
  };
  return (
    <p className="row pager">
      {page > 1 ? (
        <Link className="btn small secondary" href={href(page - 1)}>
          Previous
        </Link>
      ) : null}
      <span className="muted">
        Page {page} of {pages} · {total} in all
      </span>
      {page < pages ? (
        <Link className="btn small secondary" href={href(page + 1)}>
          Next
        </Link>
      ) : null}
    </p>
  );
}
