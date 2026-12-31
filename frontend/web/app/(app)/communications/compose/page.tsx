import {
  apiClasses,
  apiGet,
  can,
  forbiddenUnless,
  hasFeature,
  requirePermission,
} from '../../../../lib/session';
import { PageHead } from '../../ui';
import { HubTabs, SandboxBanner } from '../hub-ui';
import { ComposeForm } from './compose-form';

export const metadata = { title: 'Compose a message' };

export default async function ComposePage({
  searchParams,
}: {
  searchParams: Promise<{ audience?: string }>;
}) {
  const s = await requirePermission('comms:send');
  forbiddenUnless(hasFeature(s, 'comms_channels'));
  const { audience } = await searchParams;
  const [options, templates, classes, sections, staff, students] = await Promise.all([
    apiGet<{
      channels: { channel: string; ready: boolean; sandbox: boolean; problem?: string }[];
      whatsappTemplates: {
        id: string;
        name: string;
        language: string;
        body: string;
        variables: string[];
      }[];
    }>('/communications/options'),
    apiGet<{
      templates: {
        id: string;
        channel: string;
        name: string;
        subject: string | null;
        body: string;
        purpose: string;
      }[];
      builtin: {
        key: string;
        name: string;
        subject: string;
        body: string;
        purpose: string;
        fee?: string;
      }[];
      placeholders: { name: string; help: string }[];
    }>('/communications/templates'),
    apiClasses(),
    apiGet<{ id: string; name: string }[]>('/academics/sections'),
    can(s, 'people:read')
      ? apiGet<{ userId: string; name: string }[]>('/people/staff')
      : Promise.resolve(null),
    can(s, 'people:read')
      ? apiGet<
          {
            userId: string;
            name: string;
            username: string | null;
            status: string;
            className: string | null;
            sectionName: string | null;
            gender: string | null;
          }[]
        >('/people/students')
      : Promise.resolve(null),
  ]);
  return (
    <div className="stack narrow-page">
      <PageHead
        title="Compose a message"
        sub="Choose who it goes to, write it, pick the channels and send it now or later. You see how many people it reaches before you send."
      />
      <HubTabs configure={can(s, 'comms:configure')} />
      {options?.channels.some((c) => c.sandbox) && <SandboxBanner />}
      <ComposeForm
        options={options?.channels ?? []}
        whatsappTemplates={options?.whatsappTemplates ?? []}
        templates={(templates?.templates ?? []).filter((t) => t.channel !== 'whatsapp')}
        builtin={templates?.builtin ?? []}
        placeholders={templates?.placeholders ?? []}
        classes={(classes ?? []).map((c) => ({ id: c.id, name: c.name }))}
        sections={sections ?? []}
        campuses={s.orgLevel ? s.campuses : []}
        staff={staff ?? []}
        students={(students ?? []).filter((x) => x.status === 'active')}
        canFees={can(s, 'fees:read')}
        canEmergency={can(s, 'comms:configure')}
        preset={audience === 'overdue-fees' ? 'overdue-fees' : undefined}
      />
    </div>
  );
}
