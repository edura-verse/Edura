import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

type Row = { action: string; meta: Record<string, unknown> | null; entityId: string | null };
const audit = async (action: string) =>
  (await h.ok<Row[]>(h.call('GET', `/audit?action=${action}&limit=50`, h.adminA))).filter(
    (r) => r.action === action,
  );

async function voucherFor(userId: string) {
  await h.ok(
    h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'Tuition fee',
      amountPkr: 5000,
      dueOn: '2030-01-10',
      studentUserIds: [userId],
    }),
    201,
  );
  const list = await h.ok<{ id: string; studentUserId: string; voucherNo: number }[]>(
    h.call('GET', '/fees/vouchers', h.adminA),
  );
  return list.find((x) => x.studentUserId === userId) as { id: string; voucherNo: number };
}

describe('history of money, marks and profiles', () => {
  it('records a payment and a fee adjustment with the voucher number and before/after', async () => {
    const k = await h.student(h.adminA);
    const v = await voucherFor(k.userId);
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, h.adminA, {
        amountPkr: 1000,
        receivedOn: '2026-12-01',
        method: 'cash',
      }),
      201,
    );
    const pay = (await audit('fees.payment_recorded')).find((r) => r.entityId === v.id);
    expect(pay?.meta).toMatchObject({ voucherNo: v.voucherNo, amountMinor: 100000 });

    await h.ok(
      h.call('POST', `/finance/vouchers/${v.id}/adjustments`, h.adminA, {
        kind: 'discount',
        amountMinor: 50000,
        reason: 'Sibling',
      }),
      201,
    );
    const row = (await audit('finance.adjustment_added')).find((r) => r.entityId === v.id);
    expect(row?.meta).toMatchObject({
      voucherNo: v.voucherNo,
      studentUserId: k.userId,
      reason: 'Sibling',
      changes: { discountMinor: [0, 50000], totalMinor: [500000, 450000] },
    });
  }, 60_000);

  it('records structures, ledger entries and late fees by name and amount', async () => {
    const s = await h.ok<{ id: string }>(
      h.call('POST', '/finance/structures', h.adminA, {
        name: 'Bus',
        kind: 'transport',
        amountMinor: 120000,
      }),
      201,
    );
    expect((await audit('finance.structure_created')).at(0)?.meta).toMatchObject({
      name: 'Bus',
      amountMinor: 120000,
    });
    await h.ok(h.call('PATCH', `/finance/structures/${s.id}`, h.adminA, { active: false }), 204);
    expect((await audit('finance.structure_active_set')).at(0)?.meta).toMatchObject({
      name: 'Bus',
      active: false,
    });

    const l = await h.ok<{ id: string }>(
      h.call('POST', '/finance/ledger', h.adminA, {
        kind: 'expense',
        category: 'Stationery',
        amountMinor: 75000,
        onDate: '2026-12-01',
      }),
      201,
    );
    expect((await audit('finance.ledger_added')).at(0)?.meta).toMatchObject({
      kind: 'expense',
      category: 'Stationery',
      amountMinor: 75000,
    });
    await h.ok(
      h.call('POST', `/finance/ledger/${l.id}/void`, h.adminA, { reason: 'Entered twice' }),
      204,
    );
    expect((await audit('finance.ledger_voided')).at(0)?.meta).toMatchObject({
      reason: 'Entered twice',
    });

    await h.ok(h.call('POST', '/finance/late-fees', h.adminA, { amountMinor: 20000 }));
    expect((await audit('finance.late_fees_applied')).at(0)?.meta).toMatchObject({
      amountMinor: 20000,
      count: expect.any(Number),
    });
  }, 60_000);

  it('records changed fields of a student profile, hiding sealed contact details', async () => {
    const k = await h.student(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, {
        admissionNo: 'ADM-9',
        phone: '0300 1111111',
      }),
      204,
    );
    const mine = () =>
      audit('people.student_profile_updated').then((r) => r.filter((x) => x.entityId === k.userId));
    const [row] = await mine();
    expect(row?.meta?.changes).toEqual({ admissionNo: [null, 'ADM-9'], phone: ['•', '•'] });
    expect(row?.meta?.name).toMatch(/^Kid /);
    // Saving the same values again changes nothing, so nothing is logged.
    await h.ok(
      h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, {
        admissionNo: 'ADM-9',
        phone: '0300 1111111',
      }),
      204,
    );
    expect(await mine()).toHaveLength(1);
  }, 60_000);

  it('records changed fields of a staff profile, hiding the salary', async () => {
    const t = await h.teacher(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/staff/${t.userId}/profile`, h.adminA, {
        designation: 'Head of Maths',
        salaryMinor: 250000,
      }),
      204,
    );
    const row = (await audit('people.staff_profile_updated')).find((r) => r.entityId === t.userId);
    expect(row?.meta?.changes).toEqual({
      designation: [null, 'Head of Maths'],
      salaryMinor: ['•', '•'],
    });
    expect(row?.meta?.name).toBe('Teach Er');
  }, 60_000);

  it('records only the marks that changed, with before and after, and each step of the exam', async () => {
    const c = h.adminA;
    const year = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', c, {
        name: 'Audit year',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        isCurrent: true,
      }),
      201,
    );
    const sec = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', c, { name: 'Audit', sessionId: year.id }),
      201,
    );
    const klass = await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', c, { sectionId: sec.id, name: 'Audit class' }),
      201,
    );
    const maths = await h.ok<{ id: string }>(
      h.call('POST', '/academics/subjects', c, { name: 'Audit Maths' }),
      201,
    );
    const a = await h.student(c);
    const b = await h.student(c);
    await h.ok(
      h.call('POST', `/academics/classes/${klass.id}/students`, c, {
        studentUserIds: [a.userId, b.userId],
      }),
    );
    const ex = await h.ok<{ id: string }>(
      h.call('POST', '/results/exams', c, {
        name: 'Audit midterm',
        type: 'midterm',
        sessionId: year.id,
        classId: klass.id,
        papers: [{ subjectId: maths.id, maxMarks: 100, passMarks: 33 }],
      }),
      201,
    );
    expect((await audit('results.exam_created')).at(0)?.meta).toMatchObject({
      exam: 'Audit midterm',
    });
    const save = (marks: unknown[]) =>
      h.ok(h.call('PUT', `/results/exams/${ex.id}/marks`, c, { subjectId: maths.id, marks }));
    await save([{ studentUserId: a.userId, marks: 40 }]);
    await save([
      { studentUserId: a.userId, marks: 45 },
      { studentUserId: b.userId, marks: null, absent: true },
    ]);
    // Same values again: nothing changed, nothing logged.
    await save([{ studentUserId: a.userId, marks: 45 }]);
    const saved = (await audit('results.marks_saved')).filter((r) => r.entityId === ex.id);
    expect(saved).toHaveLength(2);
    // Newest first.
    expect(saved[0]?.meta).toMatchObject({ exam: 'Audit midterm', subject: 'Audit Maths' });
    expect(saved[0]?.meta?.marks).toEqual([
      { studentUserId: a.userId, student: `Kid ${a.username}`, from: 40, to: 45 },
      { studentUserId: b.userId, student: `Kid ${b.username}`, from: null, to: 'absent' },
    ]);

    await h.ok(h.call('POST', `/results/exams/${ex.id}/submit`, c, {}), 204);
    expect(
      (await audit('results.exam_submitted')).find((r) => r.entityId === ex.id)?.meta,
    ).toMatchObject({
      exam: 'Audit midterm',
    });
    await h.ok(h.call('POST', `/results/exams/${ex.id}/return`, c, {}), 204);
    expect((await audit('results.exam_returned')).find((r) => r.entityId === ex.id)).toBeTruthy();
  }, 90_000);

  it('records the grading scale before and after', async () => {
    await h.ok(
      h.call('PUT', '/results/grading-scale', h.adminA, {
        bands: [
          { minPercent: 50, grade: 'P' },
          { minPercent: 0, grade: 'F' },
        ],
      }),
      204,
    );
    const row = (await audit('results.bands_saved')).at(0);
    expect(row?.meta?.changes).toMatchObject({
      gradingScale: [expect.any(String), 'P 50%+, F 0%+'],
    });
  }, 60_000);
  it('keeps the name of things that were deleted', async () => {
    const c = h.adminA;
    const sec = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', c, { name: 'Gone section' }),
      201,
    );
    await h.ok(h.call('DELETE', `/academics/sections/${sec.id}`, c), 204);
    const ev = await h.ok<{ id: string }>(
      h.call('POST', '/calendar', c, {
        title: 'Gone sports day',
        startsOn: '2030-01-01',
        endsOn: '2030-01-01',
      }),
      201,
    );
    await h.ok(h.call('DELETE', `/calendar/${ev.id}`, c), 204);
    const per = await h.ok<{ id: string }>(
      h.call('POST', '/timetable/periods', c, {
        periodNo: 29,
        name: 'Gone period',
        startsAt: '07:00',
        endsAt: '07:40',
      }),
      201,
    );
    await h.ok(h.call('DELETE', `/timetable/periods/${per.id}`, c), 204);
    const log = await h.ok<{ rows: { text: string }[] }>(h.call('GET', '/audit/log?limit=60', c));
    const text = log.rows.map((r) => r.text);
    expect(text).toContain('alpha owner deleted the section Gone section');
    expect(text).toContain('alpha owner deleted the calendar event Gone sports day');
    expect(text).toContain('alpha owner deleted the timetable period Gone period');
  }, 60_000);
});
