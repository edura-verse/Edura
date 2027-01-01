import {
  apiGet,
  can,
  forbiddenUnless,
  hasFeature,
  requirePermission,
} from '../../../../lib/session';
import { ActionButton, DataForm, type Field } from '../../kit';
import { ModalButton } from '../../modal-button';
import { Card, PageHead, Pill, Table } from '../../ui';
import { CHANNEL_LABEL, HubTabs } from '../hub-ui';

export const metadata = { title: 'Message templates' };

interface T {
  id: string;
  channel: string;
  purpose: string;
  name: string;
  language: string;
  subject: string | null;
  body: string;
  variables: string[];
  providerTemplate: string | null;
  providerStatus: string | null;
}
interface B {
  key: string;
  name: string;
  purpose: string;
  subject: string;
  body: string;
}

const PURPOSES = ['general', 'fee_reminder', 'absence', 'exam', 'result', 'holiday', 'emergency'];
const label = (s: string) => s.replace('_', ' ').replace(/^./, (c) => c.toUpperCase());

function fields(configure: boolean, t?: T): Field[] {
  return [
    {
      name: 'channel',
      label: 'For',
      type: 'select',
      required: true,
      defaultValue: t?.channel ?? 'in_app',
      options: [
        { value: 'in_app', label: 'In-app, email and SMS text' },
        { value: 'email', label: 'Email (with a subject)' },
        { value: 'sms', label: 'SMS' },
        { value: 'whatsapp', label: 'WhatsApp (approved by Meta)' },
      ],
    },
    {
      name: 'purpose',
      label: 'Used for',
      type: 'select',
      required: true,
      defaultValue: t?.purpose ?? 'general',
      options: PURPOSES.map((p) => ({ value: p, label: label(p) })),
    },
    { name: 'name', label: 'Name', required: true, maxLength: 80, defaultValue: t?.name },
    {
      name: 'language',
      label: 'Language',
      type: 'select',
      required: true,
      defaultValue: t?.language ?? 'en',
      options: [
        { value: 'en', label: 'English' },
        { value: 'ur', label: 'Urdu' },
      ],
    },
    {
      name: 'subject',
      label: 'Subject (email only)',
      maxLength: 150,
      defaultValue: t?.subject ?? '',
    },
    {
      name: 'body',
      label: 'Message',
      type: 'textarea',
      required: true,
      maxLength: 2000,
      defaultValue: t?.body,
      hint: 'Use placeholders like {recipient_name}, {student_name}, {amount_due}. Unknown names are refused.',
    },
    {
      name: 'providerTemplate',
      label: 'WhatsApp template name',
      maxLength: 200,
      defaultValue: t?.providerTemplate ?? '',
      hint: 'WhatsApp only: the name exactly as in WhatsApp Manager (lowercase, numbers, underscores). Variable 1 is the first placeholder in the text, and so on.',
    },
    ...(configure
      ? [
          {
            name: 'providerStatus',
            label: 'Meta approval (WhatsApp only)',
            type: 'select' as const,
            defaultValue: t?.providerStatus ?? 'draft',
            options: ['draft', 'submitted', 'approved', 'rejected'].map((v) => ({
              value: v,
              label: label(v),
            })),
            hint: 'Only mark approved once WhatsApp Manager shows it approved. Changing the wording of an approved template needs approval again.',
          },
        ]
      : []),
  ];
}

export default async function TemplatesPage() {
  const s = await requirePermission('comms:send');
  forbiddenUnless(hasFeature(s, 'comms_channels'));
  const configure = can(s, 'comms:configure');
  const data = await apiGet<{
    templates: T[];
    builtin: B[];
    placeholders: { name: string; help: string }[];
  }>('/communications/templates');
  return (
    <div className="stack">
      <PageHead
        title="Message templates"
        sub="Wording you reuse. Placeholders in {braces} are filled in for each person."
        actions={
          <ModalButton label="New template" title="New template">
            <DataForm
              endpoint="/communications/templates"
              submit="Save template"
              done="Template saved."
              fields={fields(configure)}
            />
          </ModalButton>
        }
      />
      <HubTabs configure={configure} />
      <Table
        title="Your templates"
        unit={['template', 'templates']}
        rows={data?.templates ?? []}
        id={(t) => t.id}
        empty="No templates yet. Create one, or use a ready-made text below when you compose."
        cols={[
          { h: 'Name', r: (t) => t.name },
          { h: 'For', r: (t) => CHANNEL_LABEL[t.channel] ?? t.channel },
          { h: 'Used for', r: (t) => label(t.purpose) },
          {
            h: 'Message',
            r: (t) => (
              <span className="cell-stack">
                {t.subject && <strong>{t.subject}</strong>}
                <small>{t.body}</small>
              </span>
            ),
          },
          {
            h: 'WhatsApp',
            r: (t) =>
              t.channel === 'whatsapp' ? (
                <Pill
                  tone={
                    t.providerStatus === 'approved'
                      ? 'ok'
                      : t.providerStatus === 'rejected'
                        ? 'danger'
                        : 'warn'
                  }
                >
                  {label(t.providerStatus ?? 'draft')}
                </Pill>
              ) : (
                '—'
              ),
          },
          {
            h: '',
            right: true,
            r: (t) => (
              <span className="row">
                <ModalButton
                  label="Edit"
                  title={`Edit ${t.name}`}
                  className="btn small secondary"
                  icon={null}
                >
                  <DataForm
                    endpoint={`/communications/templates/${t.id}`}
                    method="PUT"
                    submit="Save changes"
                    done="Saved."
                    reset={false}
                    fields={fields(configure, t)}
                  />
                </ModalButton>
                <ActionButton
                  label="Archive"
                  endpoint={`/communications/templates/${t.id}/archive`}
                  body={{ archived: true }}
                  confirm="Archive this template?"
                />
              </span>
            ),
          },
        ]}
      />
      <Card title="Ready-made texts">
        <p className="muted">
          Fee reminders, absence, exams, results, holidays and emergencies. Pick one on the Compose
          page, or copy the wording here into a template of your own.
        </p>
        <ul className="plain-list">
          {(data?.builtin ?? []).map((b) => (
            <li key={b.key}>
              <strong>{b.name}</strong> <Pill>{label(b.purpose)}</Pill>
              <br />
              <small>{b.body}</small>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Placeholders">
        <ul className="plain-list">
          {(data?.placeholders ?? []).map((p) => (
            <li key={p.name}>
              <code>{`{${p.name}}`}</code> <span className="muted">{p.help}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
