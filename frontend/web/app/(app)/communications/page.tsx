import Link from 'next/link';
import { fmtDate } from '../../../lib/format';
import { apiClasses, apiGet, can, hasFeature, requirePermission } from '../../../lib/session';
import { ActionButton, DataForm } from '../kit';
import { ReadAloud } from '../read-aloud';
import { Card, opts, PageHead, Pill, SideCard, Stat, Table } from '../ui';
import { CHANNEL_LABEL, HubTabs, SandboxBanner, StatusPill } from './hub-ui';

export const metadata = { title: 'Communications' };

interface H {
  id: string;
  kind: string;
  title: string;
  body: string;
  audience: string[];
  className: string | null;
  sentBy: string;
  at: string;
  recipients: number;
  deliveries: { channel: string; status: string; n: number }[];
}
interface Dash {
  last30Days: { channel: string; status: string; n: number }[];
  campaigns: Record<string, number>;
  channels: {
    channel: string;
    provider: string | null;
    ready: boolean;
    sandbox: boolean;
    problem?: string;
  }[];
}
interface Campaign {
  id: string;
  title: string;
  status: string;
  channels: string[];
  recipients: number | null;
  scheduledAt: string | null;
  createdAt: string;
  createdBy: string;
}

const sum = (rows: Dash['last30Days'], status: string, channel?: string) =>
  rows
    .filter((r) => r.status === status && (!channel || r.channel === channel))
    .reduce((t, r) => t + r.n, 0);

export default async function Communications() {
  const s = await requirePermission('comms:send');
  if (!hasFeature(s, 'comms_channels')) return <SimpleMessages />;
  const [dash, recent] = await Promise.all([
    apiGet<Dash>('/communications/dashboard'),
    apiGet<{ items: Campaign[] }>('/communications/campaigns?pageSize=8'),
  ]);
  const rows = dash?.last30Days ?? [];
  const external = ['email', 'sms', 'whatsapp'];
  return (
    <div className="stack">
      <PageHead
        title="Communications"
        sub="Send messages to staff, students and guardians, schedule them, and see exactly what reached whom. The last 30 days are counted below."
        actions={
          <Link className="btn" href="/communications/compose">
            Compose a message
          </Link>
        }
      />
      <HubTabs configure={can(s, 'comms:configure')} />
      {dash?.channels.some((c) => c.sandbox) && <SandboxBanner />}
      <dl className="stats">
        <Stat
          label="Delivered (with receipt)"
          value={sum(rows, 'delivered')}
          icon="check"
          hue="green"
        />
        <Stat label="Sent, waiting for a receipt" value={sum(rows, 'sent')} icon="chat" />
        <Stat label="Failed" value={sum(rows, 'failed')} icon="info" hue="red" />
        <Stat label="Scheduled campaigns" value={dash?.campaigns.scheduled ?? 0} icon="calendar" />
      </dl>
      <Card title="Channels">
        <ul className="plain-list">
          <li>
            <strong>In-app</strong> <Pill tone="ok">Always on</Pill>
          </li>
          {(dash?.channels ?? []).map((c) => (
            <li key={c.channel}>
              <strong>{CHANNEL_LABEL[c.channel]}</strong>{' '}
              {c.ready ? (
                <Pill tone="ok">Ready{c.sandbox ? ' (test mode)' : ''}</Pill>
              ) : (
                <Pill tone="warn">Not set up</Pill>
              )}{' '}
              {!c.ready && c.problem && <span className="muted">{c.problem}</span>}
              {c.ready && (
                <span className="muted">
                  {' '}
                  Delivered: {sum(rows, 'delivered', c.channel)}, failed:{' '}
                  {sum(rows, 'failed', c.channel)}
                </span>
              )}
            </li>
          ))}
          <li>
            <strong>Push</strong> <Pill tone="warn">Not available</Pill>{' '}
            <span className="muted">
              It needs a Firebase project. In-app messages still arrive live.
            </span>
          </li>
        </ul>
        {can(s, 'comms:configure') &&
          external.some((c) => !dash?.channels.find((x) => x.channel === c)?.ready) && (
            <p>
              <Link href="/communications/providers">
                Set up the missing channels in Provider settings
              </Link>
            </p>
          )}
      </Card>
      <Table
        title="Recent campaigns"
        unit={['campaign', 'campaigns']}
        rows={recent?.items ?? []}
        id={(c) => c.id}
        empty="Nothing sent yet. Compose your first message."
        cols={[
          {
            h: 'Message',
            r: (c) => <Link href={`/communications/campaigns/${c.id}`}>{c.title}</Link>,
          },
          { h: 'Status', r: (c) => <StatusPill status={c.status} /> },
          { h: 'Channels', r: (c) => c.channels.map((x) => CHANNEL_LABEL[x] ?? x).join(', ') },
          { h: 'Reached', r: (c) => c.recipients ?? '—' },
          { h: 'When', r: (c) => fmtDate((c.scheduledAt ?? c.createdAt).slice(0, 10)) },
          { h: 'By', r: (c) => c.createdBy },
        ]}
      />
    </div>
  );
}

/** Basic plan: the original in-app messages (outside channels come with Standard). */
async function SimpleMessages() {
  const s = await requirePermission('comms:send');
  const [hist, classes] = await Promise.all([apiGet<H[]>('/communications/history'), apiClasses()]);
  return (
    <div className="stack">
      <PageHead
        title="Communications"
        sub="Announcements, notices and class messages. Everyone reached gets an in-app notification. Email, SMS and WhatsApp, templates, scheduling and delivery reports come with the Standard plan."
      />
      <div className="page-split">
        <Table
          title="Message history"
          unit={['message', 'messages']}
          rows={hist ?? []}
          id={(h) => h.id}
          empty="Nothing sent yet."
          cols={[
            { h: 'Sent', r: (h) => fmtDate(h.at.slice(0, 10)) },
            {
              h: 'Message',
              r: (h) => (
                <span className="cell-stack">
                  {h.title}
                  <small>{h.body}</small>
                </span>
              ),
            },
            { h: 'Listen', r: (h) => <ReadAloud text={`${h.title}. ${h.body}`} /> },
            { h: 'To', r: (h) => (h.className ? `${h.className}` : h.audience.join(', ')) },
            { h: 'Reached', r: (h) => h.recipients },
            {
              h: 'Delivery',
              r: (h) =>
                h.deliveries.map((d) => (
                  <Pill key={d.channel + d.status} tone={d.status === 'delivered' ? 'ok' : 'warn'}>
                    {d.channel.replace('_', ' ')}: {d.status.replace('_', ' ')} ({d.n})
                  </Pill>
                )),
            },
            { h: 'By', r: (h) => h.sentBy },
          ]}
        />
        <div className="side-stack">
          <SideCard icon="megaphone" title="New message">
            <DataForm
              endpoint="/communications"
              campus="shared"
              submit="Send"
              done="Sent."
              fields={[
                {
                  name: 'kind',
                  label: 'Type',
                  type: 'select',
                  required: true,
                  defaultValue: 'announcement',
                  options: [
                    ['announcement', 'Announcement'],
                    ['notice', 'Notice'],
                    ['class_message', 'Class message'],
                    ['event', 'Event'],
                    ['exam', 'Examination'],
                  ].map(([value, label]) => ({ value: value as string, label: label as string })),
                },
                { name: 'title', label: 'Title', required: true, maxLength: 120 },
                {
                  name: 'body',
                  label: 'Message',
                  type: 'textarea',
                  required: true,
                  maxLength: 2000,
                },
                {
                  name: 'audience',
                  label: 'To',
                  type: 'checks',
                  defaultValue: ['students', 'guardians'],
                  options: [
                    { value: 'staff', label: 'Staff' },
                    { value: 'students', label: 'Students' },
                    { value: 'guardians', label: 'Guardians' },
                  ],
                },
                {
                  name: 'classId',
                  label: 'Only this class (optional)',
                  type: 'select',
                  options: opts(
                    classes ?? [],
                    (c) => c.id,
                    (c) => c.name,
                  ),
                  hint: 'With a class chosen, only its students and their guardians receive it.',
                },
              ]}
            />
          </SideCard>
          {can(s, 'finance:manage') && hasFeature(s, 'finance') && (
            <SideCard icon="fees" title="Fee reminders">
              <p>
                Send a reminder to the guardians of every student with an overdue fee (at most one
                per voucher per day).
              </p>
              <ActionButton
                label="Send fee reminders"
                endpoint="/communications/fee-reminders"
                confirm="Send reminders to all guardians with overdue fees?"
              />
            </SideCard>
          )}
        </div>
      </div>
    </div>
  );
}
