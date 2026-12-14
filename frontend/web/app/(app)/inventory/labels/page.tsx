import { headers } from 'next/headers';
import QRCode from 'qrcode';
import { apiGet } from '../../../../lib/session';
import { PageHead } from '../../ui';
import { inventoryPage } from '../guard';
import { InventoryTabs } from '../tabs';
import { PrintButton } from './print-button';

export const metadata = { title: 'Asset Labels' };

interface L {
  id: string;
  tagNo: string;
  item: string;
  location: string | null;
  serialNo: string | null;
}

/** What a label's QR holds: a web address ending in the tag. Same text the backend's scan endpoint understands. */
const qrText = (origin: string, tag: string) =>
  `${origin.replace(/\/+$/, '')}/inventory/assets/tag/${encodeURIComponent(tag)}`;

export default async function Labels({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string; picked?: string }>;
}) {
  const s = await inventoryPage();
  const { ids } = await searchParams;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost';
  const proto =
    h.get('x-forwarded-proto') ??
    (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  const origin = `${proto}://${host}`;
  const labels =
    (await apiGet<L[]>(
      `/inventory/assets/labels${ids ? `?ids=${encodeURIComponent(ids)}` : ''}`,
    )) ?? [];
  const codes = await Promise.all(
    labels.map((l) =>
      QRCode.toString(qrText(origin, l.tagNo), {
        type: 'svg',
        margin: 0,
        errorCorrectionLevel: 'M',
      }),
    ),
  );
  return (
    <div className="stack">
      <div className="no-print stack">
        <PageHead
          title="Asset Labels"
          sub={
            ids
              ? 'The chosen labels, ready to print on A4.'
              : 'A sheet of labels for every asset in use (up to 500). Open one asset to print just its label.'
          }
          actions={<PrintButton />}
        />
        <InventoryTabs current="/inventory/labels" />
        <p className="muted">
          Print at 100% (not “fit to page”) on plain A4 or sticker paper. Scan a label with any
          phone camera: it opens the asset
          {s.canManage ? ', where you can assign or return it' : ''}.
        </p>
      </div>
      {labels.length === 0 ? (
        <p className="empty-state card">No assets to label yet.</p>
      ) : (
        <ul className="label-sheet" aria-label="Asset labels">
          {labels.map((l, i) => (
            <li className="asset-label" key={l.id}>
              {/* biome-ignore lint/performance/noImgElement: a data: image for printing, nothing to optimise */}
              <img className="asset-label-qr" src={codes[i]} alt={`QR code for ${l.tagNo}`} />
              <div className="asset-label-text">
                <strong>{l.tagNo}</strong>
                <span>{l.item}</span>
                {l.serialNo && <small>SN {l.serialNo}</small>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <style>{`
        .label-sheet { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, 62mm); gap: 4mm 3mm; justify-content: start; }
        .asset-label { display: flex; align-items: center; gap: 3mm; width: 62mm; height: 32mm; padding: 3mm; box-sizing: border-box;
          border: 1px dashed var(--border); border-radius: 2mm; background: #fff; color: #000; break-inside: avoid; overflow: hidden; }
        .asset-label-qr { width: 24mm; height: 24mm; flex: none; }
                .asset-label-text { display: flex; flex-direction: column; gap: 1mm; min-width: 0; font-size: 9pt; line-height: 1.2; }
        .asset-label-text strong { font-size: 11pt; letter-spacing: .02em; }
        .asset-label-text span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
        @media print {
          @page { size: A4; margin: 10mm; }
          .asset-label { border: 1px solid #999; }
        }
      `}</style>
    </div>
  );
}
