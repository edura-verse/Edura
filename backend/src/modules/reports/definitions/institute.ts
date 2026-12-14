import { sql } from 'drizzle-orm';
import { rateBps } from '../../organizations/domain/rates.js';
import { type Cell, registerReport } from '../domain/registry.js';
import { currentClass, num, numOrNull, totalsRow, txt } from './sql.js';

type Row = Record<string, unknown>;
const classIs = (id?: string) => (id ? sql`and cls.id = ${id}::uuid` : sql``);

/** The reports that exist on main today. Each stage adds its own beside these (definitions/). */
export function registerInstituteReports() {
  registerReport({
    key: 'fee-defaulters',
    title: 'Fee defaulters',
    description:
      'Students with fees past their due date, biggest balance first. Late fees show once they have been added to a voucher.',
    group: 'Fees',
    permission: 'fees:read',
    filters: ['campus', 'class'],
    columns: [
      { key: 'student', label: 'Student', type: 'text' },
      { key: 'admission', label: 'Admission no.', type: 'text' },
      { key: 'class', label: 'Class', type: 'text' },
      { key: 'vouchers', label: 'Overdue vouchers', type: 'int' },
      { key: 'balance', label: 'Balance', type: 'money' },
      { key: 'oldest', label: 'Oldest due date', type: 'date' },
      { key: 'days', label: 'Days overdue', type: 'int' },
    ],
    async run({ tx, today, filters }) {
      const r = await tx.execute<Row>(sql`
        select u.display_name as student, s.admission_no, cls.label as class, count(*)::int as vouchers,
          sum(b.balance_minor)::bigint as balance, min(b.due_on)::text as oldest, (${today}::date - min(b.due_on))::int as days
        from fee_voucher_balances b
        join students s on s.institution_id = b.institution_id and s.user_id = b.student_user_id
        join users u on u.id = s.user_id
        ${currentClass(sql`s.user_id`)}
        where b.balance_minor > 0 and b.due_on < ${today}::date ${classIs(filters.classId)}
        group by s.user_id, u.display_name, s.admission_no, cls.label
        order by sum(b.balance_minor) desc, u.display_name limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.student),
        txt(x.admission_no),
        txt(x.class),
        num(x.vouchers),
        num(x.balance),
        txt(x.oldest),
        num(x.days),
      ]);
      return { rows, totals: totalsRow(rows, 7, 'Total', [3, 4]) };
    },
  });

  registerReport({
    key: 'fee-collection',
    title: 'Fee collection by day',
    description: 'Payments received in the range, by day and method.',
    group: 'Fees',
    permission: 'finance:read',
    feature: 'finance',
    filters: ['dateRange', 'campus'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'method', label: 'Method', type: 'text' },
      { key: 'payments', label: 'Payments', type: 'int' },
      { key: 'amount', label: 'Amount', type: 'money' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select p.received_on::text as day, p.method, count(*)::int as payments, sum(p.amount_minor)::bigint as amount
        from fee_payments p where p.received_on between ${filters.from}::date and ${filters.to}::date
        group by 1, 2 order by 1, 2 limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.day),
        txt(x.method),
        num(x.payments),
        num(x.amount),
      ]);
      return { rows, totals: totalsRow(rows, 4, 'Total', [2, 3]) };
    },
  });

  registerReport({
    key: 'fee-collectors',
    title: 'Fee collectors',
    description: 'Who recorded how much money in the range, and how much of it was cash.',
    group: 'Fees',
    permission: 'finance:read',
    feature: 'finance',
    filters: ['dateRange', 'campus'],
    columns: [
      { key: 'collector', label: 'Collector', type: 'text' },
      { key: 'payments', label: 'Payments', type: 'int' },
      { key: 'total', label: 'Total', type: 'money' },
      { key: 'cash', label: 'Cash', type: 'money' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select u.display_name as name, count(*)::int as payments, sum(p.amount_minor)::bigint as total,
          coalesce(sum(p.amount_minor) filter (where p.method = 'cash'), 0)::bigint as cash
        from fee_payments p join users u on u.id = p.recorded_by
        where p.received_on between ${filters.from}::date and ${filters.to}::date
        group by p.recorded_by, u.display_name order by 3 desc limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.name),
        num(x.payments),
        num(x.total),
        num(x.cash),
      ]);
      return { rows, totals: totalsRow(rows, 4, 'Total', [1, 2, 3]) };
    },
  });

  registerReport({
    key: 'income-expenses',
    title: 'Income and expenses',
    description: 'Every ledger entry in the range (voided entries left out).',
    group: 'Accounts',
    permission: 'finance:read',
    feature: 'finance',
    filters: ['dateRange', 'campus'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'category', label: 'Category', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'reference', label: 'Reference', type: 'text' },
      { key: 'note', label: 'Note', type: 'text' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select l.on_date::text as day, l.kind, l.category, l.amount_minor, l.reference, l.note
        from ledger_entries l
        where l.voided_at is null and l.on_date between ${filters.from}::date and ${filters.to}::date
        order by l.on_date, l.created_at limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.day),
        txt(x.kind),
        txt(x.category),
        num(x.amount_minor),
        txt(x.reference),
        txt(x.note),
      ]);
      const income = rows.reduce((s, x) => s + (x[1] === 'income' ? (x[3] as number) : 0), 0);
      const expense = rows.reduce((s, x) => s + (x[1] === 'expense' ? (x[3] as number) : 0), 0);
      return { rows, totals: ['Income less expense', null, null, income - expense, null, null] };
    },
  });

  registerReport({
    key: 'student-attendance',
    title: 'Student attendance by class',
    description:
      'Daily class attendance in the range. Attendance is present and late over present, late and absent; leave is excused.',
    group: 'Attendance',
    permission: 'attendance:read',
    filters: ['dateRange', 'campus', 'class'],
    columns: [
      { key: 'class', label: 'Class', type: 'text' },
      { key: 'days', label: 'Days marked', type: 'int' },
      { key: 'present', label: 'Present', type: 'int' },
      { key: 'late', label: 'Late', type: 'int' },
      { key: 'absent', label: 'Absent', type: 'int' },
      { key: 'leave', label: 'Leave', type: 'int' },
      { key: 'rate', label: 'Attendance', type: 'percent' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select c.name || ' · ' || sec.name as class, count(distinct a.on_date)::int as days,
          count(*) filter (where a.status = 'present')::int as present, count(*) filter (where a.status = 'late')::int as late,
          count(*) filter (where a.status = 'absent')::int as absent, count(*) filter (where a.status = 'leave')::int as leave
        from class_attendance a join classes c on c.id = a.class_id join sections sec on sec.id = c.section_id
        where a.on_date between ${filters.from}::date and ${filters.to}::date ${filters.classId ? sql`and c.id = ${filters.classId}::uuid` : sql``}
        group by c.id, c.name, sec.name order by 1 limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.class),
        num(x.days),
        num(x.present),
        num(x.late),
        num(x.absent),
        num(x.leave),
        rateBps(num(x.present) + num(x.late), num(x.present) + num(x.late) + num(x.absent)),
      ]);
      const t = totalsRow(rows, 7, 'All classes', [2, 3, 4, 5]);
      t[1] = rows.reduce((m, x) => Math.max(m, x[1] as number), 0);
      t[6] = rateBps(
        (t[2] as number) + (t[3] as number),
        (t[2] as number) + (t[3] as number) + (t[4] as number),
      );
      return { rows, totals: t };
    },
  });

  registerReport({
    key: 'staff-attendance',
    title: 'Staff attendance',
    description: "Each staff member's days present, late, absent and on leave in the range.",
    group: 'Attendance',
    permission: 'people:read',
    feature: 'staff_attendance',
    filters: ['dateRange', 'campus'],
    columns: [
      { key: 'staff', label: 'Staff member', type: 'text' },
      { key: 'present', label: 'Present', type: 'int' },
      { key: 'late', label: 'Late', type: 'int' },
      { key: 'absent', label: 'Absent', type: 'int' },
      { key: 'leave', label: 'Leave', type: 'int' },
      { key: 'minutes', label: 'Minutes late', type: 'int' },
      { key: 'rate', label: 'Attendance', type: 'percent' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select u.display_name as name, count(*) filter (where a.status = 'present')::int as present,
          count(*) filter (where a.status = 'late')::int as late, count(*) filter (where a.status = 'absent')::int as absent,
          count(*) filter (where a.status = 'leave')::int as leave, coalesce(sum(a.minutes_late), 0)::int as minutes
        from staff_attendance a join users u on u.id = a.user_id
        where a.on_date between ${filters.from}::date and ${filters.to}::date
        group by a.user_id, u.display_name order by u.display_name limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.name),
        num(x.present),
        num(x.late),
        num(x.absent),
        num(x.leave),
        num(x.minutes),
        rateBps(num(x.present) + num(x.late), num(x.present) + num(x.late) + num(x.absent)),
      ]);
      const t = totalsRow(rows, 7, 'All staff', [1, 2, 3, 4, 5]);
      t[6] = rateBps(
        (t[1] as number) + (t[2] as number),
        (t[1] as number) + (t[2] as number) + (t[3] as number),
      );
      return { rows, totals: t };
    },
  });

  registerReport({
    key: 'exam-results',
    title: 'Exam results by exam',
    description:
      'Exams published in the range: how many students sat each, the average mark and the pass rate (absent students are left out).',
    group: 'Results',
    permission: 'results:read',
    filters: ['dateRange', 'campus', 'class'],
    columns: [
      { key: 'exam', label: 'Exam', type: 'text' },
      { key: 'class', label: 'Class', type: 'text' },
      { key: 'published', label: 'Published', type: 'date' },
      { key: 'students', label: 'Students', type: 'int' },
      { key: 'average', label: 'Average', type: 'percent' },
      { key: 'pass', label: 'Pass rate', type: 'percent' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select e.name as exam, c.name || ' · ' || sec.name as class, ((e.published_at at time zone 'Asia/Karachi')::date)::text as published,
          count(distinct m.student_user_id)::int as students, sum(m.marks) as marks, sum(p.max_marks)::bigint as max_marks,
          count(*) filter (where m.marks >= p.pass_marks)::int as passed, count(*)::int as entries
        from exams e join classes c on c.id = e.class_id join sections sec on sec.id = c.section_id
        join exam_marks m on m.exam_id = e.id
        join exam_papers p on p.exam_id = m.exam_id and p.subject_id = m.subject_id
        where e.status = 'published' and not m.absent and m.marks is not null
          and (e.published_at at time zone 'Asia/Karachi')::date between ${filters.from}::date and ${filters.to}::date
          ${filters.classId ? sql`and c.id = ${filters.classId}::uuid` : sql``}
        group by e.id, e.name, c.name, sec.name, e.published_at order by e.published_at desc limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.exam),
        txt(x.class),
        txt(x.published),
        num(x.students),
        numOrNull(x.max_marks)
          ? rateBps(Math.round(num(x.marks) * 100), num(x.max_marks) * 100)
          : null,
        rateBps(num(x.passed), num(x.entries)),
      ]);
      return { rows };
    },
  });

  registerReport({
    key: 'class-enrolment',
    title: 'Students per class',
    description: 'Active students in each class this year, with seats in use.',
    group: 'People',
    permission: 'people:read',
    filters: ['campus', 'class'],
    columns: [
      { key: 'campus', label: 'Campus', type: 'text' },
      { key: 'class', label: 'Class', type: 'text' },
      { key: 'students', label: 'Students', type: 'int' },
      { key: 'male', label: 'Boys', type: 'int' },
      { key: 'female', label: 'Girls', type: 'int' },
      { key: 'capacity', label: 'Capacity', type: 'int' },
      { key: 'seats', label: 'Seats in use', type: 'percent' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Row>(sql`
        select ca.name as campus, c.name || ' · ' || sec.name as class, c.capacity,
          count(s.user_id)::int as students, count(*) filter (where s.gender = 'male')::int as male,
          count(*) filter (where s.gender = 'female')::int as female
        from classes c
        join sections sec on sec.id = c.section_id
        join campuses ca on ca.id = c.campus_id
        left join academic_sessions x on x.id = c.session_id
        left join class_enrolments e on e.class_id = c.id and e.session_id = c.session_id and e.status = 'enrolled'
        left join students s on s.institution_id = e.institution_id and s.user_id = e.student_user_id and s.archived_at is null
          and exists (select 1 from memberships m where m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active')
        where (c.session_id is null or x.is_current) ${filters.classId ? sql`and c.id = ${filters.classId}::uuid` : sql``}
        group by c.id, ca.name, c.name, sec.name, c.capacity order by ca.name, c.name, sec.name limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => [
        txt(x.campus),
        txt(x.class),
        num(x.students),
        num(x.male),
        num(x.female),
        numOrNull(x.capacity),
        numOrNull(x.capacity) ? rateBps(num(x.students), num(x.capacity)) : null,
      ]);
      return {
        rows,
        totals: [
          'Total',
          null,
          ...[2, 3, 4].map((i) => rows.reduce((s, x) => s + (x[i] as number), 0)),
          null,
          null,
        ],
      };
    },
  });
}
