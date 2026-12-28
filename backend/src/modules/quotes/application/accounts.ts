import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

/**
 * Removes a student who was ordered but never paid for (spec 2026-11-09 Q3): their membership must
 * still be pending payment. Their guardian goes too, unless they still have another child here or
 * are already active. The account itself (users row) goes once it belongs to no organization.
 * Runs as the school (tenant + campus rules apply) or as the portal (platform role).
 */
export async function deletePendingStudent(tx: Tx, institutionId: string, userId: string) {
  const [m] = (
    await tx.execute<{ id: string; status: string }>(sql`
      select m.id, m.status from memberships m
      join students s on s.institution_id = m.institution_id and s.user_id = m.user_id
      where m.institution_id = ${institutionId} and m.user_id = ${userId}`)
  ).rows;
  if (!m) throw new AppError('RESOURCE_NOT_FOUND');
  // Paid (active) students are never deleted from here.
  if (m.status !== 'pending_payment') throw new AppError('QUOTE_LOCKED');
  const guardians = (
    await tx.execute<{ guardian_user_id: string }>(sql`
      delete from guardian_links where institution_id = ${institutionId} and student_user_id = ${userId}
      returning guardian_user_id`)
  ).rows.map((r) => r.guardian_user_id);
  await tx.execute(
    sql`delete from login_identifiers where institution_id = ${institutionId} and user_id = ${userId}`,
  );
  await tx.execute(
    sql`delete from students where institution_id = ${institutionId} and user_id = ${userId}`,
  );
  await dropMembership(tx, userId, m.id);
  for (const g of guardians) {
    const [left] = (
      await tx.execute<{ id: string; status: string; children: number }>(sql`
        select m.id, m.status,
          (select count(*)::int from guardian_links gl where gl.institution_id = m.institution_id and gl.guardian_user_id = m.user_id) as children
        from memberships m where m.institution_id = ${institutionId} and m.user_id = ${g}`)
    ).rows;
    if (!left || left.children > 0 || left.status !== 'pending_payment') continue;
    await tx.execute(
      sql`delete from guardians where institution_id = ${institutionId} and user_id = ${g}`,
    );
    await dropMembership(tx, g, left.id);
  }
}

async function dropMembership(tx: Tx, userId: string, membershipId: string) {
  await tx.execute(sql`delete from membership_roles where membership_id = ${membershipId}`);
  await tx.execute(sql`delete from memberships where id = ${membershipId}`);
  const [other] = (
    await tx.execute(sql`select 1 from memberships where user_id = ${userId} limit 1`)
  ).rows;
  if (other) return; // still a member of another organization
  for (const t of ['sessions', 'credentials', 'mfa_factors', 'recovery_codes', 'otp_codes'])
    await tx.execute(sql`delete from ${sql.identifier(t)} where user_id = ${userId}`);
  await tx.execute(sql`delete from users where id = ${userId}`);
}

/**
 * Free trial: pending students become active without a quote, their guardians with them. The
 * placement trigger (migration 0018) puts each in the class chosen on their form. `free_trial_at`
 * is what the owner is asked to pay for once the trial is over.
 */
export async function activateTrialStudents(tx: Tx, institutionId: string, userIds: string[]) {
  if (!userIds.length) return;
  const ids = sql.join(
    userIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  await tx.execute(sql`
    update students set free_trial_at = now()
    where institution_id = ${institutionId} and user_id in (${ids})`);
  await tx.execute(sql`
    update memberships set status = 'active'
    where institution_id = ${institutionId} and status = 'pending_payment'
      and (user_id in (${ids}) or user_id in (
        select guardian_user_id from guardian_links
        where institution_id = ${institutionId} and student_user_id in (${ids})))`);
}

/**
 * Takes a student off a quote that is not approved. One ordered and never paid for is deleted with
 * it; one already studying free since the trial only leaves the quote.
 */
export async function releaseStudent(tx: Tx, institutionId: string, userId: string) {
  const [s] = (
    await tx.execute<{ free: boolean }>(sql`
      select (s.free_trial_at is not null and m.status <> 'pending_payment') as free
      from students s
      join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
      where s.institution_id = ${institutionId} and s.user_id = ${userId}`)
  ).rows;
  if (!s?.free) return deletePendingStudent(tx, institutionId, userId);
  await tx.execute(sql`
    delete from quote_lines where institution_id = ${institutionId} and student_user_id = ${userId}`);
}

/**
 * Approval (internal portal): the quote's students and their guardians become active. A trigger
 * places each student in the class chosen on their form (migration 0018).
 */
export async function activateQuote(tx: Tx, institutionId: string, quoteId: string) {
  const r = await tx.execute<{ id: string }>(sql`
    update memberships set status = 'active'
    where institution_id = ${institutionId} and status = 'pending_payment'
      and (user_id in (select student_user_id from quote_lines where quote_id = ${quoteId})
        or user_id in (
          select gl.guardian_user_id from guardian_links gl
          join quote_lines l on l.institution_id = gl.institution_id and l.student_user_id = gl.student_user_id
          where l.quote_id = ${quoteId}))
    returning id`);
  return r.rows.length;
}
