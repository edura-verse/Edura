import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, fmtDateTime, todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { ModalButton } from '../../../modal-button';
import { Card, PageHead, Pill } from '../../../ui';
import s from '../../admissions.module.css';
import {
  bps,
  Contact,
  childDobRange,
  type Enquiry,
  FollowUp,
  GENDERS,
  type Stage,
  StagePill,
} from '../../ui';
import { AssessmentForm, DecisionPanel, MoveStage, UploadDoc } from './actions';

export const metadata = { title: 'Enquiry' };

interface Detail extends Enquiry {
  bForm: string | null;
  proposedReason: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  enrolledAt: string | null;
  mergedInto: string | null;
  stages: Stage[];
  studentName: string | null;
  mergedFrom: { id: string; ref: string; childName: string }[];
  duplicates: {
    id: string;
    ref: string;
    childName: string;
    guardianName: string;
    campusName: string;
    stageName: string;
    reason: string;
  }[];
  activities: {
    id: string;
    kind: string;
    body: string | null;
    fromStage: string | null;
    toStage: string | null;
    actor: string | null;
    createdAt: string;
  }[];
  documents: {
    id: string;
    docType: string;
    kind: string;
    name: string;
    sizeBytes: number;
    uploadedBy: string | null;
    createdAt: string;
  }[];
  assessments: {
    id: string;
    heldOn: string;
    assessor: string | null;
    scores: { subject: string; score: number; outOf: number }[];
    percentBps: number | null;
    result: string;
    notes: string | null;
  }[];
}

const KIND_LABEL: Record<string, string> = {
  created: 'Added',
  note: 'Note',
  call: 'Call',
  visit: 'Visit',
  whatsapp: 'WhatsApp',
  stage_change: 'Stage',
  follow_up: 'Follow-up',
  assessment: 'Assessment',
  decision: 'Decision',
  document: 'Document',
  merge: 'Merged',
  enrolled: 'Enrolled',
};
const RESULT: Record<string, string> = {
  pending: 'Result not in yet',
  pass: 'Passed',
  fail: 'Did not pass',
  waitlist: 'Waitlisted',
};
const DOC_LABEL: Record<string, string> = {
  b_form: 'B-form',
  birth_certificate: 'Birth certificate',
  previous_result: 'Previous result',
  photo: 'Photo',
  other: 'Other',
};

export default async function EnquiryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('admissions:read');
  const { id } = await params;
  const e = await apiGet<Detail>(`/admissions/enquiries/${encodeURIComponent(id)}`);
  if (!e) notFound();
  const manage = session.permissions.includes('admissions:manage');
  const closed = e.merged || e.stageKind === 'enrolled';
  const open = e.stageKind === 'open';
  const officers =
    (manage && (await apiGet<{ userId: string; name: string }[]>('/admissions/officers'))) || [];
  const settings = manage ? await apiGet<{ sources: string[] }>('/admissions/settings') : null;
  const stagesToMove = e.stages.filter((s) => s.kind === 'open' || s.kind === 'withdrawn');
  return (
    <div className="stack">
      <PageHead
        title={e.childName}
        sub={`${e.ref} · ${e.campusName ?? ''}`}
        actions={
          <>
            {manage && e.stageKind === 'approved' && !e.studentId && (
              <Link className="btn" href={`/admissions/enquiries/${e.id}/enrol`}>
                Enrol as a student
              </Link>
            )}
            {manage && !closed && (
              <ModalButton
                label="Edit details"
                title="Edit enquiry"
                icon={null}
                className="btn secondary"
              >
                <DataForm
                  endpoint={`/admissions/enquiries/${e.id}`}
                  method="PATCH"
                  submit="Save changes"
                  reset={false}
                  fields={[
                    {
                      name: 'childName',
                      label: "Child's full name",
                      required: true,
                      defaultValue: e.childName,
                      maxLength: 100,
                    },
                    {
                      name: 'dateOfBirth',
                      label: 'Date of birth',
                      type: 'date',
                      defaultValue: e.dateOfBirth ?? '',
                      ...childDobRange(),
                    },
                    {
                      name: 'gender',
                      label: 'Gender',
                      type: 'select',
                      options: GENDERS,
                      defaultValue: e.gender ?? '',
                    },
                    {
                      name: 'bForm',
                      label: 'B-form number',
                      defaultValue: e.bForm ?? '',
                      maxLength: 20,
                    },
                    {
                      name: 'desiredClass',
                      label: 'Class wanted',
                      defaultValue: e.desiredClass ?? '',
                      maxLength: 60,
                    },
                    {
                      name: 'guardianName',
                      label: "Guardian's name",
                      required: true,
                      defaultValue: e.guardianName,
                      maxLength: 100,
                    },
                    {
                      name: 'guardianPhone',
                      label: "Guardian's mobile",
                      type: 'tel',
                      required: true,
                      defaultValue: e.guardianPhone ?? '',
                    },
                    {
                      name: 'guardianEmail',
                      label: "Guardian's email",
                      type: 'email',
                      defaultValue: e.guardianEmail ?? '',
                      maxLength: 254,
                    },
                    {
                      name: 'source',
                      label: 'Source',
                      type: 'select',
                      required: true,
                      defaultValue: e.source,
                      options: [...new Set([e.source, ...(settings?.sources ?? [])])].map((s) => ({
                        value: s,
                        label: s,
                      })),
                    },
                    {
                      name: 'ownerUserId',
                      label: 'Officer in charge',
                      type: 'select',
                      defaultValue: e.ownerUserId ?? '',
                      options: officers.map((o) => ({ value: o.userId, label: o.name })),
                    },
                    {
                      name: 'nextFollowUpOn',
                      label: 'Follow up on',
                      type: 'date',
                      defaultValue: e.nextFollowUpOn ?? '',
                      minDate: todayPk(),
                    },
                  ]}
                />
              </ModalButton>
            )}
          </>
        }
      />
      {e.merged && (
        <p className="alert" role="status">
          This enquiry was merged into another one and can no longer be changed.{' '}
          {e.mergedInto && (
            <Link href={`/admissions/enquiries/${e.mergedInto}`}>
              Open the enquiry it was merged into
            </Link>
          )}
        </p>
      )}
      <div className="grid-2">
        <Card title="Details">
          <dl className="kv">
            <dt>Stage</dt>
            <dd>
              <StagePill e={e} />
            </dd>
            <dt>Date of birth</dt>
            <dd>{fmtDate(e.dateOfBirth)}</dd>
            <dt>Gender</dt>
            <dd>{GENDERS.find((g) => g.value === e.gender)?.label ?? '—'}</dd>
            <dt>B-form</dt>
            <dd>{e.bForm ?? '—'}</dd>
            <dt>Class wanted</dt>
            <dd>{e.desiredClass ?? '—'}</dd>
            <dt>Source</dt>
            <dd>
              {e.source}
              {e.submittedVia === 'public' ? ' (enquiry form)' : ''}
            </dd>
            <dt>Guardian</dt>
            <dd>{e.guardianName}</dd>
            <dt>Phone</dt>
            <dd>
              <Contact phone={e.guardianPhone} />
            </dd>
            <dt>Email</dt>
            <dd>
              {e.guardianEmail ? <a href={`mailto:${e.guardianEmail}`}>{e.guardianEmail}</a> : '—'}
            </dd>
            <dt>Officer</dt>
            <dd>{e.ownerName ?? <Pill tone="warn">Not assigned</Pill>}</dd>
            <dt>Next follow-up</dt>
            <dd>
              <FollowUp e={e} />
            </dd>
            {e.studentId && (
              <>
                <dt>Student</dt>
                <dd>
                  {e.studentName} <Link href={`/students/${e.studentId}`}>Open profile</Link>
                </dd>
              </>
            )}
          </dl>
        </Card>
        <div className="stack">
          {e.duplicates.length > 0 && (
            <Card title="Possible duplicate">
              <p>
                These look like the same child. If they are, merge this enquiry into the other one:
                its notes, documents and assessments move across and this one is hidden.
              </p>
              <ul className={s.list}>
                {e.duplicates.map((d) => (
                  <li key={d.id}>
                    <Link href={`/admissions/enquiries/${d.id}`}>{d.childName}</Link> ({d.ref}),
                    guardian {d.guardianName}, {d.campusName}, {d.stageName}.{' '}
                    <span className="muted">
                      Matched on{' '}
                      {d.reason === 'b_form' ? 'B-form' : 'phone, name and date of birth'}.
                    </span>
                    {manage && !closed && (
                      <ActionButton
                        label={`Merge into ${d.ref}`}
                        endpoint={`/admissions/enquiries/${e.id}/merge`}
                        body={{ intoId: d.id }}
                        confirm={`Merge ${e.childName} (${e.ref}) into ${d.childName} (${d.ref})? This enquiry will be hidden.`}
                        redirectTo={`/admissions/enquiries/${d.id}`}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {e.mergedFrom.length > 0 && (
            <Card title="Merged into this enquiry">
              <ul className={s.list}>
                {e.mergedFrom.map((m) => (
                  <li key={m.id}>
                    <Link href={`/admissions/enquiries/${m.id}`}>{m.childName}</Link> ({m.ref})
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {manage && open && !e.proposedDecision && (
            <Card title="Decision">
              <p className="muted">
                Approve to offer a place (then enrol the child), or reject with a reason.
              </p>
              <DecisionPanel id={e.id} />
            </Card>
          )}
          {e.proposedDecision && (
            <Card title="Decision">
              <p role="status" className="status warn fit">
                Waiting for approval: {e.proposedDecision === 'approve' ? 'approve' : 'reject'}
              </p>
              {e.proposedReason && <p>Reason given: {e.proposedReason}</p>}
              <p className="muted">
                Someone else with approval rights decides this from the Approvals page.
              </p>
            </Card>
          )}
          {e.decision && (
            <Card title="Decision">
              <p>
                <Pill tone={e.decision === 'approved' ? 'ok' : 'danger'}>
                  {e.decision === 'approved' ? 'Approved' : 'Not offered a place'}
                </Pill>{' '}
                {e.decidedAt && fmtDateTime(e.decidedAt)}
              </p>
              {e.decisionNote && <p>{e.decisionNote}</p>}
            </Card>
          )}
          {manage && !closed && !e.proposedDecision && (
            <Card title="Change stage">
              <MoveStage
                id={e.id}
                childName={e.childName}
                current={e.stageId}
                decision={e.decision}
                stages={stagesToMove}
              />
            </Card>
          )}
        </div>
      </div>
      <Card title="Notes, calls and follow-ups">
        {manage && !closed && (
          <DataForm
            endpoint={`/admissions/enquiries/${e.id}/activities`}
            submit="Add to timeline"
            done="Added."
            fields={[
              {
                name: 'kind',
                label: 'What happened',
                type: 'select',
                required: true,
                defaultValue: 'note',
                options: [
                  { value: 'note', label: 'Note' },
                  { value: 'call', label: 'Phone call' },
                  { value: 'whatsapp', label: 'WhatsApp message' },
                  { value: 'visit', label: 'Campus visit' },
                ],
              },
              { name: 'body', label: 'Details', type: 'textarea', required: true, maxLength: 2000 },
              {
                name: 'nextFollowUpOn',
                label: 'Next follow-up',
                type: 'date',
                defaultValue: e.nextFollowUpOn ?? '',
                minDate: todayPk(),
              },
            ]}
          />
        )}
        <ol className={s.timeline}>
          {e.activities.map((a) => (
            <li key={a.id}>
              <strong>{KIND_LABEL[a.kind] ?? a.kind}</strong>{' '}
              <span className="muted">
                {fmtDateTime(a.createdAt)}
                {a.actor ? ` · ${a.actor}` : ' · enquiry form'}
              </span>
              {a.kind === 'stage_change' && (
                <div>
                  {a.fromStage} to {a.toStage}
                </div>
              )}
              {a.body && <div style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div>}
            </li>
          ))}
        </ol>
      </Card>
      <Card title="Entrance test or interview">
        {e.assessments.length === 0 && <p className="muted">No assessment recorded yet.</p>}
        {e.assessments.map((a) => (
          <div key={a.id} className="stack-sm">
            <p>
              <strong>{fmtDate(a.heldOn)}</strong> · {RESULT[a.result] ?? a.result}
              {a.percentBps !== null && <> · {bps(a.percentBps)}</>}
              {a.assessor && <> · {a.assessor}</>}
            </p>
            {a.scores.length > 0 && (
              <ul className={s.list}>
                {a.scores.map((s) => (
                  <li key={s.subject}>
                    {s.subject}: {s.score} / {s.outOf}
                  </li>
                ))}
              </ul>
            )}
            {a.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{a.notes}</p>}
            {manage && !closed && (
              <ActionButton
                label="Remove"
                tone="danger"
                method="DELETE"
                endpoint={`/admissions/assessments/${a.id}`}
                confirm="Remove this assessment?"
              />
            )}
          </div>
        ))}
        {manage && !closed && (
          <>
            <h3>Record an assessment</h3>
            <AssessmentForm id={e.id} />
          </>
        )}
      </Card>
      <Card title="Documents">
        {e.documents.length === 0 && (
          <p className="muted">
            No documents yet. Add a scan of the B-form or a previous result card.
          </p>
        )}
        <ul className={s.list}>
          {e.documents.map((d) => (
            <li key={d.id} className="row wrap">
              <a href={`/api/admissions/documents/${d.id}`}>{d.name}</a>
              <Pill>{DOC_LABEL[d.docType] ?? d.docType}</Pill>
              <span className="muted">
                {(d.sizeBytes / 1024).toFixed(0)} KB · {fmtDateTime(d.createdAt)}
                {d.uploadedBy ? ` · ${d.uploadedBy}` : ''}
              </span>
              {manage && !closed && (
                <ActionButton
                  label="Remove"
                  tone="danger"
                  method="DELETE"
                  endpoint={`/admissions/documents/${d.id}`}
                  confirm={`Remove ${d.name}?`}
                />
              )}
            </li>
          ))}
        </ul>
        {manage && !closed && <UploadDoc id={e.id} />}
      </Card>
    </div>
  );
}
