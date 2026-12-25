import { redirect } from 'next/navigation';
import { requireSession } from '../../lib/session';
import { AuthSide } from '../auth-side';
import { rgFonts } from '../register-fonts';
import { VerifyEmailForm } from './verify-email-form';
import '../register.css';

export const metadata = { title: 'Confirm your email' };

/**
 * Students and parents who sign in with a username confirm an email (spec 2026-12-15 §2.3). They may
 * put it off once, for 7 days. Figma "edura": the "Confirm email" frames beside the sign-in screens.
 */
export default async function VerifyEmailPage() {
  const session = await requireSession({ allowEmailVerification: true, allowWithoutMfa: true });
  if (!session.mustVerifyEmail && !session.emailDueAt) redirect('/dashboard');
  return (
    <div className={`rg ${rgFonts} rg-auth`}>
      <AuthSide />
      <main className="rg-auth-main">
        <VerifyEmailForm
          userId={session.userId}
          canDefer={session.canDeferEmail}
          overdue={session.mustVerifyEmail && !session.canDeferEmail}
        />
      </main>
    </div>
  );
}
