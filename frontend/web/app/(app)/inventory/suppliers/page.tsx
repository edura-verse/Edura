import { apiGet } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { Mail, PageHead, Pill, Table, Tel } from '../../ui';
import { inventoryPage } from '../guard';
import { InventoryTabs } from '../tabs';

export const metadata = { title: 'Suppliers' };

interface Supplier {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  archived: boolean;
  openPurchaseOrders: number;
}

export default async function Suppliers({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string }>;
}) {
  const s = await inventoryPage();
  const { archived } = await searchParams;
  const rows =
    (await apiGet<Supplier[]>(`/inventory/suppliers${archived === '1' ? '?archived=1' : ''}`)) ??
    [];
  return (
    <div className="stack">
      <PageHead
        title="Suppliers"
        sub="Who you buy from."
        actions={
          s.canManage ? (
            <ModalButton label="Add supplier" title="Add a supplier">
              <DataForm
                endpoint="/inventory/suppliers"
                submit="Add supplier"
                fields={[
                  { name: 'name', label: 'Name', required: true, maxLength: 120 },
                  { name: 'contactName', label: 'Contact person', maxLength: 100 },
                  { name: 'phone', label: 'Phone', type: 'tel', maxLength: 40 },
                  { name: 'email', label: 'Email', type: 'email', maxLength: 120 },
                  { name: 'address', label: 'Address', maxLength: 300 },
                  { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 500 },
                ]}
              />
            </ModalButton>
          ) : undefined
        }
      />
      <InventoryTabs current="/inventory/suppliers" />
      <p>
        <a
          className="pill-link"
          href={`/inventory/suppliers${archived === '1' ? '' : '?archived=1'}`}
        >
          {archived === '1' ? 'Only active' : 'Show archived'}
        </a>
      </p>
      <Table
        title="Suppliers"
        unit={['supplier', 'suppliers']}
        rows={rows}
        id={(r) => r.id}
        empty="No suppliers yet."
        cols={[
          {
            h: 'Supplier',
            r: (r) => (
              <span className="cell-stack">
                {r.name}
                <small>{[r.contactName, r.address].filter(Boolean).join(' · ')}</small>
              </span>
            ),
          },
          { h: 'Phone', r: (r) => (r.phone ? <Tel n={r.phone} /> : '—') },
          { h: 'Email', r: (r) => (r.email ? <Mail to={r.email} /> : '—') },
          { h: 'Open orders', r: (r) => r.openPurchaseOrders },
          {
            h: 'Status',
            r: (r) => (r.archived ? <Pill>Archived</Pill> : <Pill tone="ok">Active</Pill>),
          },
          ...(s.canManage
            ? [
                {
                  h: '',
                  right: true,
                  r: (r: Supplier) => (
                    <ActionButton
                      label={r.archived ? 'Restore' : 'Archive'}
                      endpoint={`/inventory/suppliers/${r.id}`}
                      method="PATCH"
                      body={{ archived: !r.archived }}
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
