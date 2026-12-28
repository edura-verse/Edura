import { redirect } from 'next/navigation';

/** The step is a pop-up on the dashboard now (app/(app)/contact-prompt.tsx). Old links land there. */
export default function VerifyEmailPage() {
  redirect('/dashboard?contact=1');
}
