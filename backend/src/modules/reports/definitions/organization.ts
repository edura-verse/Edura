import { sql } from 'drizzle-orm';
import { orgFacts } from '../../organizations/application/org-reports.service.js';
import { type CampusFacts, metricOf, sumFacts } from '../../organizations/domain/org-metrics.js';
import {
  type Cell,
  type ReportColumn,
  type ReportDef,
  registerReport,
} from '../domain/registry.js';
import { num, totalsRow } from './sql.js';

const where: ReportColumn[] = [
  { key: 'institute', label: 'Institute', type: 'text' },
  { key: 'campus', label: 'Campus', type: 'text' },
];
const base = {
  group: 'Organization',
  permission: 'org:reports',
  feature: 'org_reports',
  scope: 'organization',
} as const satisfies Partial<ReportDef>;
const m = (key: string, f: CampusFacts) => metricOf(key)?.value(f) ?? null;

/**
 * Head-office reports: aggregates per institute and campus from the SECURITY DEFINER functions (no
 * student or staff rows). They run for a Super Admin only; the hub also needs the Enterprise plan.
 */
export function registerOrganizationReports() {
  const make = (
    key: string,
    title: string,
    description: string,
    filters: ReportDef['filters'],
    columns: ReportColumn[],
    line: (f: CampusFacts) => Cell[],
  ) =>
    registerReport({
      ...base,
      key,
      title,
      description,
      filters,
      columns: [...where, ...columns],
      async run({ tx, filters: f, orgId }) {
        const facts = await orgFacts(tx, orgId ?? '', f.from, f.to);
        const rows: Cell[][] = facts.map((x) => [x.institution, x.campus, ...line(x)]);
        return { rows, totals: ['Organization', null, ...line(sumFacts(facts))] };
      },
    });

  make(
    'org-enrollment',
    'Enrolment by institute and campus',
    'Active, pending and alumni students, gender split and seats in use for every campus of the organization.',
    [],
    [
      { key: 'students', label: 'Active students', type: 'int' },
      { key: 'pending', label: 'Awaiting payment', type: 'int' },
      { key: 'alumni', label: 'Alumni', type: 'int' },
      { key: 'male', label: 'Boys', type: 'int' },
      { key: 'female', label: 'Girls', type: 'int' },
      { key: 'classes', label: 'Classes', type: 'int' },
      { key: 'capacity', label: 'Capacity', type: 'int' },
      { key: 'seats', label: 'Seats in use', type: 'percent' },
    ],
    (f) => [
      f.students,
      f.pendingStudents,
      f.alumni,
      f.male,
      f.female,
      f.classes,
      f.capacity,
      m('seat_use', f),
    ],
  );
  make(
    'org-attendance',
    'Student attendance by campus',
    'Daily class attendance per campus. Attendance is present and late over present, late and absent.',
    ['dateRange'],
    [
      { key: 'days', label: 'Days marked', type: 'int' },
      { key: 'present', label: 'Present', type: 'int' },
      { key: 'late', label: 'Late', type: 'int' },
      { key: 'absent', label: 'Absent', type: 'int' },
      { key: 'leave', label: 'Leave', type: 'int' },
      { key: 'rate', label: 'Attendance', type: 'percent' },
    ],
    (f) => [f.attendanceDays, f.present, f.late, f.absent, f.leave, m('student_attendance', f)],
  );
  make(
    'org-fees',
    'Fees by campus',
    'Billed (vouchers due in the range), collected (payments received in the range) and outstanding (balances due up to the end of the range).',
    ['dateRange'],
    [
      { key: 'vouchers', label: 'Vouchers', type: 'int' },
      { key: 'billed', label: 'Billed', type: 'money' },
      { key: 'collected', label: 'Collected', type: 'money' },
      { key: 'outstanding', label: 'Outstanding', type: 'money' },
      { key: 'overdue', label: 'Overdue', type: 'money' },
      { key: 'owing', label: 'Students owing', type: 'int' },
      { key: 'rate', label: 'Collected of what was due', type: 'percent' },
    ],
    (f) => [
      f.vouchers,
      f.billedMinor,
      f.collectedMinor,
      f.outstandingMinor,
      f.overdueMinor,
      f.studentsOwing,
      m('collection_rate', f),
    ],
  );
  make(
    'org-staff',
    'Staff by campus',
    'Staff headcount (Super Admins left out) and staff attendance in the range.',
    ['dateRange'],
    [
      { key: 'staff', label: 'Staff', type: 'int' },
      { key: 'teachers', label: 'Teachers', type: 'int' },
      { key: 'ratio', label: 'Students per teacher', type: 'int' },
      { key: 'present', label: 'Present', type: 'int' },
      { key: 'late', label: 'Late', type: 'int' },
      { key: 'absent', label: 'Absent', type: 'int' },
      { key: 'rate', label: 'Attendance', type: 'percent' },
    ],
    (f) => [
      f.staff,
      f.teachers,
      f.teachers > 0 ? Math.round(f.students / f.teachers) : null,
      f.staffPresent,
      f.staffLate,
      f.staffAbsent,
      m('staff_attendance', f),
    ],
  );
  make(
    'org-results',
    'Exam results by campus',
    'Exams published in the range: marks entered, average and pass rate per campus.',
    ['dateRange'],
    [
      { key: 'exams', label: 'Exams', type: 'int' },
      { key: 'entries', label: 'Marks entered', type: 'int' },
      { key: 'average', label: 'Average', type: 'percent' },
      { key: 'pass', label: 'Pass rate', type: 'percent' },
    ],
    (f) => [f.exams, f.resultEntries, m('average_result', f), m('pass_rate', f)],
  );

  // Franchise statement: what each institute was billed, paid and still owes (when franchise billing is used).
  registerReport({
    ...base,
    key: 'franchise-statement',
    title: 'Franchise statement',
    description: 'Every franchise invoice: amount, adjustments, payments and what is still owed.',
    feature: 'franchise',
    filters: ['dateRange'],
    columns: [
      { key: 'invoice', label: 'Invoice', type: 'text' },
      { key: 'institute', label: 'Institute', type: 'text' },
      { key: 'period', label: 'Month', type: 'text' },
      { key: 'due', label: 'Due date', type: 'date' },
      { key: 'total', label: 'Invoiced', type: 'money' },
      { key: 'adjustments', label: 'Adjustments', type: 'money' },
      { key: 'paid', label: 'Paid', type: 'money' },
      { key: 'owed', label: 'Still owed', type: 'money' },
      { key: 'status', label: 'Status', type: 'text' },
    ],
    async run({ tx, filters }) {
      const r = await tx.execute<Record<string, unknown>>(sql`
        select i.invoice_no, n.legal_name as institute, i.period, i.due_on::text as due, i.total_minor,
          coalesce((select sum(a.amount_minor) from franchise_adjustments a where a.invoice_id = i.id), 0)::bigint as adj,
          coalesce((select sum(p.amount_minor) from franchise_payments p where p.invoice_id = i.id), 0)::bigint as paid,
          i.voided_at is not null as void
        from franchise_invoices i join institutions n on n.id = i.institution_id
        where i.issued_at::date between ${filters.from}::date and ${filters.to}::date
        order by i.period desc, n.legal_name limit 20001`);
      const rows: Cell[][] = r.rows.map((x) => {
        const owed = x.void ? 0 : num(x.total_minor) + num(x.adj) - num(x.paid);
        return [
          String(x.invoice_no),
          String(x.institute),
          String(x.period),
          String(x.due),
          num(x.total_minor),
          num(x.adj),
          num(x.paid),
          owed,
          x.void ? 'Void' : owed <= 0 ? 'Paid' : num(x.paid) > 0 ? 'Part paid' : 'Open',
        ];
      });
      return { rows, totals: totalsRow(rows, 9, 'Total', [4, 5, 6, 7]) };
    },
  });
}
