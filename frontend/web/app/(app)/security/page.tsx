import Link from 'next/link';
import { BRANDING_PATH, firstRunStep } from '../../../lib/first-run';
import { requireSession } from '../../../lib/session';
import { MfaSetup } from './mfa-setup';

export const metadata = { title: 'Security' };

export default async function SecurityPage() {
  // The one page a new owner is held on until two-step verification is on (lib/first-run.ts).
  const session = await requireSession({
    allowWithoutMfa: true,
    allowTwoStepSetup: true,
    allowBranding: true,
  });
  const first = firstRunStep(session) === 'two-step';
  // After two-step verification a new owner goes on to choose the branding.
  const next = session.mustSetBranding ? BRANDING_PATH : undefined;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Security</h1>
        <p>
          {first
            ? 'Set up your owner sign-in. There is no “later” for this one.'
            : 'Protect your account with a one-time code from an authenticator app.'}
        </p>
      </div>
      {first && (
        <p className="notice brand-note">
          <b className="brand-kicker">Step 1 of 2</b>
          Turn on two-step sign-in first. Your portal opens as soon as it is on, and then you choose
          your branding.
        </p>
      )}
      <MfaSetup enabled={session.mfaVerified} next={next} />
      {session.mfaVerified && next && (
        <p>
          <Link className="btn" href={next}>
            Continue to branding
          </Link>
        </p>
      )}
    </div>
  );
}
