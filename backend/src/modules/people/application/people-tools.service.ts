import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AiService } from '../../../platform/ai/ai.service.js';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { ROLE_TEMPLATES } from '../../../platform/authz/permissions.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { buildXlsx } from '../../../platform/export/xlsx.js';
import { maybeCurrentSessionId } from '../../academics/application/academics.service.js';
import {
  headroom,
  TRIAL_FREE_STUDENTS,
  trialPhase,
  trialPlacesLeft,
} from '../../billing/application/billing.service.js';
import { postQuote } from '../../quotes/application/post-quote.js';
import { importRow, staffBody, studentProfile } from '../http/people.controller.js';
import { type ImportKind, readImportFile } from './import-file.js';
import { type BatchRow, PeopleService, parentBase, parentUsername } from './people.service.js';
import { matchPlaces, type Pick, type Places, placeKey, whyNotPlaced } from './placement-match.js';

/** Rahbar's pick-a-number prompt (spec 2026-12-15 §4.2): the model only names an option. */
const PICK_SYSTEM =
  "You match an entry from an organization's student spreadsheet to one of the organization's own " +
  'classes or campuses. Entries may have typos, other spellings, or Urdu or Roman Urdu words. Reply ' +
  'with the number of the option the entry means, the number only. Reply 0 if no option fits.';

export interface ImportRow {
  row: number;
  field?: string;
  message: string;
}

/** Family links, staff notes, spreadsheet import and export, and bulk archive: all through the existing people rules. */
@Injectable()
export class PeopleToolsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(AiService) private readonly ai: AiService,
  ) {}

  /** The language model picks a numbered option; null when AI is off (spec 2026-12-15 §4.2). */
  private pick(institutionId: string): Pick | null {
    if (!this.ai.enabled) return null;
    return async (entry, options) => {
      const reply = await this.ai
        .complete({
          feature: 'import',
          tenant: institutionId,
          system: PICK_SYSTEM,
          user: `Entry: "${entry.slice(0, 80)}"\n\n${options.map((o, i) => `${i + 1}. ${o.slice(0, 80)}`).join('\n')}`,
          maxTokens: 8,
        })
        .catch(() => null);
      const n = Number(/\d+/.exec(reply ?? '')?.[0] ?? 0);
      return n >= 1 && n <= options.length ? n : null;
    };
  }

  /** Campuses the actor may add into, and their current-year classes (RLS narrows classes too). */
  private places(a: Actor): Promise<Places> {
    const only = 'campusId' in a.campus ? a.campus.campusId : null;
    return this.db.withTenant(tenantCtx(a), async (tx) => ({
      campuses: (
        await tx.execute<{ id: string; name: string }>(sql`
          select id, name from campuses
          where status = 'active' and (${only}::uuid is null or id = ${only}::uuid)
          order by name`)
      ).rows,
      classes: (
        await tx.execute<{ id: string; campusId: string; name: string; section: string }>(sql`
          select c.id, c.campus_id as "campusId", c.name, s.name as section
          from classes c join sections s on s.id = c.section_id
          left join academic_sessions y on y.id = c.session_id
          where c.session_id is null or y.is_current
          order by c.name`)
      ).rows,
    }));
  }

  // ── Families ───────────────────────────────────────────────────────────

  /** A student's guardians with how each is related, and siblings (students who share a guardian). */
  family(a: Actor, studentId: string) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const exists = await tx.execute(sql`select 1 from students where user_id = ${studentId}`);
      if (!exists.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      const guardians = (
        await tx.execute<{
          id: string;
          name: string;
          email: string | null;
          relationship: string;
        }>(sql`
          select gl.guardian_user_id as id, u.display_name as name, u.email, gl.relationship
          from guardian_links gl join users u on u.id = gl.guardian_user_id where gl.student_user_id = ${studentId} order by u.display_name`)
      ).rows;
      const siblings = (
        await tx.execute<{ id: string; name: string }>(sql`
          select distinct u.id, u.display_name as name from guardian_links mine
          join guardian_links other on other.guardian_user_id = mine.guardian_user_id and other.student_user_id <> mine.student_user_id
          join users u on u.id = other.student_user_id where mine.student_user_id = ${studentId} order by u.display_name`)
      ).rows;
      return { guardians, siblings };
    });
  }

  setRelationship(
    a: Actor,
    input: { guardianUserId: string; studentUserId: string; relationship: string },
  ) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const r = await tx.execute(sql`
        update guardian_links set relationship = ${input.relationship.trim()}
        where guardian_user_id = ${input.guardianUserId} and student_user_id = ${input.studentUserId}
          and exists (select 1 from students where user_id = ${input.studentUserId}) returning 1`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.relationship_set',
        entityType: 'user',
        entityId: input.studentUserId,
        meta: { guardian: input.guardianUserId },
      });
    });
  }

  // ── Notes ──────────────────────────────────────────────────────────────

  notes(a: Actor, studentId: string) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const exists = await tx.execute(sql`select 1 from students where user_id = ${studentId}`);
      if (!exists.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      const r = await tx.execute<{
        id: string;
        category: string;
        body: string;
        author: string;
        at: string;
      }>(sql`
        select n.id, n.category, n.body, u.display_name as author, (to_json(n.created_at)#>>'{}') as at
        from student_notes n join users u on u.id = n.author_user_id where n.student_user_id = ${studentId} order by n.created_at desc`);
      return r.rows;
    });
  }

  addNote(a: Actor, studentId: string, input: { category: string; body: string }) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const [st] = (
        await tx.execute<{ campus_id: string }>(
          sql`select campus_id from students where user_id = ${studentId}`,
        )
      ).rows;
      if (!st) throw new AppError('RESOURCE_NOT_FOUND');
      const [n] = (
        await tx.execute<{ id: string }>(sql`
          insert into student_notes (institution_id, campus_id, student_user_id, author_user_id, category, body)
          values (${a.institutionId}, ${st.campus_id}, ${studentId}, ${a.userId}, ${input.category}, ${input.body.trim()}) returning id`)
      ).rows;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.note_added',
        entityType: 'user',
        entityId: studentId,
        meta: { category: input.category },
      });
      return { id: (n as { id: string }).id };
    });
  }

  // ── Import ─────────────────────────────────────────────────────────────

  /**
   * Checks every row (shape, usernames, admission numbers, class, seats, plan, names already in the
   * class); with `dryRun` false adds every ready row in ONE transaction: all or none (spec
   * 2026-12-15 §4.4). Students are active at once when the free trial takes the whole file; otherwise
   * they wait for payment approval, on a quote per campus made in the same transaction, so nobody is
   * left waiting with no order to approve.
   */
  async importStudents(a: Actor, raw: unknown[], dryRun: boolean, isOwner = false) {
    const errors: ImportRow[] = [];
    const flags: { row: number; message: string }[] = [];
    type Ok = {
      row: number;
      v: ReturnType<typeof importRow.parse>;
      profile: ReturnType<typeof studentProfile.parse>;
    };
    const ok: Ok[] = [];
    const seen = new Map<string, number>();
    raw.forEach((r, i) => {
      const v = importRow.safeParse(r);
      // Extra details a file may carry (admission no, gender, date of birth, address).
      const p = studentProfile.safeParse((r as { profile?: unknown } | null)?.profile ?? {});
      for (const [under, x] of [
        ['', v],
        ['profile.', p],
      ] as const)
        for (const issue of x.error?.issues ?? [])
          errors.push({ row: i + 1, field: under + issue.path.join('.'), message: issue.message });
      if (!v.success || !p.success) return;
      if (seen.has(v.data.username)) {
        errors.push({
          row: i + 1,
          field: 'username',
          message: `same username as row ${seen.get(v.data.username)}`,
        });
        return;
      }
      seen.set(v.data.username, i + 1);
      ok.push({ row: i + 1, v: v.data, profile: p.data });
    });

    // For the reason a named class was not found; read only when some row needs it.
    const places = ok.some((o) => !o.v.classId && o.v.place?.className)
      ? await this.places(a)
      : null;
    const classNames = new Map<string, string>();
    type Quoted = Awaited<ReturnType<typeof postQuote>> & { campus: string };
    let quotes: Quoted[] = [];
    let trial: { phase: 'running' | 'ended' | 'none'; left: number | null } = {
      phase: 'none',
      left: null,
    };
    type Made = Awaited<ReturnType<PeopleService['insertStudentBatch']>>;
    const run = async (tx: Tx): Promise<{ ready: BatchRow[]; made: Made }> => {
      if (!ok.length) return { ready: [], made: [] };
      const usernames = ok.map((o) => o.v.username);
      const taken = new Set(
        (
          await tx.execute<{ username: string }>(sql`
            select username from login_identifiers
            where username in (${inList(usernames)})
              or username like any (array[${inList(usernames.map((u) => `${parentBase(u)}%`))}]::text[])`)
        ).rows.map((r) => r.username),
      );
      const classIds = [...new Set(ok.flatMap((o) => (o.v.classId ? [o.v.classId] : [])))];
      const current = classIds.length ? await maybeCurrentSessionId(tx) : null;
      // Locked: two imports into one class at once cannot both take its last seats or roll numbers.
      const classes = new Map(
        (classIds.length
          ? (
              await tx.execute<{
                id: string;
                name: string;
                campus_id: string;
                section: string;
                session_id: string | null;
                capacity: number | null;
                seats: number;
                max_roll: number;
              }>(sql`
                select c.id, c.name, c.campus_id, c.session_id, c.capacity,
                  (select s.name from sections s where s.id = c.section_id) as section,
                  (select count(*)::int from class_enrolments e where e.class_id = c.id
                     and e.session_id = coalesce(c.session_id, ${current}::uuid) and e.status = 'enrolled')
                  + (select count(*)::int from students st
                     where st.placement_class_id = c.id and st.archived_at is null) as seats,
                  greatest(
                    coalesce((select max(nullif(regexp_replace(e.roll_no, '\D', '', 'g'), '')::bigint)
                              from class_enrolments e where e.class_id = c.id
                                and e.session_id = coalesce(c.session_id, ${current}::uuid) and e.status = 'enrolled'), 0),
                    coalesce((select max(nullif(regexp_replace(st.placement_roll_no, '\D', '', 'g'), '')::bigint)
                              from students st where st.placement_class_id = c.id and st.archived_at is null), 0)
                  )::bigint as max_roll
                from classes c where c.id in (${inList(classIds)}) for update of c`)
            ).rows
          : []
        ).map((c) => [c.id, { ...c, max_roll: Number(c.max_roll) }]),
      );
      for (const c of classes.values()) classNames.set(c.id, c.name);
      // Who is already in those classes, by name: "Muhammad Ali" twice is common (spec §4.3).
      const inClass = new Set(
        (classIds.length
          ? (
              await tx.execute<{ k: string }>(sql`
                select x.class_id || '|' || lower(u.display_name) as k from (
                  select student_user_id as user_id, class_id from class_enrolments
                  where class_id in (${inList(classIds)}) and status = 'enrolled'
                  union all
                  select user_id, placement_class_id from students
                  where placement_class_id in (${inList(classIds)}) and archived_at is null) x
                join users u on u.id = x.user_id`)
            ).rows
          : []
        ).map((r) => r.k),
      );
      const admissions = [
        ...new Set(ok.flatMap((o) => (o.profile.admissionNo ? [o.profile.admissionNo] : []))),
      ];
      const admissionTaken = new Set(
        (admissions.length
          ? (
              await tx.execute<{ k: string }>(sql`
                select campus_id || '|' || admission_no as k from students
                where admission_no in (${inList(admissions)})`)
            ).rows
          : []
        ).map((r) => r.k),
      );
      const emails = [
        ...new Set(ok.flatMap((o) => (o.v.guardian?.email ? [o.v.guardian.email] : []))),
      ];
      const known = new Map(
        (emails.length
          ? (
              await tx.execute<{ email: string; user_id: string; guardian: boolean }>(sql`
                select u.email, u.id as user_id,
                  exists (select 1 from guardians g where g.user_id = u.id) as guardian
                from users u where u.email in (${inList(emails)})`)
            ).rows
          : []
        ).map((r) => [r.email, r]),
      );

      const ready: BatchRow[] = [];
      const fileNames = new Set<string>();
      const seats = new Map<string, number>(); // class id -> seats taken so far
      const rolls = new Map<string, number>(); // class id -> last roll number given
      const selected = 'campusId' in a.campus ? a.campus.campusId : null;
      for (const o of ok) {
        if (taken.has(o.v.username)) {
          errors.push({
            row: o.row,
            field: 'username',
            message: 'already used in this organization',
          });
          continue;
        }
        const c = o.v.classId ? classes.get(o.v.classId) : undefined;
        if (o.v.classId && !c) {
          errors.push({
            row: o.row,
            field: 'classId',
            message: 'class not found in a campus you manage',
          });
          continue;
        }
        if (!c && places && o.v.place?.className) {
          errors.push({
            row: o.row,
            field: 'classId',
            message: whyNotPlaced(
              {
                className: o.v.place.className,
                section: o.v.place.section ?? '',
                campus: o.v.place.campus ?? '',
              },
              places,
            ),
          });
          continue;
        }
        const campusId = c?.campus_id ?? selected;
        if (!campusId) {
          errors.push({
            row: o.row,
            field: 'classId',
            message: 'choose a class (no campus is selected)',
          });
          continue;
        }
        if (c && !c.session_id && !current) {
          errors.push({ row: o.row, field: 'classId', message: 'ACADEMICS_NO_CURRENT_SESSION' });
          continue;
        }
        const admission = o.profile.admissionNo ? `${campusId}|${o.profile.admissionNo}` : null;
        if (admission && admissionTaken.has(admission)) {
          errors.push({
            row: o.row,
            field: 'profile.admissionNo',
            message: 'admission no. already used in this campus',
          });
          continue;
        }
        if (c) {
          const nameKey = `${c.id}|${o.v.name.trim().toLowerCase()}`;
          const twice = inClass.has(nameKey) || fileNames.has(nameKey);
          fileNames.add(nameKey);
          if (twice && !o.v.confirmDuplicate) {
            flags.push({
              row: o.row,
              message: `a student called ${o.v.name} is already in ${c.name}`,
            });
            continue;
          }
          const seat = (seats.get(c.id) ?? c.seats) + 1;
          if (c.capacity !== null && seat > c.capacity) {
            errors.push({
              row: o.row,
              field: 'classId',
              message: `${c.name} · ${c.section} is full (${seat - 1} of ${c.capacity} places used)`,
            });
            continue;
          }
          seats.set(c.id, seat);
        }
        const email = o.v.guardian?.email ?? null;
        const k = email ? known.get(email) : undefined;
        if (k && !k.guardian) {
          errors.push({ row: o.row, field: 'guardian.email', message: 'PEOPLE_EMAIL_IN_USE' });
          continue;
        }
        let parentLogin: string | null = null;
        if (!email) {
          parentLogin = parentUsername(o.v.username, taken);
          taken.add(parentLogin);
        }
        let placement: BatchRow['placement'] = null;
        if (c) {
          const roll = (rolls.get(c.id) ?? c.max_roll) + 1;
          rolls.set(c.id, roll);
          placement = {
            classId: c.id,
            sessionId: c.session_id ?? (current as string),
            rollNo: String(roll),
          };
        }
        if (admission) admissionTaken.add(admission);
        taken.add(o.v.username);
        ready.push({
          row: o.row,
          name: o.v.name,
          username: o.v.username,
          campusId,
          placement,
          profile: o.profile,
          parent: k
            ? { kind: 'existing', userId: k.user_id }
            : {
                kind: 'new',
                key: email ?? `row:${o.row}`,
                name: o.v.guardian?.name?.trim() || `Parent of ${o.v.name.trim()}`,
                email,
                username: parentLogin,
                phone: o.v.guardian?.phone ?? null,
              },
        });
      }
      // The plan's student limit (assertHeadroom in the batch insert stays the real check).
      const room = await headroom(tx, a.institutionId, 'students');
      const fits = room === null ? ready : ready.slice(0, room);
      for (const r of ready.slice(fits.length))
        errors.push({ row: r.row, message: 'PLAN_STUDENT_LIMIT' });
      // Read before anyone is added: the same numbers insertStudentBatch decides by.
      const phase = await trialPhase(tx);
      trial = {
        phase,
        left: phase === 'running' ? await trialPlacesLeft(tx, a.institutionId) : null,
      };
      if (dryRun) return { ready: fits, made: [] };
      const made = await this.people.insertStudentBatch(tx, a, fits);
      const waiting = made.filter((m) => !m.free);
      if (waiting.length) {
        const campusOf = new Map(fits.map((r) => [r.row, r.campusId]));
        const byCampus = new Map<string, string[]>();
        for (const m of waiting) {
          const campus = campusOf.get(m.row) as string;
          byCampus.set(campus, [...(byCampus.get(campus) ?? []), m.userId]);
        }
        const names = new Map(
          (
            await tx.execute<{ id: string; name: string }>(
              sql`select id, name from campuses where id in (${inList([...byCampus.keys()])})`,
            )
          ).rows.map((r) => [r.id, r.name]),
        );
        for (const [campusId, userIds] of byCampus)
          quotes.push({
            ...(await postQuote(tx, a, isOwner, campusId, userIds)),
            campus: names.get(campusId) ?? '',
          });
      }
      return { ready: fits, made };
    };

    let out: { ready: BatchRow[]; made: Made } = { ready: [], made: [] };
    try {
      out = await this.db.withTenant(tenantCtx(a), run);
    } catch (e) {
      if (dryRun || !(e instanceof AppError)) throw e;
      // All or none: one failure inside the transaction adds nobody, and orders nothing.
      quotes = [];
      errors.push({ row: 0, message: e.code });
    }
    const byRow = new Map(out.ready.map((r) => [r.row, r]));
    const { phase, left } = trial as { phase: 'running' | 'ended' | 'none'; left: number | null };
    return {
      dryRun,
      valid: out.ready.length,
      errors: errors.sort((x, y) => x.row - y.row),
      flags,
      /** Whether these rows start studying at once, and what decides it (all or none). */
      enrolment: {
        free: left !== null && left >= out.ready.length,
        trial: phase,
        placesLeft: left === null ? null : Math.max(left, 0),
        limit: TRIAL_FREE_STUDENTS,
      },
      /** Ready rows whose file named no class: they are added without one. */
      noClass: out.ready.filter((r) => !r.placement).length,
      quotes,
      created: out.made.map((m) => {
        const r = byRow.get(m.row) as BatchRow;
        return {
          row: m.row,
          name: r.name,
          className: r.placement ? (classNames.get(r.placement.classId) ?? null) : null,
          username: r.username,
          tempPassword: m.tempPassword,
          parentUsername: r.parent.kind === 'new' ? r.parent.username : null,
          parentEmail: r.parent.kind === 'new' ? r.parent.email : null,
          parentTempPassword: m.parentTempPassword,
          /** Enrolled free during the trial: can sign in now. */
          free: m.free,
        };
      }),
    };
  }

  /**
   * A school's own PDF or CSV list as import rows (nothing is saved). A student list rarely has
   * usernames, so a missing one is made from the name and kept clear of those already in use.
   */
  async readImport(a: Actor, kind: ImportKind, bytes: Uint8Array) {
    if (bytes.length > 5 * 1024 * 1024) throw new AppError('PAYLOAD_TOO_LARGE');
    const read = await readImportFile(bytes, kind);
    const blank = read.rows.filter((r) => kind === 'students' && !r.username && r.name);
    if (blank.length) {
      // ponytail: loads every username of the school once; look up only the candidates if a
      // school ever has too many for that.
      const taken = new Set(
        (
          await this.db.withTenant(tenantCtx(a), (tx) =>
            tx.execute<{ username: string }>(sql`select username from login_identifiers`),
          )
        ).rows.map((r) => r.username),
      );
      for (const r of read.rows) if (typeof r.username === 'string') taken.add(r.username);
      for (const r of blank) {
        const slug = String(r.name)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '')
          .slice(0, 26);
        const base = slug.length < 3 ? 'student' : slug;
        let username = base;
        for (let n = 2; taken.has(username); n++) username = `${base}${n}`;
        taken.add(username);
        r.username = username;
      }
    }
    if (kind !== 'students') return { ...read, generatedUsernames: blank.length };
    // Class, section and campus as the file says them -> Edura's classes, once per distinct value.
    const wanted = read.rows.flatMap((r) => {
      const p = r.place as { className?: string; section?: string; campus?: string } | undefined;
      if (!p?.className) return [];
      const w = { className: p.className, section: p.section ?? '', campus: p.campus ?? '' };
      r.matchKey = placeKey(w);
      return [w];
    });
    const places = await this.places(a);
    const matches = wanted.length
      ? await matchPlaces(
          wanted,
          places,
          'campusId' in a.campus ? a.campus.campusId : null,
          this.pick(a.institutionId),
        )
      : [];
    return { ...read, generatedUsernames: blank.length, places, matches };
  }

  /**
   * Checks every staff row, then (with `dryRun` false) adds each through the Add staff rules. The
   * role is the file's role or designation when it names a role of the school; otherwise the
   * chosen default. A missing salary takes the default too.
   */
  async importStaff(
    a: Actor,
    rows: unknown[],
    dryRun: boolean,
    defaults: { roleKey?: string | undefined; salaryMinor?: number | undefined },
    held: ReadonlySet<string>,
  ) {
    const flat = (s: unknown) =>
      String(s ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    const roleOf = new Map<string, string>();
    const own = await this.db.withTenant(tenantCtx(a), (tx) =>
      tx.execute<{ key: string; name: string }>(sql`select key, name from roles`),
    );
    for (const r of [{ key: 'teacher', name: 'Teacher' }, ...ROLE_TEMPLATES, ...own.rows])
      if (!['owner', 'student', 'guardian', 'institute_admin'].includes(r.key)) {
        roleOf.set(flat(r.key), r.key);
        roleOf.set(flat(r.name), r.key);
      }

    const errors: ImportRow[] = [];
    // A file still needs an email per person: it is how a person listed twice is spotted.
    const importedStaff = staffBody.required({ email: true });
    const valid: { row: number; value: ReturnType<typeof importedStaff.parse> }[] = [];
    const seen = new Map<string, number>();
    rows.forEach((raw, i) => {
      const r = (raw && typeof raw === 'object' ? raw : {}) as {
        role?: unknown;
        details?: Record<string, unknown>;
      };
      const said = flat(r.role);
      const roleKey = said
        ? roleOf.get(said)
        : (roleOf.get(flat(r.details?.designation)) ?? defaults.roleKey);
      if (!roleKey) {
        errors.push({
          row: i + 1,
          field: 'role',
          message: said ? 'is not a role in this organization' : 'no role given',
        });
        return;
      }
      const parsed = importedStaff.safeParse({
        ...r,
        roleKey,
        details: { ...r.details, salaryMinor: r.details?.salaryMinor ?? defaults.salaryMinor },
      });
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          errors.push({ row: i + 1, field: issue.path.join('.'), message: issue.message });
        return;
      }
      const key = parsed.data.email.toLowerCase();
      if (seen.has(key)) {
        errors.push({ row: i + 1, field: 'email', message: `same email as row ${seen.get(key)}` });
        return;
      }
      seen.set(key, i + 1);
      valid.push({ row: i + 1, value: parsed.data });
    });
    const taken = new Set(
      (
        await this.db.withTenant(tenantCtx(a), (tx) =>
          tx.execute<{ email: string }>(
            sql`select email from users where email in (${inList(valid.map((v) => v.value.email.toLowerCase()))})`,
          ),
        )
      ).rows.map((r) => r.email),
    );
    const ready = await this.withinPlan(
      a,
      'teachers',
      valid.filter((v) => {
        if (!taken.has(v.value.email.toLowerCase())) return true;
        errors.push({ row: v.row, field: 'email', message: 'already belongs to another account' });
        return false;
      }),
      errors,
      (v) => v.value.roleKey === 'teacher',
    );
    const created: { row: number; name: string; username: string; tempPassword: string }[] = [];
    if (!dryRun)
      for (const v of ready) {
        try {
          const { campusId: _, ...body } = v.value;
          const r = await this.people.addStaff(a, body, held);
          created.push({
            row: v.row,
            name: v.value.name,
            username: v.value.email.toLowerCase(),
            tempPassword: r.tempPassword,
          });
        } catch (e) {
          errors.push({
            row: v.row,
            message: e instanceof AppError ? e.code : 'could not be added',
          });
        }
      }
    return { dryRun, valid: ready.length, errors: errors.sort((x, y) => x.row - y.row), created };
  }

  /**
   * Rows past the plan's student or teacher limit are refused here, before a password is hashed
   * for any of them (each add still checks the limit itself). `counts` picks the rows that count.
   */
  private async withinPlan<T extends { row: number }>(
    a: Actor,
    kind: 'students' | 'teachers',
    rows: T[],
    errors: ImportRow[],
    counts: (v: T) => boolean = () => true,
  ): Promise<T[]> {
    const room = await this.db.withTenant(tenantCtx(a), (tx) =>
      headroom(tx, a.institutionId, kind),
    );
    if (room === null) return rows;
    let left = room;
    return rows.filter((v) => {
      if (!counts(v) || left-- > 0) return true;
      errors.push({
        row: v.row,
        message: kind === 'students' ? 'PLAN_STUDENT_LIMIT' : 'PLAN_TEACHER_LIMIT',
      });
      return false;
    });
  }

  // ── Bulk archive, export ───────────────────────────────────────────────

  /** Archives or restores several people, one at a time through the normal rules (owners, yourself and anyone above you stay). */
  async bulk(
    a: Actor,
    held: ReadonlySet<string>,
    kind: 'student' | 'staff',
    action: 'archive' | 'restore',
    userIds: string[],
  ) {
    const results: { userId: string; ok: boolean; code?: string }[] = [];
    for (const id of [...new Set(userIds)]) {
      try {
        await this.people.setArchived(a, held, kind, id, action === 'archive');
        results.push({ userId: id, ok: true });
      } catch (e) {
        results.push({ userId: id, ok: false, code: e instanceof AppError ? e.code : 'FAILED' });
      }
    }
    return { done: results.filter((r) => r.ok).length, results };
  }

  async exportStudents(a: Actor) {
    const rows = await this.people.listStudents(a);
    return buildXlsx('Students', [
      [
        'Name',
        'Username',
        'Admission no',
        'Class',
        'Roll no',
        'Gender',
        'Date of birth',
        'Status',
        'Guardian',
        'Guardian email',
        'Guardian phone',
      ],
      ...rows.map((s) => [
        s.name,
        s.username,
        s.admissionNo,
        s.className,
        s.rollNo,
        s.gender,
        s.dateOfBirth,
        s.status,
        s.guardians.map((g) => g.name).join('; '),
        s.guardians.map((g) => g.email ?? '').join('; '),
        s.guardians.map((g) => g.phone).join('; '),
      ]),
    ]);
  }

  async exportStaff(a: Actor) {
    const rows = await this.people.listStaff(a);
    return buildXlsx('Staff', [
      ['Name', 'Email', 'Role', 'Employee ID', 'Designation', 'Department', 'Phone', 'Status'],
      ...rows.map((s) => [
        s.name,
        s.email,
        s.role,
        s.employeeId,
        s.designation,
        s.department,
        s.phone,
        s.status,
      ]),
    ]);
  }
}
