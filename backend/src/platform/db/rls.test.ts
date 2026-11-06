import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  errText,
  failsWith,
  newDb,
  seedTenant,
  type Tenant,
} from '../../../test/fixtures.js';
import { AcademicsService } from '../../modules/academics/application/academics.service.js';
import { CalendarService } from '../../modules/academics/application/calendar.service.js';
import { PromotionsService } from '../../modules/academics/application/promotions.service.js';
import { TimetableService } from '../../modules/academics/application/timetable.service.js';
import { AssessmentsService } from '../../modules/assessments/application/assessments.service.js';
import { AttendanceService } from '../../modules/attendance/application/attendance.service.js';
import { DailyAttendanceService } from '../../modules/attendance/application/daily-attendance.service.js';
import { BillingService } from '../../modules/billing/application/billing.service.js';
import { CommunicationsService } from '../../modules/communications/application/communications.service.js';
import { CoursesService } from '../../modules/courses/application/courses.service.js';
import { FeesService } from '../../modules/fees/application/fees.service.js';
import { FinanceService } from '../../modules/finance/application/finance.service.js';
import { HomeworkService } from '../../modules/homework/application/homework.service.js';
import { IncidentsService } from '../../modules/incidents/application/incidents.service.js';
import { LibraryService } from '../../modules/library/application/library.service.js';
import { PeopleService } from '../../modules/people/application/people.service.js';
import { students as studentsTable } from '../../modules/people/infrastructure/schema.js';
import { RequisitionsService } from '../../modules/requisitions/application/requisitions.service.js';
import { RemarksService } from '../../modules/results/application/remarks.service.js';
import { ResultsService } from '../../modules/results/application/results.service.js';
import { institutions, memberships } from '../../modules/tenancy/infrastructure/schema.js';
import { recordAudit } from '../audit/audit.js';
import { rolePermissions, roles } from '../authz/schema.js';
import type { Db } from './db.js';

/**
 * Every table that has an `institution_id` column is tenant-owned. Adding one means adding it
 * here AND getting RLS + the generic isolation checks below. The inventory test enforces this.
 */
const TENANT_TABLES = [
  'academic_sessions',
  'announcements',
  'aptitude_ratings',
  'aptitude_skills',
  'assessments',
  'attendance',
  'audit_log',
  'book_loans',
  'books',
  'calendar_events',
  'class_attendance',
  'class_attendance_days',
  'class_enrolments',
  'class_subjects',
  'classes',
  'comment_bank',
  'courses',
  'enrollments',
  'exam_marks',
  'exam_papers',
  'exams',
  'fee_adjustments',
  'fee_payments',
  'fee_structures',
  'fee_vouchers',
  'grade_bands',
  'guardian_links',
  'guardians',
  'homework',
  'homework_submissions',
  'incidents',
  'institution_settings',
  'ledger_entries',
  'login_identifiers',
  'membership_roles',
  'memberships',
  'notification_deliveries',
  'notifications',
  'promotions',
  'requisitions',
  'results',
  'role_permissions',
  'roles',
  'rooms',
  'sections',
  'staff_attendance',
  'staff_profiles',
  'students',
  'subjects',
  'subscription_events',
  'subscriptions',
  'teacher_remarks',
  'terms',
  'timetable_entries',
  'timetable_periods',
];

let db: Db;
let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'alpha');
  B = await seedTenant(db, 'beta');
  // Every tenant table needs rows in both tenants for the generic isolation checks below.
  for (const t of [A, B]) {
    const actor = { institutionId: t.institutionId, userId: t.ownerUserId };
    const scope = { ...actor, all: true };
    const student = await new PeopleService(db).addStudent(actor, {
      name: 'Seed Student',
      username: 'seed.student',
      guardian: {
        name: 'Seed Guardian',
        email: `guardian-${t.slug}@example.test`,
        phone: '+923001234567',
      },
    });
    await db.withPlatform({ actor: 'test', action: 'test.activate', reason: 'fixture' }, (tx) =>
      tx
        .update(memberships)
        .set({ status: 'active' })
        .where(eq(memberships.id, student.membershipId)),
    );
    const students = await db.withTenant({ tenantId: t.institutionId }, (tx) =>
      tx.select({ userId: studentsTable.userId }).from(studentsTable),
    );
    const studentUserId = (students[0] as { userId: string }).userId;
    const course = await new CoursesService(db).create(actor, { name: 'Seed Course' });
    await new CoursesService(db).addStudents(actor, course.id, [studentUserId]);
    await new AttendanceService(db).mark(scope, {
      courseId: course.id,
      date: '2026-01-05',
      marks: [{ studentUserId, status: 'present' }],
    });
    const assessment = await new AssessmentsService(db).create(scope, {
      courseId: course.id,
      title: 'Seed Quiz',
      kind: 'quiz',
      totalMarks: 10,
    });
    await new AssessmentsService(db).saveResults(scope, assessment.id, [
      { studentUserId, marks: 7 },
    ]);
    await new FeesService(db).create(actor, {
      title: 'Seed Fee',
      amountMinor: 100000,
      dueOn: '2026-12-01',
      allActive: true,
    });
    const [voucher] = await new FeesService(db).list(actor);
    await new FeesService(db).pay(actor, (voucher as { id: string }).id, {
      amountMinor: 50000,
      receivedOn: '2026-01-05',
      method: 'cash',
    });

    // Academic structure, timetable, calendar, daily attendance, promotions, staff.
    const ac = new AcademicsService(db);
    await ac.updateSettings(actor, { address: 'Seed Road', phone: '+923001234567' });
    const sess = await ac.createSession(actor, {
      name: '2026-27',
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
    });
    const sess2 = await ac.createSession(actor, {
      name: '2027-28',
      startsOn: '2027-04-01',
      endsOn: '2028-03-31',
    });
    await ac.createTerm(actor, {
      sessionId: sess.id,
      name: 'Term 1',
      startsOn: '2026-04-01',
      endsOn: '2026-09-30',
      isCurrent: true,
    });
    const sec = await ac.createSection(actor, { name: 'Primary' });
    const cls = await ac.createClass(actor, { sectionId: sec.id, name: 'Class 5-A', capacity: 40 });
    const cls2 = await ac.createClass(actor, { sectionId: sec.id, name: 'Class 6-A' });
    const subj = await ac.createSubject(actor, { name: 'Mathematics', code: 'MATH' });
    await ac.assignSubject(actor, cls.id, subj.id);
    await ac.enrol(actor, cls.id, [studentUserId]);
    const room = await ac.createRoom(actor, { name: 'Room 1' });
    const tt = new TimetableService(db);
    const period = await tt.createPeriod(actor, {
      periodNo: 1,
      name: 'Period 1',
      startsAt: '08:00',
      endsAt: '08:40',
    });
    await tt.setEntry(actor, {
      classId: cls.id,
      day: 1,
      periodId: period.id,
      subjectId: subj.id,
      roomId: room.id,
    });
    await new CalendarService(db).create(actor, {
      title: 'Seed Event',
      category: 'event',
      startsOn: '2026-05-01',
      endsOn: '2026-05-01',
      audience: ['staff'],
    });
    const daily = new DailyAttendanceService(db);
    await daily.mark(
      { ...actor, admin: true },
      {
        classId: cls.id,
        date: '2026-05-04',
        marks: [{ studentUserId, status: 'present' }],
        finalize: true,
      },
    );
    await daily.checkIn(actor);
    await new PromotionsService(db).decide(actor, {
      fromSessionId: sess.id,
      toSessionId: sess2.id,
      fromClassId: cls.id,
      decisions: [{ studentUserId, action: 'promoted', toClassId: cls2.id }],
    });
    await new PeopleService(db).updateStaffProfile(actor, t.ownerUserId, { designation: 'Owner' });

    // Finance and results.
    const fin = new FinanceService(db);
    await fin.adjust(actor, (voucher as { id: string }).id, {
      kind: 'discount',
      amountMinor: 1000,
      reason: 'seed',
    });
    await fin.createStructure(actor, {
      name: 'Seed Monthly',
      kind: 'monthly',
      amountMinor: 500000,
      classId: cls.id,
    });
    await fin.addLedger(actor, {
      kind: 'expense',
      category: 'Utilities',
      amountMinor: 1000,
      onDate: '2026-05-01',
    });
    const res = new ResultsService(db);
    const rem = new RemarksService(db);
    const termId = (await ac.listSessions(actor)).flatMap((x) => x.terms)[0]?.id as string;
    const exam = await res.create(actor, {
      name: 'Seed Exam',
      type: 'monthly',
      sessionId: sess.id,
      termId,
      classId: cls.id,
      papers: [{ subjectId: subj.id, maxMarks: 50, passMarks: 20 }],
    });
    await res.saveMarks({ ...actor, admin: true }, exam.id, subj.id, [
      { studentUserId, marks: 30 },
    ]);
    await res.setBands(actor, [
      { minPercent: 0, grade: 'F' },
      { minPercent: 50, grade: 'P' },
    ]);
    await rem.addRemark(
      { ...actor, admin: true },
      { studentUserId, sessionId: sess.id, category: 'general', remark: 'Seed remark' },
    );
    await rem.addComment(actor, { category: 'positive', text: 'Seed comment' });
    const skill = await rem.addSkill(actor, { name: 'Teamwork', maxRating: 5 });
    await rem.rate(
      { ...actor, admin: true },
      { skillId: skill.id, studentUserId, termId, rating: 4 },
    );

    // Homework, library, communications, requisitions, incidents, billing.
    const hw = await new HomeworkService(db).create(
      { ...actor, admin: true },
      { classId: cls.id, title: 'Seed homework', dueOn: '2026-06-01' },
    );
    await db.withTenant({ tenantId: t.institutionId }, (tx) =>
      tx.execute(
        sql`insert into homework_submissions (institution_id, homework_id, student_user_id, answer) values (${t.institutionId}, ${hw.id}, ${studentUserId}, 'done')`,
      ),
    );
    const lib = new LibraryService(db);
    const book = await lib.addBook(actor, { title: 'Seed Book', copies: 2 });
    await lib.issue(actor, { bookId: book.id, borrowerUserId: studentUserId, dueOn: '2030-01-01' });
    await new CommunicationsService(db).send(actor, {
      kind: 'announcement',
      title: 'Seed notice',
      body: 'Hello everyone',
      audience: ['staff'],
      channels: ['sms'],
    });
    await new RequisitionsService(db).create(actor, {
      title: 'Seed chalk',
      category: 'stationery',
      quantity: 1,
    });
    await new IncidentsService(db).create(actor, {
      category: 'other',
      severity: 'low',
      description: 'Seed incident',
      occurredAt: '2026-05-01T10:00:00+05:00',
    });
    await new BillingService(db).overview(actor);
    await new BillingService(db).requestChange(actor, 'pro');
  }
});
afterAll(() => db.close());

const ctx = (t: Tenant) => ({ tenantId: t.institutionId, actorUserId: t.ownerUserId });
const rows = (r: { rows: unknown[] }) => r.rows.length;

describe('table inventory (fails CI when a tenant table lacks RLS or coverage)', () => {
  it('every table with institution_id has RLS enabled, FORCED, a policy, and is covered here', async () => {
    const r = await db.global((tx) =>
      tx.execute<{ name: string; rls: boolean; forced: boolean; policies: number }>(sql`
        select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
               (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and exists (select 1 from information_schema.columns col
                      where col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'institution_id')
        order by 1`),
    );
    expect(r.rows.map((x) => x.name)).toEqual([...TENANT_TABLES].sort());
    for (const t of r.rows) {
      expect(t.rls, `${t.name} RLS enabled`).toBe(true);
      expect(t.forced, `${t.name} RLS forced`).toBe(true);
      expect(t.policies, `${t.name} has policies`).toBeGreaterThan(0);
    }
  });
});

describe.each(TENANT_TABLES)('cross-tenant isolation: %s', (table) => {
  const t = sql.raw(`"${table}"`);

  it('no tenant context => zero rows (fail closed)', async () => {
    const r = await db.global((tx) => tx.execute(sql`select 1 from ${t}`));
    expect(rows(r)).toBe(0);
  });

  it("tenant A sees none of B's rows, and sees its own", async () => {
    const other = await db.withTenant(ctx(A), (tx) =>
      tx.execute(sql`select 1 from ${t} where institution_id = ${B.institutionId}`),
    );
    expect(rows(other)).toBe(0);
    const own = await db.withTenant(ctx(A), (tx) =>
      tx.execute(sql`select 1 from ${t} where institution_id = ${A.institutionId}`),
    );
    expect(rows(own)).toBeGreaterThan(0);
  });

  it("tenant A cannot update or delete B's rows", async () => {
    await db
      .withTenant(ctx(A), async (tx) => {
        const del = await tx.execute(
          sql`delete from ${t} where institution_id = ${B.institutionId}`,
        );
        expect(del.rowCount).toBe(0);
        // audit_log is append-only: UPDATE is not even granted, so only probe tables that allow it.
        if (table !== 'audit_log') {
          const upd = await tx.execute(
            sql`update ${t} set institution_id = institution_id where institution_id = ${B.institutionId}`,
          );
          expect(upd.rowCount).toBe(0);
        }
      })
      .catch((e) => {
        // audit_log DELETE is revoked entirely => permission denied is also a valid refusal
        expect(errText(e)).toMatch(/permission denied/);
      });
    const still = await db.withTenant(ctx(B), (tx) => tx.execute(sql`select 1 from ${t}`));
    expect(rows(still)).toBeGreaterThan(0);
  });
});

describe('write-side tenant checks', () => {
  it('tenant A cannot insert a row for tenant B (WITH CHECK)', async () => {
    await failsWith(
      db.withTenant(ctx(A), (tx) =>
        tx.insert(roles).values({ institutionId: B.institutionId, key: 'evil', name: 'evil' }),
      ),
      /row-level security/,
    );
  });

  it("composite FK stops A's rows pointing at B's role even when inserted as A", async () => {
    await addMember(db, B, 'bmember', []); // creates a non-owner role in B with no permissions
    const bRole = await db.withTenant(ctx(B), async (tx) =>
      (await tx.select().from(roles)).find((r) => !r.isSystem),
    );
    await failsWith(
      db.withTenant(ctx(A), (tx) =>
        tx.insert(rolePermissions).values({
          institutionId: A.institutionId,
          roleId: (bRole as { id: string }).id, // B's role, A's institution_id
          permissionKey: 'roles:read',
        }),
      ),
      /foreign key|row-level security/,
    );
  });

  it('audit_log is append-only for the runtime role', async () => {
    await db.withTenant(ctx(A), (tx) =>
      recordAudit(tx, { institutionId: A.institutionId, action: 'test.event' }),
    );
    await failsWith(
      db.withTenant(ctx(A), (tx) => tx.execute(sql`update audit_log set action = 'tampered'`)),
      /permission denied/,
    );
    await failsWith(
      db.withTenant(ctx(A), (tx) => tx.execute(sql`delete from audit_log`)),
      /permission denied/,
    );
  });

  it('runtime role cannot create or alter institutions', async () => {
    await failsWith(
      db.global((tx) =>
        tx.insert(institutions).values({ slug: `x-${Date.now()}`, legalName: 'nope' }),
      ),
      /permission denied/,
    );
  });
});

describe('own memberships and context hygiene', () => {
  it('a user sees only their own memberships without a tenant context', async () => {
    const mine = await db.withUser(A.ownerUserId, (tx) => tx.select().from(memberships));
    expect(mine.map((m) => m.userId)).toEqual([A.ownerUserId]);
  });

  it('tenant context never leaks across pooled connections', async () => {
    const one = newDb(1); // a single connection is reused for every call
    try {
      const inTenant = await one.withTenant(ctx(A), (tx) => tx.select().from(roles));
      expect(inTenant.length).toBeGreaterThan(0);
      const after = await one.global((tx) => tx.select().from(roles));
      expect(after).toHaveLength(0);
    } finally {
      await one.close();
    }
  });

  it('rejects a non-UUID tenant id before touching the database', async () => {
    await failsWith(
      db.withTenant({ tenantId: "x'; drop table roles;--" }, async () => 1),
      /UUID/,
    );
  });
});

describe('platform access', () => {
  it('requires a reason and writes an audit row', async () => {
    await failsWith(
      db.withPlatform({ actor: 't', action: 'x', reason: '  ' }, async () => 1),
      /reason/,
    );
    const pool = new pg.Pool({ connectionString: process.env.TEST_PLATFORM_DATABASE_URL });
    try {
      const r = await pool.query(
        `select count(*)::int as n from platform_audit_log where target_institution_id = $1`,
        [A.institutionId],
      );
      expect(r.rows[0].n).toBeGreaterThan(0);
    } finally {
      await pool.end();
    }
  });
});
