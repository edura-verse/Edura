import { headers } from 'next/headers';
import { schoolOrigin } from '../../../../../lib/school-host';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { SettingsShell } from '../settings-shell';
import { BrandingForm } from './branding-form';
import { DomainPanel, type DomainView } from './domain-panel';

export const metadata = { title: 'Branding' };

interface Settings {
  legalName: string;
  slug: string;
  displayName: string | null;
  brandColor: string | null;
  hasLogo: boolean;
  brandingPending: boolean;
}

/**
 * Figma T33 (first sign-in of a new owner) and O23 (saved). The owner chooses the name, logo and
 * colour that everyone sees (staff, teachers, students, parents), and finds the organization's own
 * web address, where the proxy takes them by itself. A new owner is held here until it is saved
 * (lib/first-run.ts). Below it, Figma T35: an own domain the organization has already added; Edura
 * does not ask anyone to add one.
 */
export default async function BrandingPage() {
  const s = await requirePermission('settings:read', { allowBranding: true });
  const x = await apiGet<Settings>('/settings');
  if (!x) return <p className="empty-state card">Branding is unavailable.</p>;
  const name = x.displayName?.trim() || x.legalName;
  const address = schoolOrigin(x.slug, (await headers()).get('host'));
  // A new owner is held on the first look until it is saved; an own domain can wait until later.
  const domain = s.mustSetBranding ? null : await apiGet<DomainView>('/settings/domain');
  return (
    <div className="stack">
      <PageHead
        title="Settings"
        sub={`How ${name} looks to you, your teachers, students and parents.`}
      />
      <SettingsShell active="branding" locked={s.mustSetBranding}>
        <BrandingForm
          firstRun={s.mustSetBranding}
          manage={can(s, 'settings:manage')}
          code={x.slug}
          legalName={x.legalName}
          savedName={x.displayName ?? ''}
          savedColor={x.brandColor}
          hasLogo={x.hasLogo}
          version={s.brandVersion}
          address={address}
        />
        {domain && domain.state !== 'none' && (
          <DomainPanel initial={domain} manage={can(s, 'settings:manage')} edura={address} />
        )}
      </SettingsShell>
    </div>
  );
}
