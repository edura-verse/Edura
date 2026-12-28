import { redirect } from 'next/navigation';
import { PORTAL_PATH, portalGet } from '../../../../lib/portal';
import { SettingsForm } from './settings-form';

export const metadata = { title: 'Payment settings · Edura internal' };

export default async function PortalSettings() {
  const s = await portalGet<{
    paymentContact: string | null;
    paymentInstructions: string | null;
    paymentQr: string | null;
    updatedBy: string | null;
  }>('/settings');
  if (!s) redirect(`/${PORTAL_PATH}`);
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Payment settings</h1>
        <p>
          Shown to an organization's super admin on their quote once it is with you, and on a plan
          upgrade they have asked for: the QR code to pay, your number, and what to send.
        </p>
      </div>
      <SettingsForm slug={PORTAL_PATH} initial={s} />
    </div>
  );
}
