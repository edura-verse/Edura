import { requireSession } from '../../../../lib/session';
import { ChangePasswordForm } from '../../../change-password/change-password-form';
import { PageHead } from '../../ui';

export const metadata = { title: 'Change password' };

export default async function ChangePasswordPage() {
  await requireSession({ allowWithoutMfa: true });
  return (
    <div className="stack narrow">
      <PageHead
        title="Change password"
        sub="Your other devices are signed out once the new password is saved."
      />
      <section className="card card-body">
        <ChangePasswordForm voluntary />
      </section>
    </div>
  );
}
