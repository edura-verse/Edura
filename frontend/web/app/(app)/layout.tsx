import { adGapMs } from '@edura/ads/rules';
import { cookies } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { fmtDay, todayPk } from '../../lib/format';
import { apiGet, brandOf, hasFeature, requireSession } from '../../lib/session';
import { EduBackdrop } from '../edu-backdrop';
import { PageMotion } from '../motion-bits';
import { rgFonts } from '../register-fonts';
import { SiteFooter } from '../site-shell';
import { Assistant } from './assistant';
import { AttendancePrompt } from './attendance-prompt';
import { HintLayer } from './hint-layer';
import { CampusProvider } from './kit';
import { MfaPrompt } from './mfa-prompt';
import { PendingPaymentReminder } from './pending-payment-reminder';
import { PresencePing } from './presence-ping';
import { Topbar } from './topbar';
import { TrialBand } from './trial-band';
import { UiSounds } from './ui-sounds';
import './portal.css';

// Signed-in screens are private to each school: never index them.
export const metadata = { robots: { index: false, follow: false } };

interface Plan {
  status: string;
  trialEndsOn: string | null;
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  // The layout only draws the frame; each page enforces the first-run steps for itself (a layout
  // does not run again on client navigation), so it must not redirect from the pages that do them.
  const session = await requireSession({
    allowWithoutMfa: true,
    allowTwoStepSetup: true,
    allowBranding: true,
  });
  // Trial banner: shown to people who may see the subscription, from the real subscription record.
  const plan = session.permissions.includes('settings:read')
    ? await apiGet<Plan>('/billing')
    : null;
  const hiddenToday = (await cookies()).get('edura_trial_hidden')?.value === todayPk();
  const days =
    !hiddenToday && plan?.status === 'trial' && plan.trialEndsOn
      ? Math.max(
          0,
          Math.ceil((Date.parse(`${plan.trialEndsOn}T00:00:00Z`) - Date.now()) / 86_400_000),
        )
      : null;
  // Sponsored ads (Basic, Standard): the smart link is a server setting; empty turns ads off.
  const adLink = process.env.ADSTERRA_SMART_LINK ?? '';
  const adGap = adGapMs(session.plan);
  const ad =
    adLink.startsWith('https://') && adGap !== null ? { link: adLink, gapMs: adGap } : null;
  return (
    // `rgp`: the "Register" look of the portal (Figma "edura" pages 03-06); portal.css.
    <div className={`app rgp ${rgFonts}`}>
      <EduBackdrop quiet />
      <PageMotion />
      <UiSounds />
      <HintLayer />
      <Topbar
        permissions={session.permissions}
        roles={session.roles}
        features={session.plan?.features ?? []}
        name={session.displayName || 'Account'}
        institution={session.institutionName ?? session.institutionSlug ?? 'No institution'}
        campus={session.campus}
        campuses={session.campuses}
        canOrgLevel={session.canOrgLevel}
        institutionId={session.institutionId}
        institutes={session.institutes ?? []}
        brand={brandOf(session) ?? null}
        ad={ad}
      />
      {days !== null && <TrialBand days={days} />}
      {/* Put off with "Do this later": a reminder until the email is confirmed (Figma T36). */}
      {session.emailDueAt && !session.mustVerifyEmail && (
        <div className="trial-band">
          <span>Confirm your email by {fmtDay(session.emailDueAt)} to keep using your portal.</span>
          <Link className="btn" href="/verify-email">
            Confirm email
          </Link>
        </div>
      )}
      <main className="content">
        <CampusProvider
          campuses={session.orgLevel ? session.campuses : []}
          owner={session.roles.some((r) => r === 'owner' || r === 'institute_admin')}
          current={session.campus?.name}
        >
          {children}
        </CampusProvider>
      </main>
      <SiteFooter compact />
      <Assistant />
      {session.mfaRequired && !session.mfaVerified ? (
        <MfaPrompt forced={session.roles.includes('owner')} />
      ) : (
        <>
          {session.roles.some((r) => r !== 'student' && r !== 'guardian') &&
            hasFeature(session, 'staff_attendance') && <AttendancePrompt />}
          {session.roles.includes('student') && hasFeature(session, 'phone_alerts') && (
            <PresencePing />
          )}
          {session.roles.some(
            (r) => r === 'owner' || r === 'institute_admin' || r === 'campus_admin',
          ) && <PendingPaymentReminder school={session.institutionName} />}
        </>
      )}
    </div>
  );
}
