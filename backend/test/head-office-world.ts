import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { PASSWORD } from './fixtures.js';
import { type harness, uniq } from './harness.js';
import { made } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;

/** Platform-role fixture writer (row-level security allows it everywhere; nothing here is an API path). */
export const asPlatform = <T>(
  h: H,
  fn: (tx: Parameters<Parameters<H['db']['withPlatform']>[1]>[0]) => Promise<T>,
) => h.db.withPlatform({ actor: 't', action: 't', reason: 'head office fixture' }, fn);

export async function ownerIn(h: H, institutionId: string) {
  const first = (await h.login({ email: h.A.ownerEmail, password: PASSWORD })).cookie;
  const r = await h.call('POST', '/auth/switch', first, { institutionId });
  expect(r.statusCode, r.body).toBe(200);
  return `edura_session=${r.cookies.find((c) => c.name === 'edura_session')?.value}`;
}

export interface Inst {
  id: string;
  cookie: string;
  campusId: string;
  classId: string;
  sessionId: string;
  students: string[];
}

/** One institute with a year, a class and `kids` active students enrolled in it (built through the API). */
export async function buildInstitute(
  h: H,
  id: string,
  cookie: string,
  kids: number,
): Promise<Inst> {
  const session = await made<{ id: string }>(
    h.call('POST', '/academics/sessions', cookie, {
      name: `Year ${uniq()}`,
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      isCurrent: true,
    }),
  );
  const section = await made<{ id: string }>(
    h.call('POST', '/academics/sections', cookie, { name: 'Primary' }),
  );
  const klass = await made<{ id: string }>(
    h.call('POST', '/academics/classes', cookie, { sectionId: section.id, name: 'Class 5' }),
  );
  const students: string[] = [];
  for (let i = 0; i < kids; i++) students.push((await h.student(cookie)).userId);
  await made(
    h.call('POST', `/academics/classes/${klass.id}/students`, cookie, { studentUserIds: students }),
  );
  const campus = await asPlatform(h, (tx) =>
    tx.execute<{ id: string }>(
      sql`select id from campuses where institution_id = ${id} order by created_at limit 1`,
    ),
  );
  return {
    id,
    cookie,
    campusId: campus.rows[0]?.id as string,
    classId: klass.id,
    sessionId: session.id,
    students,
  };
}

export const attend = (h: H, i: Inst, rows: [number, string, string][]) =>
  asPlatform(h, async (tx) => {
    const by = i.students[0] as string;
    for (const [s, day, status] of rows)
      await tx.execute(sql`insert into class_attendance (institution_id, campus_id, class_id, student_user_id, on_date, status, marked_by)
        values (${i.id}, ${i.campusId}, ${i.classId}, ${i.students[s]}, ${day}::date, ${status}, ${by})`);
  });

/** A voucher for student `s` (index), with optional payments [amount, day] and one adjustment amount. */
export const voucher = (
  h: H,
  i: Inst,
  s: number,
  amount: number,
  due: string,
  paid: [number, string][] = [],
  adjust = 0,
) =>
  asPlatform(h, async (tx) => {
    const by = i.students[0] as string;
    const v = await tx.execute<{
      id: string;
    }>(sql`insert into fee_vouchers (institution_id, campus_id, student_user_id, title, amount_minor, due_on, created_by)
      values (${i.id}, ${i.campusId}, ${i.students[s]}, 'Tuition', ${amount}, ${due}::date, ${by}) returning id`);
    const id = v.rows[0]?.id as string;
    for (const [amt, day] of paid) {
      // os-s2: every payment belongs to a receipt, numbered per institute.
      const rc = await tx.execute<{
        id: string;
      }>(sql`insert into fee_receipts (institution_id, campus_id, receipt_no, student_user_id, total_minor, received_on, method, source, recorded_by)
        values (${i.id}, ${i.campusId}, (select coalesce(max(receipt_no), 0) + 1 from fee_receipts where institution_id = ${i.id}), ${i.students[s]}, ${amt}, ${day}::date, 'cash', 'counter', ${by}) returning id`);
      await tx.execute(sql`insert into fee_payments (institution_id, campus_id, voucher_id, amount_minor, received_on, method, recorded_by, receipt_id)
        values (${i.id}, ${i.campusId}, ${id}, ${amt}, ${day}::date, 'cash', ${by}, ${rc.rows[0]?.id})`);
    }
    if (adjust)
      await tx.execute(sql`insert into fee_adjustments (institution_id, campus_id, voucher_id, kind, amount_minor, reason, authorized_by)
        values (${i.id}, ${i.campusId}, ${id}, 'discount', ${adjust}, 'test', ${by})`);
    return id;
  });
