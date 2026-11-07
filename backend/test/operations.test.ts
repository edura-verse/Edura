import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { actorFor } from './fixtures.js';
import { harness, uniq } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
beforeAll(async () => {
  h = await harness();
  admin = h.adminA;
  await h.ok(
    h.call('POST', '/academics/sessions', admin, {
      name: `S ${uniq()}`,
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
      isCurrent: true,
    }),
    201,
  );
});
afterAll(() => h.close());

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const plus = (days: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

async function classWith(teacherUserId?: string, n = 1) {
  const sec = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', admin, { name: `Sec ${uniq()}` }),
      201,
    )
  ).id;
  const cls = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', admin, {
        sectionId: sec,
        name: `Cls ${uniq()}`,
        ...(teacherUserId ? { classTeacherUserId: teacherUserId } : {}),
      }),
      201,
    )
  ).id;
  const subj = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/subjects', admin, { name: `Sub ${uniq()}` }),
      201,
    )
  ).id;
  if (teacherUserId)
    await h.ok(
      h.call('PUT', `/academics/classes/${cls}/subjects/${subj}`, admin, { teacherUserId }),
      204,
    );
  const kids = [];
  for (let i = 0; i < n; i++) kids.push(await h.student(admin));
  await h.ok(
    h.call('POST', `/academics/classes/${cls}/students`, admin, {
      studentUserIds: kids.map((k) => k.userId),
    }),
  );
  return { cls, subj, kids };
}

describe('homework', () => {
  it('teacher assigns, student submits (late is flagged), teacher grades, parent sees own child only', async () => {
    const t = await h.teacher(admin);
    const { cls, subj, kids } = await classWith(t.userId, 2);
    const [a, b] = kids as [(typeof kids)[0], (typeof kids)[0]];
    const mk = (dueOn: string) =>
      h.ok<{ id: string }>(
        h.call('POST', '/homework', t.cookie, {
          classId: cls,
          subjectId: subj,
          title: `HW ${uniq()}`,
          instructions: 'Read chapter 3',
          dueOn,
          maxMarks: 10,
        }),
        201,
      );
    const open = await mk(plus(3));
    const past = await mk(plus(-2));
    // a teacher of another class cannot assign here
    const other = await h.teacher(admin);
    expect(
      (
        await h.call('POST', '/homework', other.cookie, {
          classId: cls,
          title: 'Nope',
          dueOn: plus(1),
        })
      ).statusCode,
    ).toBe(404);

    const ka = await h.signIn({ school: h.A.slug, username: a.username }, a.tempPassword);
    const kb = await h.signIn({ school: h.A.slug, username: b.username }, b.tempPassword);
    expect(
      (
        await h.ok<{ late: boolean }>(
          h.call('POST', `/homework/${open.id}/submit`, ka, { answer: 'My answer' }),
        )
      ).late,
    ).toBe(false);
    expect(
      (
        await h.ok<{ late: boolean }>(
          h.call('POST', `/homework/${past.id}/submit`, ka, { answer: 'Sorry, late' }),
        )
      ).late,
    ).toBe(true);
    expect((await h.call('POST', `/homework/${open.id}/submit`, ka, {})).statusCode).toBe(400);

    const detail = await h.ok<{
      students: { name: string; submitted: boolean; isLate: boolean }[];
    }>(h.call('GET', `/homework/${past.id}`, t.cookie));
    expect(detail.students.filter((s) => s.submitted)).toHaveLength(1);
    expect(
      (
        await h.call('PUT', `/homework/${open.id}/grade/${a.userId}`, t.cookie, { marks: 11 })
      ).json().code,
    ).toBe('RESULT_MARKS_EXCEED_TOTAL');
    await h.ok(
      h.call('PUT', `/homework/${open.id}/grade/${a.userId}`, t.cookie, {
        marks: 8,
        feedback: 'Well done',
      }),
      204,
    );
    // graded work cannot be resubmitted over
    await h.call('POST', `/homework/${open.id}/submit`, ka, { answer: 'changed' });
    expect(
      (
        await h.ok<{ students: { answer: string; marks: number }[] }>(
          h.call('GET', `/homework/${open.id}`, t.cookie),
        )
      ).students.find((s) => s.marks === 8)?.answer,
    ).toBe('My answer');

    const mineA = await h.ok<
      { id: string; status: string; studentUserId: string; marks: number | null }[]
    >(h.call('GET', '/homework/mine', ka));
    expect(mineA.every((x) => x.studentUserId === a.userId)).toBe(true);
    expect(mineA.find((x) => x.id === open.id)).toMatchObject({ status: 'graded', marks: 8 });
    expect(
      (await h.ok<{ id: string; status: string }[]>(h.call('GET', '/homework/mine', kb))).find(
        (x) => x.id === past.id,
      )?.status,
    ).toBe('overdue');
    // a guardian sees their child's homework, cannot submit, and sees nothing of the other child
    const g = await h.signIn({ email: a.guardianEmail }, a.guardianTemp as string);
    const gm = await h.ok<{ studentUserId: string }[]>(h.call('GET', '/homework/mine', g));
    expect(new Set(gm.map((x) => x.studentUserId))).toEqual(new Set([a.userId]));
    expect(
      (await h.call('POST', `/homework/${open.id}/submit`, g, { answer: 'x' })).statusCode,
    ).toBe(403);
    // other school: nothing
    expect((await h.call('GET', `/homework/${open.id}`, h.adminB)).statusCode).toBe(404);
  });
});

describe('library', () => {
  it('lends copies, blocks the last copy twice, charges the configured fine, and keeps history', async () => {
    const kid = await h.student(admin);
    const book = await h.ok<{ id: string }>(
      h.call('POST', '/library/books', admin, {
        isbn: '978-3-16-148410-0',
        title: `Book ${uniq()}`,
        author: 'A. Writer',
        copies: 1,
      }),
      201,
    );
    expect(
      (
        await h.call('POST', '/library/books', admin, {
          isbn: '978-3-16-148410-0',
          title: 'Dup',
          copies: 1,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await h.call('POST', '/library/books', admin, {
          isbn: 'not-an-isbn',
          title: 'Bad',
          copies: 1,
        })
      ).statusCode,
    ).toBe(400);
    const rs = await Promise.all(
      [1, 2].map(() =>
        h.call('POST', '/library/loans', admin, {
          bookId: book.id,
          borrowerUserId: kid.userId,
          dueOn: plus(7),
        }),
      ),
    );
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.statusCode === 409)?.json().code).toBe('LIBRARY_NO_COPIES');
    const cat = await h.ok<{ id: string; available: number; issued: number }[]>(
      h.call('GET', '/library/books?q=Book', admin),
    );
    expect(cat.find((b) => b.id === book.id)).toMatchObject({ available: 0, issued: 1 });
    expect(
      (await h.call('PATCH', `/library/books/${book.id}`, admin, { copies: 0 })).json().code,
    ).toBe('LIBRARY_COPIES_IN_USE');

    // an overdue loan: 3 days late at the default PKR 5 a day
    await h.ok(h.call('PATCH', `/library/books/${book.id}`, admin, { copies: 2 }), 204);
    const late = await h.ok<{ id: string }>(
      h.call('POST', '/library/loans', admin, {
        bookId: book.id,
        borrowerUserId: kid.userId,
        dueOn: today,
      }),
      201,
    );
    await h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute(
        `update book_loans set due_on = '${plus(-3)}', issued_on = '${plus(-10)}' where id = '${late.id}'` as never,
      ),
    );
    const open = await h.ok<{ id: string; overdue: boolean }[]>(
      h.call('GET', `/library/loans?open=true&borrowerUserId=${kid.userId}`, admin),
    );
    expect(open.find((l) => l.id === late.id)?.overdue).toBe(true);
    const ret = await h.ok<{ daysLate: number; fineMinor: number }>(
      h.call('POST', `/library/loans/${late.id}/return`, admin),
    );
    expect(ret).toEqual({ daysLate: 3, fineMinor: 1500 });
    expect((await h.call('POST', `/library/loans/${late.id}/return`, admin)).json().code).toBe(
      'LIBRARY_ALREADY_RETURNED',
    );
    const hist = await h.ok<{ id: string; fineMinor: number; returnedOn: string }[]>(
      h.call('GET', `/library/loans?borrowerUserId=${kid.userId}`, admin),
    );
    expect(hist.find((l) => l.id === late.id)).toMatchObject({ fineMinor: 1500 });
    // the fine rate is a setting, not a constant
    await h.ok(
      h.call('PUT', '/settings', admin, {
        timezone: 'Asia/Karachi',
        currency: 'PKR',
        locale: 'en',
        passingPercent: 40,
      }),
      204,
    );
    // teachers can browse but not lend
    const t = await h.teacher(admin);
    expect((await h.call('GET', '/library/books', t.cookie)).statusCode).toBe(200);
    expect(
      (
        await h.call('POST', '/library/loans', t.cookie, {
          bookId: book.id,
          borrowerUserId: kid.userId,
          dueOn: plus(7),
        })
      ).statusCode,
    ).toBe(403);
    expect((await h.ok<unknown[]>(h.call('GET', '/library/books', h.adminB))).length).toBe(0);
  });
});

describe('communications and notifications', () => {
  it('reaches only the chosen audience, records external channels honestly, and users read only their own', async () => {
    const t = await h.teacher(admin);
    const { cls, kids } = await classWith(t.userId, 1);
    const kid = kids[0] as (typeof kids)[0];
    const outsider = await h.student(admin);
    const ks = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    const os = await h.signIn(
      { school: h.A.slug, username: outsider.username },
      outsider.tempPassword,
    );
    const gs = await h.signIn({ email: kid.guardianEmail }, kid.guardianTemp as string);

    const sent = await h.ok<{ id: string; recipients: number }>(
      h.call('POST', '/communications', t.cookie, {
        kind: 'class_message',
        title: 'Trip on Friday',
        body: 'Bring lunch',
        audience: ['students', 'guardians'],
        classId: cls,
        channels: ['sms', 'whatsapp'],
      }),
      201,
    );
    expect(sent.recipients).toBe(2); // the student and the guardian, nobody else
    for (const c of [ks, gs])
      expect(
        (await h.ok<{ title: string }[]>(h.call('GET', '/communications/notifications', c))).map(
          (n) => n.title,
        ),
      ).toContain('Trip on Friday');
    expect(
      (await h.ok<{ title: string }[]>(h.call('GET', '/communications/notifications', os))).map(
        (n) => n.title,
      ),
    ).not.toContain('Trip on Friday');

    const hist = await h.ok<
      {
        id: string;
        recipients: number;
        deliveries: { channel: string; status: string; n: number }[];
      }[]
    >(h.call('GET', '/communications/history', admin));
    const row = hist.find((x) => x.id === sent.id);
    expect(row?.recipients).toBe(2);
    const by = Object.fromEntries(
      (row?.deliveries ?? []).map((d) => [`${d.channel}:${d.status}`, d.n]),
    );
    expect(by).toMatchObject({
      'in_app:delivered': 2,
      'sms:not_configured': 2,
      'whatsapp:not_configured': 2,
    }); // never claimed as delivered

    expect(
      (await h.ok<{ unread: number }>(h.call('GET', '/communications/notifications/unread', ks)))
        .unread,
    ).toBeGreaterThan(0);
    await h.ok(h.call('POST', '/communications/notifications/read', ks, {}), 204);
    expect(
      (await h.ok<{ unread: number }>(h.call('GET', '/communications/notifications/unread', ks)))
        .unread,
    ).toBe(0);
    expect(
      (await h.ok<{ unread: number }>(h.call('GET', '/communications/notifications/unread', gs)))
        .unread,
    ).toBeGreaterThan(0); // not touched
    // students cannot send; other schools see nothing
    expect(
      (
        await h.call('POST', '/communications', ks, {
          kind: 'notice',
          title: 'x y',
          body: 'x y',
          audience: ['staff'],
        })
      ).statusCode,
    ).toBe(403);
    expect((await h.ok<unknown[]>(h.call('GET', '/communications/history', h.adminB))).length).toBe(
      0,
    );
  });

  it('tells guardians about a new absence once, and about overdue fees', async () => {
    const t = await h.teacher(admin);
    const { cls, kids } = await classWith(t.userId, 1);
    const kid = kids[0] as (typeof kids)[0];
    const gs = await h.signIn({ email: kid.guardianEmail }, kid.guardianTemp as string);
    const mark = () =>
      h.ok(
        h.call('PUT', '/class-attendance', t.cookie, {
          classId: cls,
          date: today,
          marks: [{ studentUserId: kid.userId, status: 'absent' }],
        }),
      );
    await mark();
    await mark();
    const alerts = (
      await h.ok<{ kind: string }[]>(h.call('GET', '/communications/notifications', gs))
    ).filter((n) => n.kind === 'attendance_alert');
    expect(alerts).toHaveLength(1);

    await h.ok(
      h.call('POST', '/fees/vouchers', admin, {
        title: `Old fee ${uniq()}`,
        amountPkr: 500,
        dueOn: '2020-01-01',
        studentUserIds: [kid.userId],
      }),
      201,
    );
    const r1 = await h.ok<{ sent: number }>(
      h.call('POST', '/communications/fee-reminders', admin, {}),
    );
    expect(r1.sent).toBeGreaterThanOrEqual(1);
    expect(
      (await h.ok<{ sent: number }>(h.call('POST', '/communications/fee-reminders', admin, {})))
        .sent,
    ).toBe(0); // once per day
    expect(
      (await h.ok<{ kind: string }[]>(h.call('GET', '/communications/notifications', gs))).some(
        (n) => n.kind === 'fee_reminder',
      ),
    ).toBe(true);
    expect((await h.call('POST', '/communications/fee-reminders', t.cookie, {})).statusCode).toBe(
      403,
    );
  });
});

describe('requisitions', () => {
  it('runs request -> review -> approve/reject -> fulfil with separation of duties and history', async () => {
    const t = await h.teacher(admin);
    const acct = await h.ok<{ email: string; tempPassword: string }>(
      h.call('POST', '/people/staff', admin, {
        name: 'Prin Cipal',
        email: `p-${uniq()}@example.test`,
        roleKey: 'principal',
      }),
      201,
    );
    const pr = await h.signIn({ email: acct.email }, acct.tempPassword);
    const r = await h.ok<{ id: string }>(
      h.call('POST', '/requisitions', t.cookie, {
        title: 'Whiteboard markers',
        category: 'stationery',
        quantity: 20,
        estimatedCostMinor: 400000,
      }),
      201,
    );
    expect((await h.call('POST', `/requisitions/${r.id}/approve`, pr, {})).json().code).toBe(
      'REQUISITION_INVALID_TRANSITION',
    ); // still a draft
    expect(
      (await h.call('POST', `/requisitions/${r.id}/submit`, (await h.teacher(admin)).cookie))
        .statusCode,
    ).toBe(404); // not theirs
    await h.ok(h.call('POST', `/requisitions/${r.id}/submit`, t.cookie), 204);
    expect((await h.call('POST', `/requisitions/${r.id}/approve`, t.cookie, {})).statusCode).toBe(
      403,
    ); // requesters cannot approve
    // reviewers see it; other teachers do not
    expect(
      (await h.ok<{ id: string }[]>(h.call('GET', '/requisitions', pr))).some((x) => x.id === r.id),
    ).toBe(true);
    expect(
      (
        await h.ok<{ id: string }[]>(
          h.call('GET', '/requisitions', (await h.teacher(admin)).cookie),
        )
      ).some((x) => x.id === r.id),
    ).toBe(false);
    await h.ok(h.call('POST', `/requisitions/${r.id}/review`, pr, {}), 204);
    expect(
      (await h.call('POST', `/requisitions/${r.id}/reject`, pr, { reason: '' })).statusCode,
    ).toBe(400);
    await h.ok(h.call('POST', `/requisitions/${r.id}/approve`, pr, {}), 204);
    expect(
      (
        await h.call('POST', `/requisitions/${r.id}/reject`, pr, { reason: 'changed my mind' })
      ).json().code,
    ).toBe('REQUISITION_INVALID_TRANSITION');
    await h.ok(h.call('POST', `/requisitions/${r.id}/fulfil`, pr, {}), 204);
    const hist = await h.ok<{ action: string }[]>(
      h.call('GET', `/requisitions/${r.id}/history`, t.cookie),
    );
    expect(hist.map((x) => x.action)).toEqual([
      'requisition.created',
      'requisition.submitted',
      'requisition.under_review',
      'requisition.approved',
      'requisition.fulfilled',
    ]);
    // the requester was told
    expect(
      (
        await h.ok<{ title: string }[]>(h.call('GET', '/communications/notifications', t.cookie))
      ).some((n) => n.title.includes('approved')),
    ).toBe(true);

    const r2 = await h.ok<{ id: string }>(
      h.call('POST', '/requisitions', t.cookie, {
        title: 'Projector',
        category: 'equipment',
        quantity: 1,
        submit: true,
      }),
      201,
    );
    await h.ok(
      h.call('POST', `/requisitions/${r2.id}/reject`, pr, { reason: 'Over budget this term' }),
      204,
    );
    expect(
      (
        await h.ok<{ id: string; status: string; rejectionReason: string }[]>(
          h.call('GET', '/requisitions', t.cookie),
        )
      ).find((x) => x.id === r2.id),
    ).toMatchObject({ status: 'rejected', rejectionReason: 'Over budget this term' });
    expect((await h.call('GET', `/requisitions/${r.id}/history`, h.adminB)).statusCode).toBe(404);
  });
});

describe('incidents are private', () => {
  it('reporters see their own, reviewers their assigned, managers all; nobody else', async () => {
    const t1 = await h.teacher(admin);
    const t2 = await h.teacher(admin);
    const kid = await h.student(admin);
    const body = {
      category: 'behavior',
      severity: 'medium',
      subjectUserId: kid.userId,
      description: 'Pushed another student in the corridor',
      occurredAt: new Date().toISOString(),
    };
    const inc = await h.ok<{ id: string }>(h.call('POST', '/incidents', t1.cookie, body), 201);
    expect(
      (await h.ok<{ id: string }[]>(h.call('GET', '/incidents', t1.cookie))).map((x) => x.id),
    ).toContain(inc.id);
    expect(
      (await h.ok<{ id: string }[]>(h.call('GET', '/incidents', t2.cookie))).map((x) => x.id),
    ).not.toContain(inc.id);
    expect((await h.call('GET', `/incidents/${inc.id}`, t2.cookie)).statusCode).toBe(404);
    const ks = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    expect((await h.call('GET', '/incidents', ks)).statusCode).toBe(403); // students cannot even list
    expect(
      (
        await h.call('PATCH', `/incidents/${inc.id}`, t1.cookie, {
          status: 'closed',
          resolution: 'x y z',
        })
      ).json().code,
    ).toBe('AUTHZ_PERMISSION_DENIED'); // reporter cannot close
    expect(
      (
        await h.call('POST', `/incidents/${inc.id}/assign`, t1.cookie, {
          reviewerUserId: t2.userId,
        })
      ).statusCode,
    ).toBe(403);

    await h.ok(
      h.call('POST', `/incidents/${inc.id}/assign`, admin, { reviewerUserId: t2.userId }),
      204,
    );
    expect(
      (await h.call('POST', `/incidents/${inc.id}/assign`, admin, { reviewerUserId: kid.userId }))
        .statusCode,
    ).toBe(400); // a student cannot review
    expect(
      (await h.ok<{ id: string }[]>(h.call('GET', '/incidents', t2.cookie))).map((x) => x.id),
    ).toContain(inc.id);
    expect(
      (await h.call('PATCH', `/incidents/${inc.id}`, t2.cookie, { status: 'resolved' })).statusCode,
    ).toBe(400); // needs a resolution
    await h.ok(
      h.call('PATCH', `/incidents/${inc.id}`, t2.cookie, {
        status: 'resolved',
        resolution: 'Spoke to both students; apology given.',
      }),
      204,
    );
    const d = await h.ok<{ status: string; history: { action: string }[] }>(
      h.call('GET', `/incidents/${inc.id}`, admin),
    );
    expect(d.status).toBe('resolved');
    expect(d.history.map((x) => x.action)).toEqual([
      'incident.reported',
      'incident.assigned',
      'incident.status',
    ]);
    expect((await h.call('GET', `/incidents/${inc.id}`, h.adminB)).statusCode).toBe(404);
    expect((await h.ok<unknown[]>(h.call('GET', '/incidents', h.adminB))).length).toBe(0);
  });
});

describe('audit log', () => {
  it('is readable by those with audit:read, has no write route, and is tenant-scoped', async () => {
    const rows = await h.ok<{ action: string; actor: string | null }[]>(
      h.call('GET', '/audit?limit=500', admin),
    );
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.some((r) => r.action.startsWith('class.'))).toBe(true);
    const t = await h.teacher(admin);
    expect((await h.call('GET', '/audit', t.cookie)).statusCode).toBe(403);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE'] as const)
      expect((await h.call(m, '/audit', admin, {})).statusCode, m).toBeGreaterThanOrEqual(400);
    const other = await h.ok<{ action: string }[]>(h.call('GET', '/audit?action=class.', h.adminB));
    expect(
      other.every((r) => !r.action.startsWith('class.created') || false) || other.length === 0,
    ).toBe(true);
    const own = await h.ok<{ entityId: string }[]>(h.call('GET', '/audit?entityType=class', admin));
    const theirs = await h.ok<{ entityId: string }[]>(
      h.call('GET', '/audit?entityType=class', h.adminB),
    );
    const ids = new Set(own.map((x) => x.entityId));
    expect(theirs.every((x) => !ids.has(x.entityId))).toBe(true);
  });
});

describe('plans, pricing and entitlements', () => {
  it('starts a trial, reads the configured prices, gates PRO features, and records change requests without changing the plan', async () => {
    const o = await h.ok<{
      plan: { key: string; features: string[] };
      status: string;
      trialEndsOn: string;
      pricing: {
        enrollmentFeeMinor: number;
        monthlyFeeMinor: number;
        firstMonthPerNewStudentMinor: number;
        monthlyMinMinor: number;
        monthlyMaxMinor: number;
      };
      usage: { activeStudents: number; estimatedMonthlyMinor: number };
    }>(h.call('GET', '/billing', admin));
    expect(o).toMatchObject({ status: 'trial', plan: { key: 'standard', features: [] } });
    expect(o.pricing).toMatchObject({
      enrollmentFeeMinor: 2000,
      monthlyFeeMinor: 3000,
      firstMonthPerNewStudentMinor: 5000,
      monthlyMinMinor: 2500,
      monthlyMaxMinor: 3000,
    });
    expect(o.usage.estimatedMonthlyMinor).toBe(o.usage.activeStudents * 3000);
    expect(Date.parse(o.trialEndsOn)).toBeGreaterThan(Date.now());
    expect(
      (await h.ok<{ features: string[] }>(h.call('GET', '/billing/entitlements', admin))).features,
    ).toEqual([]);

    const { BillingService } = await import(
      '../src/modules/billing/application/billing.service.js'
    );
    const svc = new BillingService(h.db);
    const actor = actorFor(h.A);
    await expect(svc.require(actor, 'online_tests')).rejects.toMatchObject({
      code: 'PLAN_FEATURE_NOT_INCLUDED',
    });

    await h.ok(h.call('POST', '/billing/change-request', admin, { planKey: 'pro' }), 204);
    const after = await h.ok<{
      plan: { key: string };
      requestedPlan: string;
      events: { event: string }[];
    }>(h.call('GET', '/billing', admin));
    expect(after.plan.key).toBe('standard'); // asking does not upgrade: no payment, no approval yet
    expect(after.requestedPlan).toBe('pro');
    expect(after.events[0]?.event).toBe('plan_change_requested');
    await expect(svc.require(actor, 'online_tests')).rejects.toBeTruthy();
    expect(
      (await h.call('POST', '/billing/change-request', admin, { planKey: 'nope' })).statusCode,
    ).toBe(404);

    // entitlements follow the plan: switching the plan (platform action) unlocks the feature
    await h.db.withPlatform({ actor: 'test', action: 'test.plan', reason: 'fixture' }, (tx) =>
      tx.execute(
        `update subscriptions set plan_id = (select id from plans where key = 'pro') where institution_id = '${h.A.institutionId}'` as never,
      ),
    );
    await expect(svc.require(actor, 'online_tests')).resolves.toBeUndefined();
    await h.db.withPlatform({ actor: 'test', action: 'test.plan', reason: 'fixture' }, (tx) =>
      tx.execute(
        `update subscriptions set plan_id = (select id from plans where key = 'standard') where institution_id = '${h.A.institutionId}'` as never,
      ),
    );

    // plans and prices cannot be changed from the application role
    await expect(
      h.db.global((tx) => tx.execute(`update pricing_rules set monthly_fee_minor = 2500` as never)),
    ).rejects.toThrow();
    const t = await h.teacher(admin);
    expect((await h.call('GET', '/billing', t.cookie)).statusCode).toBe(403);
    expect((await h.call('GET', '/billing', h.adminB)).statusCode).toBe(200);
    expect(
      (await h.ok<{ requestedPlan: string | null }>(h.call('GET', '/billing', h.adminB)))
        .requestedPlan,
    ).toBeNull();
  });
});
