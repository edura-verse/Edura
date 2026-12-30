import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { memberInScope, roleApplies } from '../../../platform/db/tenant-service.js';

export type PersonKind = 'student' | 'staff' | 'guardian';

/** One choice in a person picker: enough to tell two people of the same name apart. */
export interface PersonOption {
  id: string;
  name: string;
  kind: PersonKind;
  /** Class and roll number, employee ID, or whose parent. */
  detail: string;
  /** Lower-case text the search matches: name, detail, username, admission no, employee ID. */
  search: string;
}

/** "Grade 5 · A · Roll 3": where a student sits this year. */
const seat = (student: string) =>
  sql.raw(`(select c.name || ' · ' || sec.name || coalesce(' · Roll ' || e.roll_no, '')
    from class_enrolments e
    join academic_sessions y on y.id = e.session_id and y.is_current
    join classes c on c.id = e.class_id
    join sections sec on sec.id = c.section_id
    where e.student_user_id = ${student} and e.status = 'enrolled' limit 1)`);

/**
 * The people of this campus (or organization) who are active, for the pickers. Someone who is both
 * staff and a parent is listed once, as staff.
 */
export async function personOptions(tx: Tx, kinds: PersonKind[]): Promise<PersonOption[]> {
  const rows = (
    await tx.execute<{
      id: string;
      name: string;
      student: boolean;
      staff: boolean;
      seat: string | null;
      username: string | null;
      admission: string | null;
      employee: string | null;
      job: string | null;
      children: string | null;
    }>(sql`
      with people as (
        select m.institution_id, m.user_id,
          bool_or(r.key = 'student') as student,
          bool_or(r.key not in ('student', 'guardian')) as staff,
          string_agg(distinct r.name, ', ') filter (where r.key not in ('student', 'guardian')) as roles
        from memberships m
        join membership_roles mr on mr.membership_id = m.id and ${roleApplies('mr')}
        join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        where m.status = 'active' and ${memberInScope('m')}
        group by m.institution_id, m.user_id)
      select p.user_id as id, u.display_name as name, p.student, p.staff,
        ${seat('p.user_id')} as seat,
        (select li.username from login_identifiers li where li.user_id = p.user_id limit 1) as username,
        st.admission_no as admission, sp.employee_id as employee,
        coalesce(sp.designation, p.roles) as job,
        (select string_agg(case when cu.display_name = lower(cu.display_name)
                  then initcap(cu.display_name) else cu.display_name end || coalesce(' (' || ${seat('gl.student_user_id')} || ')', ''), ', '
                order by cu.display_name)
           from guardian_links gl join users cu on cu.id = gl.student_user_id
           where gl.guardian_user_id = p.user_id) as children
      from people p
      join users u on u.id = p.user_id
      left join students st on st.institution_id = p.institution_id and st.user_id = p.user_id
      left join staff_profiles sp on sp.institution_id = p.institution_id and sp.user_id = p.user_id
      where st.archived_at is null
      order by u.display_name, p.user_id`)
  ).rows;
  return rows.flatMap((r) => {
    const kind: PersonKind = r.student ? 'student' : r.staff ? 'staff' : 'guardian';
    if (!kinds.includes(kind)) return [];
    const detail =
      kind === 'student'
        ? (r.seat ?? 'No class')
        : kind === 'staff'
          ? [r.employee, r.job].filter(Boolean).join(' · ')
          : r.children
            ? `Parent of ${r.children}`
            : 'Guardian';
    const search = [r.name, detail, r.username, r.admission, r.employee]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return [{ id: r.id, name: r.name, kind, detail, search }];
  });
}
