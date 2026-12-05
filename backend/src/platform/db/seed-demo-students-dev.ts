import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { PeopleService } from '../../modules/people/application/people.service.js';
import type { Actor } from '../authz/actor.js';
import { SecretBox } from '../crypto/secretbox.js';
import { createDb } from './db.js';

/**
 * LOCAL DEVELOPMENT ONLY. Adds synthetic students, each with their own parent, to the organization
 * owned by one email, through PeopleService (the Add student path). They stay pending payment, on
 * no quote: the school puts them on a quote (Students, Pending payment, Create quote) and they
 * become active, placed in their class, once Edura approves it. Writes two PDFs
 * of sign-in details (students, parents) BEFORE saving; if the save fails they are deleted, so a
 * password never exists in only one place. All writes are one transaction.
 *   pnpm db:seed-students [owner-email] [--count=200] [--out=~/Documents/edura]
 */
if (process.env.NODE_ENV === 'production')
  throw new Error('seed-demo-students is for local development only');
const email =
  process.argv.find((a) => a.includes('@') && !a.startsWith('--')) ?? 'demoschool@gmail.com';
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const count = Number(arg('count') ?? 200);
const outDir = arg('out') ?? join(homedir(), 'Documents', 'edura');
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};
const fail = (msg: string): never => {
  throw new Error(`STOPPED, nothing saved: ${msg}`);
};
if (!Number.isInteger(count) || count < 1 || count > 2000) fail('--count must be 1..2000');

// Synthetic names. Student i gets a deterministic name; the parent is the father, same surname.
const BOYS = [
  'Ahmed',
  'Ali',
  'Hamza',
  'Usman',
  'Bilal',
  'Hassan',
  'Hussain',
  'Zain',
  'Saad',
  'Talha',
  'Umar',
  'Ibrahim',
  'Abdullah',
  'Faizan',
  'Arham',
  'Rayyan',
  'Shayan',
  'Danish',
  'Haris',
  'Musa',
];
const GIRLS = [
  'Ayesha',
  'Fatima',
  'Zainab',
  'Maryam',
  'Hira',
  'Sana',
  'Iqra',
  'Amna',
  'Khadija',
  'Eman',
  'Areeba',
  'Mahnoor',
  'Hafsa',
  'Laiba',
  'Noor',
  'Anaya',
  'Rida',
  'Alishba',
  'Minahil',
  'Zoya',
];
const FATHERS = [
  'Imran',
  'Tariq',
  'Asif',
  'Khalid',
  'Naveed',
  'Rashid',
  'Shahid',
  'Faisal',
  'Kamran',
  'Waqas',
  'Nadeem',
  'Javed',
  'Sajid',
  'Zubair',
  'Adnan',
  'Irfan',
  'Aamir',
  'Yasir',
  'Junaid',
  'Babar',
  'Farhan',
  'Asad',
  'Salman',
];
const SURNAMES = [
  'Khan',
  'Malik',
  'Butt',
  'Qureshi',
  'Sheikh',
  'Chaudhry',
  'Raza',
  'Siddiqui',
  'Awan',
  'Mirza',
  'Hashmi',
  'Abbasi',
  'Rana',
  'Javed',
  'Iqbal',
  'Ansari',
  'Baig',
  'Gill',
  'Bhatti',
  'Shah',
];
const CLASS_ORDER = [
  'PG',
  'Nursery',
  'Prep',
  ...Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`),
];

const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
const people = new PeopleService(db, new SecretBox(need('APP_ENCRYPTION_KEY')), null);
const written: string[] = [];
try {
  // 1. The organization, found by its owner's email (audited platform read, never created here).
  const orgs = await db.withPlatform(
    {
      actor: 'seed-demo-students',
      action: 'dev.find_org_by_owner',
      reason: `local dev: find the organization owned by ${email}`,
    },
    async (tx) =>
      (
        await tx.execute<{ id: string; slug: string; owner: string }>(sql`
          select i.id, i.slug, u.id as owner from users u
          join memberships m on m.user_id = u.id
          join membership_roles mr on mr.membership_id = m.id
          join roles r on r.id = mr.role_id and r.key = 'owner'
          join institutions i on i.id = m.institution_id
          where lower(u.email) = lower(${email})`)
      ).rows,
  );
  if (orgs.length !== 1) fail(`expected one organization owned by ${email}, found ${orgs.length}`);
  const org = orgs[0] as { id: string; slug: string; owner: string };

  // 2. Read-only look at the campus, classes and earlier runs (tenant scope, RLS on).
  const { campus, classes, taken } = await db.withTenant(
    { tenantId: org.id, actorUserId: org.owner, campus: { orgLevel: true } },
    async (tx) => {
      const campuses = (
        await tx.execute<{ id: string }>(sql`select id from campuses where status = 'active'`)
      ).rows;
      if (campuses.length !== 1) fail(`expected one active campus, found ${campuses.length}`);
      const cls = (
        await tx.execute<{ id: string; name: string; section: string | null }>(sql`
          select cl.id, cl.name, s.name as section from classes cl
          join academic_sessions a on a.id = cl.session_id and a.is_current
          left join sections s on s.id = cl.section_id`)
      ).rows;
      const [t] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from login_identifiers where username like 'seed.%'`,
        )
      ).rows;
      return { campus: (campuses[0] as { id: string }).id, classes: cls, taken: t?.n ?? 0 };
    },
  );
  if (taken) fail(`${org.slug} already has ${taken} seeded students (username seed.*)`);
  if (!classes.length) fail('no classes in the current academic year: create them first');
  const rank = (n: string) => CLASS_ORDER.indexOf(n) + 1 || 99; // unknown names go last
  classes.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));

  // 3. The plan: students spread evenly over the classes, roll nos. 1..n per class.
  const runId = Date.now().toString(36).slice(-4); // keeps parent emails unique across orgs/runs
  const perClass = new Map<string, number>();
  const plan = Array.from({ length: count }, (_, i) => {
    const cls = classes[i % classes.length] as (typeof classes)[number];
    const rollNo = String((perClass.get(cls.id) ?? 0) + 1);
    perClass.set(cls.id, Number(rollNo));
    const girl = i % 2 === 1;
    const first = (girl ? GIRLS : BOYS)[(i * 7) % 20] as string;
    const last = SURNAMES[(i * 3 + Math.floor(i / 20)) % SURNAMES.length] as string;
    const father = FATHERS[(i * 5 + 3) % FATHERS.length] as string;
    const no = String(i + 1).padStart(3, '0');
    return {
      no,
      cls,
      rollNo,
      name: `${first} ${last}`,
      gender: girl ? 'female' : 'male',
      username: `seed.${first}.${no}`.toLowerCase(),
      guardian: {
        name: `${father} ${last}`,
        email: `parent${no}.${runId}@${org.slug}.test`,
        phone: `+923${String(100000000 + ((i * 7919) % 900000000)).padStart(9, '0')}`,
      },
    };
  });

  // 4. Passwords and hashes (argon2id at 46 MiB each: a few at a time, outside any transaction).
  const secrets: Awaited<ReturnType<PeopleService['studentSecrets']>>[] = [];
  for (let i = 0; i < plan.length; i += 4) {
    secrets.push(...(await Promise.all(plan.slice(i, i + 4).map(() => people.studentSecrets()))));
    process.stdout.write(`\rhashing passwords ${Math.min(i + 4, plan.length)}/${plan.length}`);
  }
  process.stdout.write('\n');

  // 5. The PDFs, before anything is saved.
  mkdirSync(outDir, { recursive: true });
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const page = (title: string, intro: string, head: string[], rows: string[][]) => `<!doctype html>
<meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body { font: 10pt system-ui, sans-serif; margin: 0; color: #111 }
  h1 { font-size: 15pt; margin: 0 0 4px } p { margin: 0 0 10px; color: #444 }
  table { width: 100%; border-collapse: collapse } thead { display: table-header-group }
  th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left } th { background: #eee }
  tr { break-inside: avoid } td.mono { font-family: ui-monospace, monospace; font-size: 9pt; white-space: nowrap }
</style>
<h1>${esc(title)}</h1><p>${intro}</p>
<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${rows.map((r) => `<tr>${r.map((c, j) => `<td${j >= r.length - 2 ? ' class="mono"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('\n')}
</tbody></table>`;
  const className = (c: (typeof classes)[number]) =>
    c.section ? `${c.name} ${c.section}` : c.name;
  const docs = {
    [`${org.slug}-student-credentials.pdf`]: page(
      `${org.slug}: student sign-in details`,
      `Students sign in with the <b>school code</b>, their <b>username</b> and password. School code: <b>${esc(org.slug)}</b>. These work only once the school's quote is approved by Edura; they must choose a new password the first time. Synthetic local test data.`,
      ['#', 'Class', 'Roll', 'Student', 'Parent', 'Username', 'Password'],
      plan.map((p, i) => [
        p.no,
        className(p.cls),
        p.rollNo,
        p.name,
        p.guardian.name,
        p.username,
        secrets[i]?.studentPassword ?? '',
      ]),
    ),
    [`${org.slug}-parent-credentials.pdf`]: page(
      `${org.slug}: parent sign-in details`,
      "Parents sign in with their <b>email</b> and password. These work only once the school's quote is approved by Edura; they must choose a new password the first time. Synthetic local test data.",
      ['#', 'Parent', 'Child', 'Class', 'Phone', 'Email', 'Password'],
      plan.map((p, i) => [
        p.no,
        p.guardian.name,
        p.name,
        className(p.cls),
        p.guardian.phone,
        p.guardian.email,
        secrets[i]?.guardianPassword ?? '',
      ]),
    ),
  };
  const profile = mkdtempSync(join(tmpdir(), 'seed-pdf-'));
  try {
    for (const [file, html] of Object.entries(docs)) {
      const htmlPath = join(profile, 'page.html');
      writeFileSync(htmlPath, html);
      const pdf = join(outDir, file);
      execFileSync(
        process.env.CHROME_BIN ?? 'google-chrome',
        [
          '--headless=new',
          '--disable-gpu',
          '--no-pdf-header-footer',
          `--user-data-dir=${profile}/u`,
          `--print-to-pdf=${pdf}`,
          `file://${htmlPath}`,
        ],
        { stdio: 'ignore', timeout: 60_000 },
      );
      written.push(pdf);
    }
  } finally {
    rmSync(profile, { recursive: true, force: true }); // headless profiles fill the /tmp quota
  }

  // 6. Save: every student and parent the app's own way, pending payment (their class placement is
  // kept and applied by a trigger when Edura approves their quote). One transaction.
  const actor: Actor = { institutionId: org.id, userId: org.owner, campus: { campusId: campus } };
  await db.withTenant(
    { tenantId: org.id, actorUserId: org.owner, campus: { campusId: campus } },
    async (tx) => {
      for (const [i, p] of plan.entries()) {
        const r = await people.insertStudent(
          tx,
          actor,
          {
            name: p.name,
            username: p.username,
            guardian: p.guardian,
            placement: { classId: p.cls.id, rollNo: p.rollNo },
          },
          secrets[i] as (typeof secrets)[number],
        );
        await tx.execute(sql`update students set gender = ${p.gender} where user_id = ${r.userId}`);
      }
    },
  );
  written.length = 0; // saved: keep the PDFs
  console.log(
    `${org.slug}: added ${count} students + ${count} parents, pending payment (put them on a quote: Students > Pending payment > Create quote)`,
  );
  for (const [cls, n] of perClass)
    console.log(
      `  ${className(classes.find((c) => c.id === cls) as (typeof classes)[number])}: ${n}`,
    );
  for (const f of Object.keys(docs)) console.log(`  wrote ${join(outDir, f)}`);
} finally {
  for (const f of written) rmSync(f, { force: true }); // save failed: no orphan passwords
  await db.close();
}
