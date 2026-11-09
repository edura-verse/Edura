import Link from 'next/link';
import type { ReactNode } from 'react';
import { apiGet, requireSession } from '../../lib/session';
import { EduBackdrop } from '../edu-backdrop';
import { Icon } from '../icons';
import { SiteFooter } from '../site-shell';
import { Assistant } from './assistant';
import { CampusProvider } from './kit';
import { MfaPrompt } from './mfa-prompt';
import { Topbar } from './topbar';

interface Plan {
  status: string;
  trialEndsOn: string | null;
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession({ allowWithoutMfa: true });
  // Trial banner: shown to people who may see the subscription, from the real subscription record.
  const plan = session.permissions.includes('settings:read')
    ? await apiGet<Plan>('/billing')
    : null;
  const days =
    plan?.status === 'trial' && plan.trialEndsOn
      ? Math.max(
          0,
          Math.ceil((Date.parse(`${plan.trialEndsOn}T00:00:00Z`) - Date.now()) / 86_400_000),
        )
      : null;
  return (
    <div className="app">
      <EduBackdrop quiet />
      <Topbar
        permissions={session.permissions}
        roles={session.roles}
        name={session.displayName || 'Account'}
        institution={session.institutionName ?? session.institutionSlug ?? 'No institution'}
        campus={session.campus}
        campuses={session.campuses}
        canOrgLevel={session.canOrgLevel}
      />
      {days !== null && (
        <div className="trial-band">
          <span>
            <Icon name="cap" size={20} />
            <strong>Free trial:</strong> {days} day{days === 1 ? '' : 's'} remaining on your Edura
            trial.
          </span>
          <Link className="btn" href="/admin/subscription">
            Choose a plan
          </Link>
        </div>
      )}
      <main className="content">
        <CampusProvider
          campuses={session.orgLevel ? session.campuses : []}
          owner={session.roles.includes('owner')}
          current={session.campus?.name}
        >
          {children}
        </CampusProvider>
      </main>
      <SiteFooter compact />
      <Assistant />
      {session.mfaRequired && !session.mfaVerified && <MfaPrompt />}
    </div>
  );
}
