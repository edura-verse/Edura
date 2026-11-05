import type { ReactNode } from 'react';
import { requireSession } from '../../lib/session';
import { LogoutButton } from '../logout-button';
import { Nav } from './nav';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  return (
    <div className="shell">
      <aside className="sidebar">
        <span className="wordmark">Edura</span>
        <Nav />
        <div className="account">
          <div>
            <span>Institution</span>
            <strong>{session.institutionSlug ?? 'None selected'}</strong>
          </div>
          <LogoutButton />
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
