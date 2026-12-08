import { fmtDate } from '../../../lib/format';
import { apiClasses, apiGet, can, hasFeature, requirePermission } from '../../../lib/session';
import { ActionButton, DataForm } from '../kit';
import { ReadAloud } from '../read-aloud';
import { Card, opts, PageHead, Pill, Table } from '../ui';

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

export default async function Communications() {
  const s = await requirePermission('comms:send');
  const [hist, classes] = await Promise.all([apiGet<H[]>('/communications/history'), apiClasses()]);
  return (
    <div className="stack">
      <PageHead
        title="Communications"
        sub="Announcements, notices and class messages. Everyone reached gets an in-app notification. Email, SMS and WhatsApp are recorded but not sent until a provider is connected."
      />
      <div className="grid-2">
        <Card title="New message">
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
              { name: 'body', label: 'Message', type: 'textarea', required: true, maxLength: 2000 },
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
              {
                name: 'channels',
                label: 'Also try (needs a provider)',
                type: 'checks',
                options: [
                  { value: 'email', label: 'Email' },
                  { value: 'sms', label: 'SMS' },
                  { value: 'whatsapp', label: 'WhatsApp' },
                ],
              },
            ]}
          />
        </Card>
        {/* Fee reminders belong to the Finance plan feature (the API refuses them without it). */}
        {can(s, 'finance:manage') && hasFeature(s, 'finance') && (
          <Card title="Fee reminders">
            <p>
              Send a reminder to the guardians of every student with an overdue fee (at most one per
              voucher per day).
            </p>
            <ActionButton
              label="Send fee reminders"
              endpoint="/communications/fee-reminders"
              confirm="Send reminders to all guardians with overdue fees?"
            />
          </Card>
        )}
      </div>
      <h2>Message history</h2>
      <Table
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
    </div>
  );
}
