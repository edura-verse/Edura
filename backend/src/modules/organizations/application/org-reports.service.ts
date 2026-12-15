import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { invalid } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { addDays, firstOfMonth, resolveRange } from '../../reports/domain/range.js';
import {
  type CampusFacts,
  METRICS,
  type Metric,
  metricOf,
  sumFacts,
} from '../domain/org-metrics.js';
import { orgRun } from './org-run.js';

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);

/** One facts row per campus (and one per institute for institute-wide roles), all five areas. */
export async function orgFacts(
  tx: Tx,
  orgId: string,
  from: string,
  to: string,
): Promise<CampusFacts[]> {
  const byKey = new Map<string, CampusFacts>();
  const slot = (r: Row): CampusFacts => {
    const key = `${r.o_institution_id}|${r.o_campus_id ?? 'institute'}`;
    let f = byKey.get(key);
    if (!f) {
      f = sumFacts([], {
        institutionId: String(r.o_institution_id),
        institution: String(r.o_institution),
        campusId: (r.o_campus_id as string | null) ?? null,
        campus: String(r.o_campus),
      });
      byKey.set(key, f);
    }
    return f;
  };
  const rows = async (q: ReturnType<typeof sql>) => (await tx.execute<Row>(q)).rows;
  for (const r of await rows(sql`select * from org_enrollment_summary(${orgId})`)) {
    const f = slot(r);
    f.students = n(r.o_students);
    f.pendingStudents = n(r.o_pending);
    f.alumni = n(r.o_alumni);
    f.male = n(r.o_male);
    f.female = n(r.o_female);
    f.classes = n(r.o_classes);
    f.capacity = n(r.o_capacity);
  }
  for (const r of await rows(
    sql`select * from org_attendance_summary(${orgId}, ${from}::date, ${to}::date)`,
  )) {
    const f = slot(r);
    f.present = n(r.o_present);
    f.late = n(r.o_late);
    f.absent = n(r.o_absent);
    f.leave = n(r.o_leave);
    f.attendanceDays = n(r.o_days);
  }
  for (const r of await rows(
    sql`select * from org_fee_summary(${orgId}, ${from}::date, ${to}::date)`,
  )) {
    const f = slot(r);
    f.vouchers = n(r.o_vouchers);
    f.billedMinor = n(r.o_billed_minor);
    f.collectedMinor = n(r.o_collected_minor);
    f.outstandingMinor = n(r.o_outstanding_minor);
    f.overdueMinor = n(r.o_overdue_minor);
    f.studentsOwing = n(r.o_students_owing);
  }
  for (const r of await rows(
    sql`select * from org_staff_summary(${orgId}, ${from}::date, ${to}::date)`,
  )) {
    const f = slot(r);
    f.staff = n(r.o_staff);
    f.teachers = n(r.o_teachers);
    f.staffPresent = n(r.o_present);
    f.staffLate = n(r.o_late);
    f.staffAbsent = n(r.o_absent);
    f.staffLeave = n(r.o_leave);
  }
  for (const r of await rows(
    sql`select * from org_results_summary(${orgId}, ${from}::date, ${to}::date)`,
  )) {
    const f = slot(r);
    f.exams = n(r.o_exams);
    f.resultEntries = n(r.o_entries);
    f.marks = n(r.o_marks);
    f.maxMarks = n(r.o_max_marks);
    f.passed = n(r.o_passed);
  }
  return [...byKey.values()];
}

/**
 * Head-office roll-ups. Every number comes from the SECURITY DEFINER functions of migration 0059,
 * which check the caller is a Super Admin of the organization and return aggregates per campus only.
 */
@Injectable()
export class OrgReportsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** The facts of the organization for a range, in one call (reports, dashboard and comparison use it). */
  async range(a: Actor, q: { from?: string; to?: string }) {
    return orgRun(this.db, a, async (tx, orgId) => {
      const today = await todayFor(tx);
      const { from, to } = resolveRange(q, today);
      return { from, to, rows: await orgFacts(tx, orgId, from, to) };
    });
  }

  /** Organization Dashboard: totals, per-institute lines and the month so far. */
  async dashboard(a: Actor) {
    return orgRun(this.db, a, async (tx, orgId) => {
      const today = await todayFor(tx);
      const month = { from: firstOfMonth(today), to: today };
      const att = { from: addDays(today, -29), to: today };
      // Fees for the month so far; attendance over the last 30 days. Two scans of the same functions.
      const feeRows = await orgFacts(tx, orgId, month.from, month.to);
      const attRows = await orgFacts(tx, orgId, att.from, att.to);
      const key = (f: CampusFacts) => `${f.institutionId}|${f.campusId ?? 'institute'}`;
      const attBy = new Map(attRows.map((f) => [key(f), f]));
      const merged = feeRows.map((f) => {
        const t = attBy.get(key(f));
        return {
          ...f,
          present: t?.present ?? 0,
          late: t?.late ?? 0,
          absent: t?.absent ?? 0,
          leave: t?.leave ?? 0,
          staffPresent: t?.staffPresent ?? 0,
          staffLate: t?.staffLate ?? 0,
          staffAbsent: t?.staffAbsent ?? 0,
          staffLeave: t?.staffLeave ?? 0,
        };
      });
      const pick = (f: CampusFacts) => ({
        students: f.students,
        staff: f.staff,
        teachers: f.teachers,
        studentAttendanceBps: metricOf('student_attendance')?.value(f) ?? null,
        collectedMinor: f.collectedMinor,
        billedMinor: f.billedMinor,
        outstandingMinor: f.outstandingMinor,
        collectionRateBps: metricOf('collection_rate')?.value(f) ?? null,
      });
      const institutes = new Map<string, CampusFacts[]>();
      for (const f of merged)
        institutes.set(f.institutionId, [...(institutes.get(f.institutionId) ?? []), f]);
      return {
        month,
        attendanceRange: att,
        campuses: new Set(merged.filter((f) => f.campusId).map((f) => f.campusId)).size,
        total: pick(sumFacts(merged)),
        institutes: [...institutes.entries()].map(([id, fs]) => ({
          institutionId: id,
          institution: fs[0]?.institution ?? '',
          campuses: fs.filter((f) => f.campusId).length,
          ...pick(sumFacts(fs)),
        })),
      };
    });
  }

  /** Campus Comparison: chosen metrics side by side for every campus. */
  async comparison(a: Actor, q: { metrics: string[]; from?: string; to?: string }) {
    const chosen: Metric[] = [];
    for (const k of q.metrics) {
      const m = metricOf(k);
      if (!m) throw invalid('metrics', `unknown metric ${k}`);
      if (!chosen.includes(m)) chosen.push(m);
    }
    if (!chosen.length) throw invalid('metrics', 'choose at least one metric');
    const r = await this.range(a, q);
    return {
      from: r.from,
      to: r.to,
      metrics: chosen.map((m) => ({
        key: m.key,
        label: m.label,
        type: m.type,
        higherIsBetter: m.higherIsBetter,
      })),
      campuses: r.rows
        .filter((f) => f.campusId)
        .map((f) => ({
          institutionId: f.institutionId,
          institution: f.institution,
          campusId: f.campusId,
          campus: f.campus,
          values: Object.fromEntries(chosen.map((m) => [m.key, m.value(f)])),
        })),
    };
  }

  /** The metric catalogue the comparison page offers. */
  metrics() {
    return METRICS.map((m) => ({ key: m.key, label: m.label, type: m.type }));
  }
}
