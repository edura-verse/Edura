import { headers } from 'next/headers';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead } from '../../ui';
import { SettingsForm, StageList } from './settings-forms';

export const metadata = { title: 'Admission Settings' };

interface Settings {
  decisionApproval: boolean;
  publicFormEnabled: boolean;
  sources: string[];
  stages: { id: string; name: string; kind: string; enquiries: number }[];
}

export default async function AdmissionSettingsPage() {
  const session = await requirePermission('admissions:read');
  const s = await apiGet<Settings>('/admissions/settings');
  if (!s) return <p className="empty-state card">The settings could not be loaded.</p>;
  const edit = can(session, 'settings:manage');
  const host = (await headers()).get('host') ?? '';
  const proto = process.env.NODE_ENV === 'production' ? 'https' : 'http';
  const link = `${proto}://${host}/${session.institutionSlug}/enquire`;
  return (
    <div className="stack">
      <PageHead
        title="Admission Settings"
        sub="How your admission desk works: the steps, where families hear about you, and who has to approve decisions."
      />
      {!edit && (
        <p className="muted">
          You can see these settings. Only an administrator who manages settings can change them.
        </p>
      )}
      <Card title="Enquiry form link">
        <p>
          Share this link on your website, Facebook page or printed notices. Families fill in a
          short form and you get an enquiry.
        </p>
        <p>
          <strong>
            {s.publicFormEnabled ? link : `${link} (closed: open the form below first)`}
          </strong>
        </p>
      </Card>
      {edit ? (
        <Card title="Switches and sources">
          <SettingsForm
            decisionApproval={s.decisionApproval}
            publicFormEnabled={s.publicFormEnabled}
            sources={s.sources}
          />
        </Card>
      ) : (
        <Card title="Switches and sources">
          <ul>
            <li>Public enquiry form: {s.publicFormEnabled ? 'open' : 'closed'}</li>
            <li>Decisions need approval: {s.decisionApproval ? 'yes' : 'no'}</li>
            <li>Sources: {s.sources.join(', ')}</li>
          </ul>
        </Card>
      )}
      <Card title="Stages">
        {edit ? (
          <StageList stages={s.stages} />
        ) : (
          <ol>
            {s.stages.map((x) => (
              <li key={x.id}>{x.name}</li>
            ))}
          </ol>
        )}
        {edit && (
          <>
            <h3>Add a stage</h3>
            <DataForm
              endpoint="/admissions/stages"
              submit="Add stage"
              done="Stage added."
              fields={[
                { name: 'name', label: 'Name', required: true, maxLength: 60 },
                {
                  name: 'kind',
                  label: 'What it means',
                  type: 'select',
                  required: true,
                  defaultValue: 'open',
                  options: [
                    { value: 'open', label: 'A step on the way (e.g. Interview)' },
                    { value: 'withdrawn', label: 'The family withdrew' },
                    { value: 'rejected', label: 'Not offered a place' },
                    { value: 'approved', label: 'Approved' },
                    { value: 'enrolled', label: 'Enrolled' },
                  ],
                },
              ]}
            />
          </>
        )}
      </Card>
    </div>
  );
}
