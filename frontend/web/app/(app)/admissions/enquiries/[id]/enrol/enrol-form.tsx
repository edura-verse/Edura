'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../../lib/client';
import type { Def } from '../../../../custom-values';
import { customFormFields } from '../../../../custom-values';
import { FieldInput } from '../../../../kit';
import { CredentialsCard, PrintButton } from '../../../../people-ui';

interface Done {
  replay: boolean;
  studentUserId: string;
  username?: string;
  tempPassword?: string;
  /** Enrolled free during the trial: can sign in now. */
  free?: boolean;
  guardian?: {
    email: string | null;
    username: string | null;
    existing: boolean;
    tempPassword: string | null;
  };
}

export function EnrolForm({
  enquiryId,
  schoolCode,
  draft,
  classes,
  customFields,
}: {
  enquiryId: string;
  schoolCode: string;
  draft: {
    student: { name: string; username: string };
    guardian: { name: string; email: string; phone: string };
    desiredClass: string | null;
  };
  classes: { id: string; name: string }[];
  customFields: Def[];
}) {
  // One key per page load: a double click, or a retry after a dropped connection, is the same request.
  const key = useRef(crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    const custom = Object.fromEntries(
      customFields.flatMap((d) => (v(`custom.${d.key}`) ? [[d.key, v(`custom.${d.key}`)]] : [])),
    );
    setBusy(true);
    setErr(null);
    const res = await send('POST', `/admissions/enquiries/${enquiryId}/enrol`, {
      idempotencyKey: key.current,
      student: {
        name: v('name'),
        username: v('username'),
        ...(v('semail') ? { email: v('semail') } : {}),
        ...(v('sphone') ? { phone: v('sphone') } : {}),
        guardian: {
          name: v('gname'),
          ...(v('gemail') ? { email: v('gemail') } : {}),
          ...(v('gphone') ? { phone: v('gphone') } : {}),
        },
        ...(v('classId') ? { placement: { classId: v('classId'), rollNo: v('rollNo') } } : {}),
        ...(Object.keys(custom).length ? { custom } : {}),
      },
    });
    setBusy(false);
    if (res.ok) {
      setDone(res.data as unknown as Done);
      window.scrollTo({ top: 0 });
    } else
      setErr(
        fieldProblems(res.data, {
          name: 'Name',
          username: 'Username',
          gname: 'Guardian name',
          email: 'Guardian email',
          phone: 'Guardian phone',
          rollNo: 'Roll no.',
        }) ??
          messageFor(res.data, {
            PEOPLE_USERNAME_TAKEN: 'That username is already used. Choose another.',
            ADMISSIONS_ALREADY_ENROLLED: 'This enquiry was already enrolled.',
            ADMISSIONS_NOT_APPROVED: 'Only an approved enquiry can be enrolled.',
          }),
      );
  }

  if (done)
    return (
      <section className="stack">
        <div className="card card-body stack-sm">
          <p className="status ok fit">
            {done.replay
              ? 'Already enrolled'
              : done.free
                ? 'Enrolled free during your trial'
                : 'Enrolled: pending payment'}
          </p>
          <p>
            {done.replay
              ? 'This click had already been saved. The sign-in details were shown once, when the student was created.'
              : done.free
                ? 'Print or save the sign-in details now: the passwords are shown only once. The student can sign in now; you are asked to pay after the trial ends.'
                : 'Print or save the sign-in details now: the passwords are shown only once. The student can sign in once the payment is approved.'}
          </p>
          <div className="row no-print">
            {!done.replay && <PrintButton />}
            <Link className="btn" href={`/admissions/enquiries/${enquiryId}`}>
              Back to the enquiry
            </Link>
            {!done.free && (
              <Link className="btn secondary" href="/store">
                Student Store
              </Link>
            )}
          </div>
        </div>
        {!done.replay && done.username && done.tempPassword && (
          <CredentialsCard
            title={draft.student.name}
            rows={[
              { label: 'Organization code', value: schoolCode },
              { label: 'Username', value: done.username },
              { label: 'Temporary password', value: done.tempPassword, secret: true },
              ...(done.guardian
                ? [
                    {
                      label: 'Guardian sign-in',
                      value: done.guardian.email ?? done.guardian.username ?? '',
                    },
                    done.guardian.tempPassword
                      ? {
                          label: 'Guardian password',
                          value: done.guardian.tempPassword,
                          secret: true,
                        }
                      : {
                          label: 'Guardian',
                          value: 'Already has an account (sibling): same sign-in as before',
                        },
                  ]
                : []),
            ]}
          />
        )}
      </section>
    );

  return (
    <form className="form card card-body" onSubmit={submit}>
      <h2>Student</h2>
      <FieldInput
        fd={{
          name: 'name',
          label: 'Full name',
          required: true,
          maxLength: 100,
          defaultValue: draft.student.name,
        }}
      />
      <FieldInput
        fd={{
          name: 'username',
          label: 'Username',
          required: true,
          maxLength: 30,
          defaultValue: draft.student.username,
          hint: '3 to 30 letters, numbers, dot, dash or underscore. The student signs in with it.',
        }}
      />
      <FieldInput
        fd={{
          name: 'semail',
          label: "Student's email (optional)",
          type: 'email',
          maxLength: 254,
          hint: 'They confirm it when they first sign in.',
        }}
      />
      <FieldInput
        fd={{
          name: 'sphone',
          label: "Student's phone (optional)",
          type: 'tel',
          hint: 'They confirm it when they first sign in.',
        }}
      />
      {classes.length > 0 && (
        <>
          <FieldInput
            fd={{
              name: 'classId',
              label: draft.desiredClass ? `Class (they asked for: ${draft.desiredClass})` : 'Class',
              type: 'select',
              options: classes.map((c) => ({ value: c.id, label: c.name })),
            }}
          />
          <FieldInput
            fd={{
              name: 'rollNo',
              label: 'Roll no.',
              maxLength: 20,
              hint: 'Needed when you choose a class.',
            }}
          />
        </>
      )}
      {customFields.map((fd) => (
        <FieldInput key={fd.key} fd={customFormFields([fd])[0] as never} />
      ))}
      <h2>Guardian</h2>
      <FieldInput
        fd={{
          name: 'gname',
          label: "Guardian's name",
          required: true,
          maxLength: 100,
          defaultValue: draft.guardian.name,
        }}
      />
      <FieldInput
        fd={{
          name: 'gemail',
          label: "Guardian's email (optional)",
          type: 'email',
          maxLength: 254,
          defaultValue: draft.guardian.email,
          hint: 'A guardian who already has an account here (a sibling) is reused. Without an email, Edura makes them a username.',
        }}
      />
      <FieldInput
        fd={{
          name: 'gphone',
          label: "Guardian's mobile (optional)",
          type: 'tel',
          defaultValue: draft.guardian.phone,
        }}
      />
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Enrolling…' : 'Enrol student'}
        </button>
        <Link className="btn secondary" href={`/admissions/enquiries/${enquiryId}`}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
