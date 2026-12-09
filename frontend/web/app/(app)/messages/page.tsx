import { apiGet, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { LiveRefresh } from '../live-refresh';
import { KEPT, type ThreadRow, withTimes } from './bits';
import s from './messages.module.css';
import { Shell } from './shell';

export const metadata = { title: 'Messages' };

export default async function MessagesPage() {
  await requireSession();
  const threads = (await apiGet<ThreadRow[]>('/messages/threads')) ?? [];
  return (
    <>
      <LiveRefresh seconds={15} />
      <Shell threads={withTimes(threads)}>
        <div className={s.welcome}>
          <span className={s.welcomeIcon}>
            <Icon name="chat" size={36} />
          </span>
          <h2>Edura Messages</h2>
          <p>
            Private messages between you and the teachers, parents and staff you work with. Choose a
            chat, or start one with <b>New message</b>.
          </p>
          <small>
            <Icon name="lock" size={12} /> {KEPT}
          </small>
        </div>
      </Shell>
    </>
  );
}
