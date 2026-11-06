import type { ReactNode } from 'react';
import { requireSession } from '../../lib/session';
import { Icon, Logo } from '../icons';
import { LogoutButton } from '../logout-button';
import { Nav } from './nav';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  return (
    <div className="shell">
      <aside className="sidebar">
        <Logo />
        <Nav permissions={session.permissions} roles={session.roles} />
        <div className="account">
          <div className="account-org">
            <span className="avatar">
              <Icon name="building" size={18} />
            </span>
            <div>
              <span>Institution</span>
              <strong>{session.institutionSlug ?? 'None selected'}</strong>
            </div>
          </div>
          <LogoutButton />
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
