import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { todayFor } from '../../academics/application/academics.service.js';

const STEPS = [
  {
    key: 'profile',
    label: 'Complete school profile',
    hint: 'Add your address and contact number.',
    icon: 'settings',
    href: '/admin/settings',
  },
  {
    key: 'sections',
    label: 'Create sections',
    hint: 'Group classes, e.g. Nursery, Primary, Secondary.',
    icon: 'courses',
    href: '/academics/classes',
  },
  {
    key: 'classes',
    label: 'Create classes',
    hint: 'Add the classes students will be placed in.',
    icon: 'building',
    href: '/academics/classes',
  },
  {
    key: 'subjects',
    label: 'Create subjects',
    hint: 'Add the subjects your school teaches.',
    icon: 'book',
    href: '/academics/subjects',
  },
  {
    key: 'session',
    label: 'Set up academic session & term',
    hint: 'Create your academic year and set the current term.',
    icon: 'calendar',
    href: '/academics/periods',
  },
  {
    key: 'staff',
    label: 'Add staff members',
    hint: 'Add teachers and other staff who will use Edura.',
    icon: 'staff',
    href: '/staff/new',
  },
  {
    key: 'students',
    label: 'Add students',
    hint: 'Add students with their guardian details.',
    icon: 'students',
    href: '/students/new',
  },
] as const;

/** Every figure comes from the database inside the caller's tenant context. */
@Injectable()
export class DashboardService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  summary(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      // Class figures are for the current academic year(s): each year has its own classes, and at
      // organization level every campus's current year counts.
      const years = (
        await tx.execute<{ id: string }>(sql`select id from academic_sessions where is_current`)
      ).rows.map((r) => r.id);
      const inCurrent = (col: string) =>
        years.length
          ? sql`(${sql.raw(col)} is null or ${sql.raw(col)} in (${sql.join(
              years.map((i) => sql`${i}`),
              sql`, `,
            )}))`
          : sql`${sql.raw(col)} is null`;
      const one = async <T>(q: ReturnType<typeof sql>) =>
        (await tx.execute<T & Record<string, unknown>>(q)).rows[0] as T;
      const counts = await one<{
        profile: boolean;
        sections: number;
        classes: number;
        subjects: number;
        session: boolean;
        term: boolean;
        staff: number;
        students: number;
        pending: number;
        legal: string;
        display: string | null;
        session_name: string | null;
        term_name: string | null;
      }>(sql`
        select
          exists (select 1 from institution_settings where address is not null and phone is not null) as profile,
          (select count(*)::int from sections) as sections, (select count(*)::int from classes where ${inCurrent('session_id')}) as classes,
          (select count(*)::int from subjects where active) as subjects,
          exists (select 1 from academic_sessions) as session, exists (select 1 from terms) as term,
          (select count(distinct m.user_id)::int from memberships m
             join membership_roles mr on mr.membership_id = m.id join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
             where m.status = 'active' and r.key not in ('student', 'guardian')) as staff,
          (select count(*)::int from students s join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
             where m.status = 'active') as students,
          (select count(*)::int from students s join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
             where m.status = 'pending_payment') as pending,
          (select legal_name from institutions where id = ${a.institutionId}) as legal,
          (select display_name from institution_settings) as display,
          -- At organization level each campus may have its own current year: list them once each.
          (select string_agg(distinct name, ', ') from academic_sessions where is_current) as session_name,
          (select string_agg(distinct name, ', ') from terms where is_current) as term_name`);
      const done: Record<string, boolean> = {
        profile: counts.profile,
        sections: counts.sections > 0,
        classes: counts.classes > 0,
        subjects: counts.subjects > 0,
        session: counts.session && counts.term,
        staff: counts.staff > 1,
        students: counts.students + counts.pending > 0,
      };
      const steps = STEPS.map((s) => ({ ...s, done: Boolean(done[s.key]) }));
      const completed = steps.filter((s) => s.done).length;

      const att = await one<{ marked: number; present: number }>(sql`
        select count(*)::int as marked, count(*) filter (where status in ('present', 'late'))::int as present
        from class_attendance where on_date = ${today}::date`);
      const fees = await one<{ collected: string; outstanding: string }>(sql`
        select
          coalesce((select sum(amount_minor) from fee_payments where date_trunc('month', received_on) = date_trunc('month', ${today}::date)), 0)::bigint as collected,
          coalesce((select sum(balance_minor) from fee_voucher_balances), 0)::bigint as outstanding`);
      // Class names repeat across sections (Grade 1 in A and in B), so label with the section.
      const byClass = await tx.execute<{ id: string; name: string; n: number }>(sql`
        select c.id, c.name || ' · ' || sec.name ${'campusId' in a.campus ? sql`` : sql`|| ' (' || cp.name || ')'`} as name,
          count(e.id)::int as n from classes c
        join sections sec on sec.id = c.section_id
        join campuses cp on cp.institution_id = c.institution_id and cp.id = c.campus_id
        left join class_enrolments e on e.class_id = c.id and e.status = 'enrolled' and e.session_id = c.session_id
          and not exists (select 1 from students st where st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is not null)
        where ${inCurrent('c.session_id')}
        group by c.id, c.name, sec.name, cp.name, c.created_at order by c.name, sec.name, cp.name`);
      const gender = await tx.execute<{ g: string; n: number }>(sql`
        select coalesce(s.gender, 'unspecified') as g, count(*)::int as n from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active' group by 1 order by 1`);
      const payments = await tx.execute<{
        id: string;
        student: string;
        amount: number;
        on: string;
        method: string;
      }>(sql`
        select p.id, u.display_name as student, p.amount_minor as amount, p.received_on::text as on, p.method
        from fee_payments p join fee_vouchers v on v.id = p.voucher_id join users u on u.id = v.student_user_id
        order by p.recorded_at desc limit 5`);
      const recent = await tx.execute<{
        user_id: string;
        name: string;
        at: string;
        class_name: string | null;
      }>(sql`
        select s.user_id, u.display_name as name, s.created_at::text as at,
          (select c.name from class_enrolments e join classes c on c.id = e.class_id where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1) as class_name
        from students s join users u on u.id = s.user_id order by s.created_at desc limit 5`);
      return {
        institution: { name: counts.display ?? counts.legal },
        session: counts.session_name,
        term: counts.term_name,
        today,
        onboarding: {
          steps,
          completed,
          total: steps.length,
          percent: Math.round((100 * completed) / steps.length),
        },
        stats: {
          activeStudents: counts.students,
          pendingStudents: counts.pending,
          classes: counts.classes,
          staff: counts.staff,
          attendanceToday: {
            marked: att.marked,
            present: att.present,
            percent: att.marked ? Math.round((100 * att.present) / att.marked) : null,
          },
          feeCollectedThisMonthMinor: Number(fees.collected),
          outstandingMinor: Number(fees.outstanding),
        },
        studentsByClass: byClass.rows.map((x) => ({ id: x.id, name: x.name, count: x.n })),
        gender: gender.rows.map((x) => ({ gender: x.g, count: x.n })),
        recentPayments: payments.rows.map((x) => ({
          id: x.id,
          student: x.student,
          amountMinor: x.amount,
          receivedOn: x.on,
          method: x.method,
        })),
        recentStudents: recent.rows.map((x) => ({
          userId: x.user_id,
          name: x.name,
          addedAt: x.at,
          className: x.class_name,
        })),
      };
    });
  }
}
